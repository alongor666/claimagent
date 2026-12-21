import crypto from "node:crypto";
import type http from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { HttpClientError } from "../http-hardening";
import type { AuthSession, GroupRole } from "./types";

const PROTOCOL = "claimagent-v1";
const TICKET_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const TICKET_TTL_MS = 30_000;
const HEARTBEAT_MS = 15_000;
const MAX_TICKETS = 128;
const MAX_CONN_PER_ROLE = 8;
const MAX_BUFFERED = 64 * 1024;

interface TicketRecord {
  roomId: string;
  role: GroupRole;
  ticketExpiresAt: number;
  sessionExpiresAt: number;
}

interface ClientRecord {
  socket: WebSocket;
  roomId: string;
  role: GroupRole;
  expiresAt: number;
  alive: boolean;
  expiryTimer?: NodeJS.Timeout;
}

function httpError(socket: Duplex, status: number, phrase: string): void {
  if (!socket.destroyed) {
    socket.end(`HTTP/1.1 ${status} ${phrase}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }
}

export interface GroupRealtimeHub {
  issueTicket(session: AuthSession): string;
  notifyRoom(roomId: string): void;
  disconnectRole(roomId: string, role?: GroupRole): void;
  close(): void;
}

export function attachGroupRealtime(server: http.Server, wsPaths: string[]): GroupRealtimeHub {
  const allowedPaths = new Set(wsPaths.map((p) => p.replace(/\/+$/, "") || "/ws"));
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 8 * 1024,
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
  });

  const tickets = new Map<string, TicketRecord>();
  const clients = new Set<ClientRecord>();
  let closed = false;

  function isAliveClient(client: ClientRecord): boolean {
    return client.socket.readyState === WebSocket.OPEN && client.expiresAt > Date.now();
  }

  function send(client: ClientRecord, payload: Record<string, unknown>): void {
    if (!isAliveClient(client)) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED) {
      client.socket.terminate();
      return;
    }
    client.socket.send(JSON.stringify(payload), (err) => {
      if (err) client.socket.terminate();
    });
  }

  function pruneTickets(now = Date.now()): void {
    for (const [token, ticket] of tickets) {
      if (ticket.ticketExpiresAt <= now) tickets.delete(token);
    }
  }

  function setup(socket: WebSocket, ticket: TicketRecord): void {
    const client: ClientRecord = {
      socket,
      roomId: ticket.roomId,
      role: ticket.role,
      expiresAt: ticket.sessionExpiresAt,
      alive: true,
    };
    clients.add(client);

    const scheduleExpiry = () => {
      const remaining = client.expiresAt - Date.now();
      if (remaining <= 0) {
        socket.close(4001, "Session expired");
      } else {
        client.expiryTimer = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647)).unref();
      }
    };

    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      if (client.expiryTimer) clearTimeout(client.expiryTimer);
      clients.delete(client);
    });
    socket.on("pong", () => {
      client.alive = true;
    });
    // 仅用于服务端下发变更事件，客户端发送消息一律走幂等 HTTP API
    socket.on("message", () => socket.close(1008));
    scheduleExpiry();
  }

  function handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const pathname = (request.url ?? "").split("?", 1)[0].replace(/\/+$/, "");
    if (closed || request.method !== "GET" || !allowedPaths.has(pathname)) {
      return httpError(socket, 404, "Not Found");
    }

    const rawProtocols = request.headers["sec-websocket-protocol"];
    const parts = rawProtocols?.split(",").map((s) => s.trim()) ?? [];
    const ticketToken = parts[1] ?? "";
    if (parts.length !== 2 || parts[0] !== PROTOCOL || !TICKET_PATTERN.test(ticketToken)) {
      return httpError(socket, 401, "Unauthorized");
    }

    const now = Date.now();
    const ticket = tickets.get(ticketToken);
    if (!ticket || ticket.ticketExpiresAt <= now) {
      tickets.delete(ticketToken);
      return httpError(socket, 401, "Unauthorized");
    }

    const activeForRole = [...clients].filter(
      (c) => c.roomId === ticket.roomId && c.role === ticket.role && isAliveClient(c),
    ).length;
    if (activeForRole >= MAX_CONN_PER_ROLE) {
      return httpError(socket, 429, "Too Many Requests");
    }

    tickets.delete(ticketToken);
    wss.handleUpgrade(request, socket, head, (ws) => {
      setup(ws, ticket);
    });
  }

  const heartbeat = setInterval(() => {
    pruneTickets();
    for (const client of clients) {
      if (!isAliveClient(client) || !client.alive) {
        client.socket.terminate();
      } else {
        client.alive = false;
        client.socket.ping();
      }
    }
  }, HEARTBEAT_MS).unref();

  server.on("upgrade", handleUpgrade);

  return {
    issueTicket(session: AuthSession): string {
      const now = Date.now();
      pruneTickets(now);
      const expiresAt = Math.min(now + TICKET_TTL_MS, session.expiresAt);
      if (closed || expiresAt <= now || tickets.size >= MAX_TICKETS) {
        throw new HttpClientError(429, "实时通道暂不可用，请稍后重试");
      }
      const token = crypto.randomBytes(24).toString("base64url");
      tickets.set(token, {
        roomId: session.roomId,
        role: session.role,
        ticketExpiresAt: expiresAt,
        sessionExpiresAt: session.expiresAt,
      });
      return token;
    },

    notifyRoom(roomId: string): void {
      for (const client of clients) {
        if (client.roomId === roomId) {
          send(client, { type: "room-changed", roomId, at: Date.now() });
        }
      }
    },

    disconnectRole(roomId: string, role?: GroupRole): void {
      for (const [key, ticket] of tickets) {
        if (ticket.roomId === roomId && (!role || ticket.role === role)) {
          tickets.delete(key);
        }
      }
      for (const client of clients) {
        if (client.roomId === roomId && (!role || client.role === role)) {
          client.socket.close(4003, "Role token revoked");
        }
      }
    },

    close(): void {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      server.removeListener("upgrade", handleUpgrade);
      for (const client of clients) client.socket.terminate();
      tickets.clear();
      wss.close();
    },
  };
}
