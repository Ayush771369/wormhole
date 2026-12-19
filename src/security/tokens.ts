import { timingSafeEqual } from "./pairing.js";
import { getSession, type WormholeSession } from "../network/sessions.js";

export interface AuthResult {
  ok: boolean;
  status: number;
  message: string;
  session?: WormholeSession;
}

export function getBearerOrHeaderToken(req: { headers: Record<string, unknown>; url?: string }): string | null {
  const h = req.headers["x-wormhole-token"];
  if (typeof h === "string" && h.trim()) return h.trim();
  const a = req.headers["authorization"];
  if (typeof a === "string" && a.toLowerCase().startsWith("bearer ")) return a.slice(7).trim();
  return null;
}

export function authorizeSession(id: string | undefined, token: string | null): AuthResult {
  if (!id) return { ok: false, status: 400, message: "Missing session id" };
  if (!token) return { ok: false, status: 401, message: "Missing authorization token" };
  const s = getSession(id);
  if (!s) return { ok: false, status: 404, message: "Session not found or expired" };
  if (Date.now() > s.expiresAt) return { ok: false, status: 410, message: "Session expired" };
  if (s.cancelReason) return { ok: false, status: 410, message: "Session cancelled" };
  if (!timingSafeEqual(token, s.token)) return { ok: false, status: 403, message: "Invalid token" };
  return { ok: true, status: 200, message: "OK", session: s };
}
