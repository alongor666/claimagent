import http from "node:http";
import { isAbsolute } from "node:path";

export interface PlatformSession { socketPath: string; path: string; cookie: string }

export function validPlatformSession(config?: Partial<PlatformSession>): config is PlatformSession {
  return typeof config?.socketPath === "string" && isAbsolute(config.socketPath)
    && typeof config.path === "string" && /^\/[A-Za-z0-9/_-]+$/.test(config.path)
    && typeof config.cookie === "string" && /^[A-Za-z0-9_-]+$/.test(config.cookie);
}

export function resolveIdentity(config: PlatformSession, cookies?: string, requireReady = false): Promise<string | null> {
  const session = cookies?.split(";").map((value) => value.trim())
    .find((value) => value.startsWith(config.cookie + "="));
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
        else reject(new Error("平台会话服务不可用"));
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
            (!requireReady || data.mustChangePassword === false) &&
            typeof data.username === "string" && data.username ? data.username : null);
        } catch {
          reject(new Error("平台会话响应无效"));
        }
      });
    });
    request.on("error", reject);
  });
}
