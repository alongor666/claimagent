import http from "node:http";
import { isAbsolute } from "node:path";
import { createHmac } from "node:crypto";

export interface PlatformSession { socketPath: string; path: string; cookie: string }

export function validPlatformSession(config?: Partial<PlatformSession>): config is PlatformSession {
  return typeof config?.socketPath === "string" && isAbsolute(config.socketPath)
    && typeof config.path === "string" && /^\/[A-Za-z0-9/_-]+$/.test(config.path)
    && typeof config.cookie === "string" && /^[A-Za-z0-9_-]+$/.test(config.cookie);
}

interface SessionIdentity {
  username: string;
  mustChangePassword?: unknown;
  id?: unknown;
  organization?: unknown;
  branchScope?: { defaultBranch?: unknown };
}

function sessionCookie(config: PlatformSession, cookies?: string) {
  return cookies?.split(";").map((value) => value.trim())
    .find((value) => value.startsWith(config.cookie + "="));
}

// 仅从已核准的登录会话派生用途独立的草稿密钥。它不能用作平台或案件凭据。
export function messageDraftKey(config: PlatformSession, cookies: string | undefined, actor: string, roomId: string, role: string) {
  const session = sessionCookie(config, cookies);
  return session && createHmac("sha256", session)
    .update(JSON.stringify(["claimagent-message-draft-v1", actor, roomId, role])).digest("hex");
}

function platformIdentity(config: PlatformSession, cookies?: string): Promise<SessionIdentity | null> {
  const session = sessionCookie(config, cookies);
  if (!session || session.length === config.cookie.length + 1) return Promise.resolve(null);

  return new Promise((resolve, reject) => {
    const request = http.get({
      socketPath: config.socketPath,
      path: config.path,
      headers: { cookie: session },
      signal: AbortSignal.timeout(3000),
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        if (response.statusCode === 401 || response.statusCode === 403) resolve(null);
        else if (response.statusCode === 404 && config.path === "/api/auth/claim-demo/identity") {
          const err = new Error("当前账号未分配本批次演练席位") as Error & { code?: string };
          err.code = "SEAT_ENDPOINT_NOT_FOUND";
          reject(err);
        } else reject(new Error("平台会话服务不可用"));
        return;
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > 65536) request.destroy(new Error("平台会话响应过大"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const { success, data } = JSON.parse(body);
          resolve(success === true && data?.tokenType === "session" && data.mustChangePassword !== true &&
            typeof data.username === "string" && data.username ? data : null);
        } catch {
          reject(new Error("平台会话响应无效"));
        }
      });
    });
    request.on("error", reject);
  });
}

export async function resolveIdentity(config: PlatformSession, cookies?: string, requireReady = false): Promise<string | null> {
  const identity = await platformIdentity(config, cookies);
  return identity && (!requireReady || identity.mustChangePassword === false) ? identity.username : null;
}

const present = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 128;

export async function resolveProjectIdentity(config: PlatformSession, cookies?: string) {
  const identity = await platformIdentity(config, cookies);
  if (!identity || identity.mustChangePassword !== false || !present(identity.id)) return null;
  return { subject: identity.id, username: identity.username };
}

export async function resolveCaseIdentity(config: PlatformSession, cookies?: string) {
  const identity = await platformIdentity(config, cookies);
  if (!identity || identity.mustChangePassword !== false || !present(identity.id) ||
      !present(identity.organization) || !present(identity.branchScope?.defaultBranch)) return null;
  return { subject: identity.id, organization: identity.organization, branch: identity.branchScope.defaultBranch };
}
