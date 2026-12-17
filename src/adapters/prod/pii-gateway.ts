import crypto from "node:crypto";
import net from "node:net";
import type { ModelCompletionRequest, ModelCompletionResult, ModelGatewayPort } from "../../core/ports";

export interface PiiVault {
  nonce: string;
  tokenToOriginal: Map<string, string>;
  originalToToken: Map<string, string>;
  counters: Record<string, number>;
}

export interface RedactionOutcome {
  redactedText: string;
  redactionCount: number;
  vault: PiiVault;
}

/**
 * 生产脱敏识别顺序（高特异度与长号段优先，且全部采用线性无回溯模式防 ReDoS）：
 * 1. EMAIL（分段标签匹配，避免嵌套量词回溯，且先于数字号段）
 * 2. ID_CARD（18 位身份证，支持 6-8-4 空格/连字符及末位 X/x）
 * 3. BANK（16–19 位银行卡号，首尾严格为数字，排在 PHONE 之前避免中间 11 位被截胡）
 * 4. VIN（17 位车架号，支持空格/连字符分组与大小写不敏感）
 * 5. PLATE（含挂/学/警/港/澳特殊号牌及新能源 6 位，大小写不敏感）
 * 6. PHONE（支持 +86/86 前缀及 3-4-4 / 4-4-3 空格或连字符分组）
 */
