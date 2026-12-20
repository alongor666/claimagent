import type { Request, Response } from "express";
import { loadKnowledgeIndex, parseSearchQuery, searchKnowledge } from "./knowledge-search";

// 受控知识检索路由（ADR 0039）：登录与岗位校验由调用方完成，这里只做入参校验与最小投影返回。
export function knowledgeSearchRoute(req: Request, res: Response, query: URLSearchParams, allowed: boolean) {
  if (req.method !== "GET") {
    res.set("Allow", "GET").status(405).json({ error: "知识检索仅支持读取" });
    return;
  }
  if (!allowed) {
    res.status(403).json({ error: "仅限理赔岗查询知识库" });
    return;
  }
  const request = parseSearchQuery(query);
  if (!request) {
    res.status(400).json({ error: "无效的检索参数" });
    return;
  }
  try {
    const loaded = loadKnowledgeIndex();
    if (!loaded) {
      res.status(503).json({ error: "知识索引暂不可用" });
      return;
    }
    const hits = searchKnowledge(loaded.index, request.q, loaded.aliases, request.top, request.kind);
    res.json({ version: loaded.version, query: request.q, hits });
  } catch {
    res.status(503).json({ error: "知识索引暂不可用" });
  }
}
