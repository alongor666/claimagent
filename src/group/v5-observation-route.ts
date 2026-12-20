import type { Request, Response } from "express";
import { getDb } from "../store";
import { authenticateManagerRequest } from "./v3-manager";
import { buildMirrorProjection, buildRecap, isMirrorReadableMedia, type ObservationRoom } from "./v5-observation";
import { v3Packs } from "./v3-packs";

const queryFrom = (req: Request) => new URLSearchParams(req.originalUrl.split("?").slice(1).join("?"));
const validPack = (pack: string | null): pack is string => pack !== null && Object.hasOwn(v3Packs, pack);

async function authorizedRooms(req: Request, res: Response, getBatch: () => string | undefined, pack: string | null,
  dedicatedMirrorResource = false) {
  const principal = await authenticateManagerRequest(req, res, getBatch, "mirror", dedicatedMirrorResource);
  if (!principal) return;
  const rooms = (getDb().prepare(`SELECT room_id AS roomId, pack_id AS packId FROM group_v3_rooms
    WHERE batch = ? AND active = 1 ORDER BY pack_id`).all(principal.batch) as unknown as ObservationRoom[])
    .filter(room => (!principal.packs || principal.packs.includes(room.packId)) && (!pack || room.packId === pack));
  if (!rooms.length) {
    res.status(403).json({ error: "当前会话无权查看此演练范围" });
    return;
  }
  return { ...principal, rooms };
}

function requireGet(req: Request, res: Response) {
  if (req.method === "GET") return true;
  res.set("Allow", "GET").status(405).json({ error: "观察端仅支持读取" });
  return false;
}

export async function observationQuality(req: Request, res: Response, query: URLSearchParams,
  getBatch: () => string | undefined) {
  if (!requireGet(req, res)) return;
  const view = query.get("view");
  const pack = query.get("pack");
  if ((view !== "mirror" && view !== "recap" && view !== "scope") || query.getAll("view").length !== 1 ||
      query.size !== (pack === null ? 1 : 2) || (pack !== null && !validPack(pack)) ||
      (view === "mirror" && !pack) || (view === "scope" && pack !== null)) {
    return void res.status(400).json({ error: "无效的观察视图参数" });
  }
  try {
    const access = await authorizedRooms(req, res, getBatch, pack);
    if (!access) return;
    const { batch, actor, rooms } = access;
    const asOf = Date.now();
    if (view === "scope") {
      const packs = rooms.map(room => room.packId);
      res.json({ batch, asOf, signature: `${batch}:${packs.join(",")}`, packs });
      return;
    }
    res.json(view === "mirror" ? buildMirrorProjection(rooms[0], batch, actor, asOf) :
      buildRecap(rooms, batch, actor, asOf, pack ? "case" : "batch"));
  } catch {
    res.status(503).json({ error: "演练证据暂不可用" });
  }
}

export async function mirrorMediaRoute(req: Request, res: Response, getBatch: () => string | undefined) {
  if (!requireGet(req, res)) return;
  const query = queryFrom(req);
  const pack = query.get("pack");
  if (query.size !== 1 || !validPack(pack)) return void res.status(400).json({ error: "无效的媒体参数" });
  try {
    const access = await authorizedRooms(req, res, getBatch, pack, true);
    if (!access) return;
    const media = isMirrorReadableMedia(access.rooms[0].roomId, req.params.mediaId, Date.now());
    if (!media) return void res.status(404).json({ error: "找不到可展示的合成媒体" });
    res.set("X-Content-Type-Options", "nosniff").type(media.mimeType).send(media.data);
  } catch {
    res.status(503).json({ error: "演练媒体暂不可用" });
  }
}