const PII_RULES: ReadonlyArray<{ tag: string; pattern: RegExp }> = [
  { tag: "EMAIL", pattern: /[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}/g },
  {
    tag: "ID_CARD",
    pattern: /(?<![0-9A-Za-z])[1-9]\d{5}[\s-]?(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[\s-]?\d{3}[\dXx](?![0-9A-Za-z])/g,
  },
  { tag: "BANK", pattern: /(?<!\d)\d(?:[\s-]?\d){15,18}(?!\d)/g },
  {
    tag: "VIN",
    pattern: /(?<![0-9A-Za-z])[A-HJ-NPR-Za-hj-npr-z0-9](?:[\s-]?[A-HJ-NPR-Za-hj-npr-z0-9]){16}(?![0-9A-Za-z])/g,
  },
  {
    tag: "PLATE",
    pattern: /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Za-z][·\-\s]?(?:[A-Za-z0-9]{4}[挂学警港澳]|[A-Za-z0-9]{5,6})/g,
  },
  { tag: "PHONE", pattern: /(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d(?:[\s-]?\d){8}(?!\d)/g },
];

export function createPiiVault(): PiiVault {
  return {
    nonce: crypto.randomBytes(4).toString("hex"),
    tokenToOriginal: new Map(),
    originalToToken: new Map(),
    counters: {},
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isStrictDigitSequence(raw: string, minDigits: number, maxDigits: number): boolean {
  const digits = raw.replace(/[\s-]/g, "");
  return digits.length >= minDigits && digits.length <= maxDigits && /^\d+$/.test(digits);
}

/** 对外发模型的文本执行可逆实体替换脱敏；每次调用使用会话级随机 nonce 占位符防止文本碰撞。 */
export function redactPii(text: string, existingVault?: PiiVault): RedactionOutcome {
  if (typeof text !== "string") {
    throw new TypeError("待脱敏文本必须是字符串");
  }
  const vault = existingVault ?? createPiiVault();
  let redacted = text;
  let count = 0;

  for (const rule of PII_RULES) {
    redacted = redacted.replace(rule.pattern, (match) => {
      if (rule.tag === "VIN") {
        const compact = match.replace(/[\s-]/g, "");
        if (compact.length !== 17 || !/[A-Za-z]/.test(compact) || !/\d/.test(compact)) {
          return match;
        }
      }
      if (rule.tag === "BANK" && !isStrictDigitSequence(match, 16, 19)) {
        return match;
      }
      const existing = vault.originalToToken.get(match);
      if (existing) {
        count += 1;
        return existing;
      }
      const seq = (vault.counters[rule.tag] ?? 0) + 1;
      vault.counters[rule.tag] = seq;
      const token = `«PII:${vault.nonce}:${rule.tag}:${seq}»`;
      vault.originalToToken.set(match, token);
      vault.tokenToOriginal.set(token, match);
      count += 1;
      return token;
    });
  }

  return { redactedText: redacted, redactionCount: count, vault };
}

/** 单次正则扫描还原：仅还原当前会话 nonce 签发的真实占位符，杜绝二次替换与伪造占位符冲突。 */
export function restorePii(text: string, vault: PiiVault): string {
  if (!vault.tokenToOriginal.size) return text;
  const pattern = new RegExp(`«PII:${escapeRegExp(vault.nonce)}:[A-Z_]+:\\d+»`, "g");
  return text.replace(pattern, (token) => vault.tokenToOriginal.get(token) ?? token);
}

function isDisallowedEndpointHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  const ipKind = net.isIP(host);
  if (ipKind === 4) {
    const [a, b] = host.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipKind === 6) {
    const normalized = host.replace(/^::ffff:/, "");
    if (net.isIP(normalized) === 4) return isDisallowedEndpointHost(normalized);
    // WHATWG URL 会将 ::ffff:127.0.0.1 归一化为 ::ffff:7f00:1 十六进制格式，须反向还原为 IPv4 校验。
    const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return isDisallowedEndpointHost(
        `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`,
      );
    }
    return (
      host === "::" ||
      host === "::1" ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      host.startsWith("fc") ||
      host.startsWith("fd")
    );
  }
  return false;
}

export interface ProdModelGatewayOptions {
  endpoint?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  /** 仅在明确配置受控内网网关域名/地址时按需放行私网地址，默认 false 拒绝 SSRF 风险目标。 */
  allowPrivateHost?: boolean;
  /** 测试或内网受控通道可显式注入底层调用函数，输入保证已脱敏。 */
  invoke?: (payload: {
    traceId: string;
    systemPrompt: string;
    userPayload: string;
    maxTokens?: number;
  }) => Promise<string>;
}

/**
 * 生产受控脱敏模型网关（ADR 0017 / #79）：
 * - 强制先脱敏 `systemPrompt` 与 `userPayload`（共用同一次会话 vault），仅将脱敏结果发往模型；
 * - 未配置受控 endpoint/invoke、endpoint 存在 SSRF 风险或 timeoutMs 非法时 `isReady() === false`；
 * - 禁止 HTTP 重定向，任何脱敏/网络/空回执异常均严格 fail-closed 返回 `{ ok: false, fallbackToManual: true }`。
 */
export function createProdModelGateway(options: ProdModelGatewayOptions = {}): ModelGatewayPort {
  const endpoint = (options.endpoint ?? process.env.CLAIM_PROD_MODEL_ENDPOINT ?? "").trim();
  const apiKey = (options.apiKey ?? process.env.CLAIM_PROD_MODEL_KEY ?? "").trim();
  const model = (options.model ?? process.env.CLAIM_PROD_MODEL_NAME ?? "").trim();
  const timeoutMs = options.timeoutMs ?? 8000;
  const timeoutValid = Number.isFinite(timeoutMs) && timeoutMs > 0;

  const hasValidEndpoint = (() => {
    if (!endpoint || !URL.canParse(endpoint)) return false;
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    if (!options.allowPrivateHost && isDisallowedEndpointHost(parsed.hostname)) return false;
    return true;
  })();

  const ready = Boolean(timeoutValid && (options.invoke || (hasValidEndpoint && apiKey && model)));

  return {
    requiresDesensitization: true,
    isReady: () => ready,
    async complete(request: ModelCompletionRequest): Promise<ModelCompletionResult> {
      if (!ready) {
        return {
          ok: false,
          text: "",
          desensitized: true,
          redactionCount: 0,
          fallbackToManual: true,
          reason: "生产脱敏模型网关未就绪，已回退人工处理",
        };
      }

      let totalRedactions = 0;
      try {
        if (typeof request?.systemPrompt !== "string" || typeof request?.userPayload !== "string" ||
            (request.maxTokens !== undefined && (!Number.isSafeInteger(request.maxTokens) || request.maxTokens <= 0))) {
          return {
            ok: false,
            text: "",
            desensitized: true,
            redactionCount: 0,
            fallbackToManual: true,
            reason: "模型输入格式无效，已回退人工处理",
          };
        }

        const vault = createPiiVault();
        const sysRedacted = redactPii(request.systemPrompt, vault);
        const userRedacted = redactPii(request.userPayload, vault);
        totalRedactions = sysRedacted.redactionCount + userRedacted.redactionCount;
        const externalTrace = crypto.randomUUID();

        let rawResponse = "";
        if (options.invoke) {
          rawResponse = await options.invoke({
            traceId: externalTrace,
            systemPrompt: sysRedacted.redactedText,
            userPayload: userRedacted.redactedText,
            maxTokens: request.maxTokens,
          });
        } else {
          const response = await fetch(endpoint, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
              "x-trace-id": externalTrace,
            },
            body: JSON.stringify({
              model,
              max_tokens: request.maxTokens ?? 400,
              messages: [
                { role: "system", content: sysRedacted.redactedText },
                { role: "user", content: userRedacted.redactedText },
              ],
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) {
            return {
              ok: false,
              text: "",
              desensitized: true,
              redactionCount: totalRedactions,
              fallbackToManual: true,
              reason: `模型网关响应异常（HTTP ${response.status}），已回退人工处理`,
            };
          }
          const json = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            text?: string;
          };
          rawResponse = json.choices?.[0]?.message?.content ?? json.text ?? "";
        }

        const trimmed = typeof rawResponse === "string" ? rawResponse.trim() : "";
        if (!trimmed) {
          return {
            ok: false,
            text: "",
            desensitized: true,
            redactionCount: totalRedactions,
            fallbackToManual: true,
            reason: "模型网关返回空内容，已回退人工处理",
          };
        }

        // 网关回包可进入建议展示和审计。原文恢复需要另行授权的本地接收路径。
        const output = redactPii(trimmed);
        return {
          ok: true,
          text: output.redactedText.replace(/«PII:[^«»]{1,100}»/g, "〔已脱敏〕"),
          desensitized: true,
          redactionCount: totalRedactions + output.redactionCount,
        };
      } catch {
        return {
          ok: false,
          text: "",
          desensitized: true,
          redactionCount: totalRedactions,
          fallbackToManual: true,
          reason: "模型网关调用失败，已回退人工处理",
        };
      }
    },
  };
}
