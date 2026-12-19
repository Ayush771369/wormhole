import { WebSocket } from "ws";
import type { WormholeSession } from "../network/sessions.js";

export function broadcast(session: WormholeSession, payload: unknown): void {
  const message = JSON.stringify(payload);
  for (const ws of session.clientSockets) {
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.send(message); } catch { /* ignore */ }
    }
  }
}
