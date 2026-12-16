import crypto from "node:crypto";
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
 * 生产脱敏识别顺序（高特异度优先，防止数字前缀邮箱或长号段被误拆）：
 * 1. EMAIL（必须在 PHONE/BANK 之前）
 * 2. ID_CARD（18 位居民身份证）
 * 3. VIN（17 位车架号，大小写不敏感）
 * 4. PLATE（新能源与常规号牌，大小写不敏感）
 * 5. PHONE（支持空格/连字符分隔的 11 位手机号）
 * 6. BANK（支持空格/连字符分隔的 16–19 位银行卡号）
 */
const PII_RULES: ReadonlyArray<{ tag: string; pattern: RegExp }> = [
  { tag: "EMAIL", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { tag: "ID_CARD", pattern: /(?<![0-9A-Za-z])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g },
  { tag: "VIN", pattern: /(?<![0-9A-Za-z])[A-HJ-NPR-Za-hj-npr-z0-9]{17}(?![0-9A-Za-z])/g },
  { tag: "PLATE", pattern: /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Za-z][·\-\s]?[A-Za-z0-9]{5,6}/g },
  { tag: "PHONE", pattern: /(?<!\d)1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g },
  { tag: "BANK", pattern: /(?<!\d)(?:\d[\s-]?){16,19}(?!\d)/g },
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
  const vault = existingVault ?? createPiiVault();
  let redacted = text;
  let count = 0;

  for (const rule of PII_RULES) {
    redacted = redacted.replace(rule.pattern, (match) => {
      if (rule.tag === "VIN" && (!/[A-Za-z]/.test(match) || !/\d/.test(match))) {
        return match;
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

export interface ProdModelGatewayOptions {
  endpoint?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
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
 * - 未配置受控 endpoint 或 invoke 时 `isReady() === false`，生产装配拒绝启动；
 * - 模型超时、异常或返回空响应时显式返回 `{ ok: false, fallbackToManual: true }`，不越权外发或写入业务。
 */
export function createProdModelGateway(options: ProdModelGatewayOptions = {}): ModelGatewayPort {
  const endpoint = (options.endpoint ?? process.env.CLAIM_PROD_MODEL_ENDPOINT ?? "").trim();
  const apiKey = (options.apiKey ?? process.env.CLAIM_PROD_MODEL_KEY ?? "").trim();
  const model = (options.model ?? process.env.CLAIM_PROD_MODEL_NAME ?? "").trim();
  const timeoutMs = options.timeoutMs ?? 8000;

  const hasValidEndpoint = (() => {
    if (!endpoint || !URL.canParse(endpoint)) return false;
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  })();

  const ready = Boolean(options.invoke || (hasValidEndpoint && apiKey && model));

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

      const vault = createPiiVault();
      const sysRedacted = redactPii(request.systemPrompt, vault);
      const userRedacted = redactPii(request.userPayload, vault);
      const totalRedactions = sysRedacted.redactionCount + userRedacted.redactionCount;

      try {
        let rawResponse = "";
        if (options.invoke) {
          rawResponse = await options.invoke({
            traceId: request.traceId,
            systemPrompt: sysRedacted.redactedText,
            userPayload: userRedacted.redactedText,
            maxTokens: request.maxTokens,
          });
        } else {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
              "x-trace-id": request.traceId,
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

        return {
          ok: true,
          text: restorePii(trimmed, vault),
          desensitized: true,
          redactionCount: totalRedactions,
        };
      } catch (error) {
        return {
          ok: false,
          text: "",
          desensitized: true,
          redactionCount: totalRedactions,
          fallbackToManual: true,
          reason: `模型网关调用失败（${error instanceof Error ? error.message : String(error)}），已回退人工处理`,
        };
      }
    },
  };
}
