import type { Server } from "node:http";
import type { WebSocketServer, WebSocket } from "ws";

export type SessionMode = "send" | "receive" | "text" | "url";

export interface TransferMeta {
  name: string;
  sizeBytes?: number;
  mime?: string;
  text?: string;
  url?: string;
  filePath?: string;
}

export interface WormholeSession {
  id: string;
  mode: SessionMode;
  code: string;
  token: string;
  createdAt: number;
  expiresAt: number;
  meta: TransferMeta;
  used: boolean;
  completed: boolean;
  failed: boolean;
  cancelReason?: string;
  bytesTransferred: number;
  clientSockets: Set<WebSocket>;
}

export interface ActiveServer {
  httpServer: Server;
  wss: WebSocketServer;
  port: number;
  host: string;
  url: string;
  sessions: Map<string, WormholeSession>;
  startedAt: number;
  stop: () => Promise<void>;
}

let active: ActiveServer | null = null;
export function getActiveServer(): ActiveServer | null { return active; }
export function setActiveServer(s: ActiveServer | null): void { active = s; }
export function getSession(id: string): WormholeSession | null { return active?.sessions.get(id) ?? null; }
export function addSession(s: WormholeSession): void {
  if (!active) throw new Error("No active server");
  active.sessions.set(s.id, s);
}
