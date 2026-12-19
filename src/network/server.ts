import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer } from "ws";
import { loadConfig } from "../storage/config.js";
import { pickPrimaryAddress } from "./address-discovery.js";
import { setActiveServer, getActiveServer, addSession, type ActiveServer, type WormholeSession, type SessionMode } from "./sessions.js";
import { generatePairingCode, generateSessionId, generateToken } from "../security/pairing.js";
import { authorizeSession, getBearerOrHeaderToken } from "../security/tokens.js";
import { broadcast } from "../transfer/events.js";
import { registerDownloadRoutes } from "../transfer/download.js";
import { registerUploadRoutes } from "../transfer/upload.js";
import { appendHistory } from "../storage/history.js";
import { writeControlFile, removeControlFile, readControlFile } from "./control.js";
import { log, formatBytes } from "../terminal/logger.js";
import { theme } from "../terminal/colors.js";
import { renderQrToTerminal } from "../terminal/qr.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function receiverDir(): string {
  const dist = path.resolve(__dirname, "../receiver");
  if (fs.existsSync(path.join(dist, "index.html"))) return dist;
  return path.resolve(__dirname, "../../src/receiver");
}

export interface StartOptions { port?: number; }

class RateLimiter {
  private map = new Map<string, number[]>();
  allow(key: string, now: number, max = 5, windowMs = 60_000): boolean {
    const list = (this.map.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) { this.map.set(key, list); return false; }
    list.push(now); this.map.set(key, list); return true;
  }
  prune(now: number): void {
    for (const [k, v] of this.map) {
      const kept = v.filter((t) => now - t < 60_000);
      if (kept.length === 0) this.map.delete(k); else this.map.set(k, kept);
    }
  }
}
const claimLimiter = new RateLimiter();

async function ensureServer(opts: StartOptions = {}): Promise<ActiveServer> {
  const existing = getActiveServer();
  if (existing) return existing;

  const cfg = loadConfig();
  const port = opts.port ?? cfg.port;
  const { address, candidates } = pickPrimaryAddress(cfg.host);
  if (!address) {
    log.warn("No usable LAN IPv4 address detected. Other devices may not be able to connect.");
    if (candidates.length === 0) log.info("Tip: connect to Wi-Fi/Ethernet or run `wormhole config --host <ip>`.");
  }
  const host = address ?? "127.0.0.1";

  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "64kb" }));

  const assets = receiverDir();
  app.use(express.static(assets, { index: false }));
  app.get("/", (_req, res) => res.sendFile(path.join(assets, "index.html")));

  // Lightweight health endpoint for local diagnostics (no secrets/session data).
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, name: "wormhole", version: "1.0.0" });
  });

  app.post("/api/stop", (req, res) => {
    const remote = req.socket.remoteAddress || "";
    const isLocal = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    const token = getBearerOrHeaderToken(req);
    const control = readControlFile();
    if (!isLocal || !control || !token || token !== control.token) {
      res.status(403).json({ error: "Not allowed" }); return;
    }
    res.json({ ok: true });
    setTimeout(() => {
      const active = getActiveServer();
      if (active) void active.stop().finally(() => { setActiveServer(null); removeControlFile(); process.exit(0); });
    }, 50);
  });

  app.get("/api/session/:id", (req, res) => {
    const token = getBearerOrHeaderToken(req);
    const auth = authorizeSession(req.params.id, token);
    if (!auth.ok || !auth.session) { res.status(auth.status).json({ error: auth.message }); return; }
    const s = auth.session;
    res.json({
      id: s.id, mode: s.mode, expiresAt: s.expiresAt, used: s.used, completed: s.completed,
      meta: {
        name: s.meta.name, sizeBytes: s.meta.sizeBytes, mime: s.meta.mime,
        text: s.mode === "text" ? s.meta.text : undefined,
        url: s.mode === "url" ? s.meta.url : undefined,
      },
    });
  });

  app.post("/api/claim", (req, res) => {
    const code = (req.body as { code?: string })?.code;
    if (typeof code !== "string" || !/^\d{6}$/.test(code.trim())) {
      res.status(400).json({ error: "Invalid code format" }); return;
    }
    const srv = getActiveServer();
    if (!srv) { res.status(503).json({ error: "No active server" }); return; }
    const now = Date.now();
    claimLimiter.prune(now);
    const ip = req.socket.remoteAddress || "unknown";
    if (!claimLimiter.allow(ip, now)) { res.status(429).json({ error: "Too many attempts. Try again shortly." }); return; }
    const session = Array.from(srv.sessions.values()).find(
      (s) => s.code === code.trim() && now <= s.expiresAt && !s.cancelReason && !s.used
    );
    if (!session) { res.status(404).json({ error: "No active session for that code" }); return; }
    res.json({
      sessionId: session.id, token: session.token, mode: session.mode,
      redirect: `/?s=${encodeURIComponent(session.id)}&t=${encodeURIComponent(session.token)}`,
    });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
  wss.on("connection", (socket, req) => {
    const url = new URL(req.url ?? "/ws", `http://${req.headers.host ?? "localhost"}`);
    const auth = authorizeSession(url.searchParams.get("s") ?? undefined, url.searchParams.get("t"));
    if (!auth.ok || !auth.session) { socket.close(1008, "Unauthorized"); return; }
    auth.session.clientSockets.add(socket);
    socket.send(JSON.stringify({ type: "hello", sessionId: auth.session.id, mode: auth.session.mode }));
    socket.on("close", () => auth.session?.clientSockets.delete(socket));
  });

  registerDownloadRoutes(app);
  registerUploadRoutes(app);

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") reject(new Error(`Port ${port} is already in use. Try --port <other> or change config.`));
      else if (err.code === "EACCES") reject(new Error(`Permission denied binding port ${port}. Use a port above 1024.`));
      else reject(err);
    });
    httpServer.listen(port, "0.0.0.0", () => resolve());
  });

  const url = `http://${host}:${port}`;
  const server: ActiveServer = {
    httpServer, wss, port, host, url,
    sessions: new Map(), startedAt: Date.now(),
    stop: async () => {
      for (const s of server.sessions.values()) {
        s.cancelReason = s.cancelReason ?? "server stopped";
        for (const ws of s.clientSockets) { try { ws.close(1001, "Server stopped"); } catch { /* ignore */ } }
      }
      await new Promise<void>((r) => wss.close(() => r()));
      await new Promise<void>((r, j) => httpServer.close((e) => (e ? j(e) : r())));
      server.sessions.clear();
      removeControlFile();
    },
  };

  const sweep = setInterval(() => {
    const now = Date.now();
    claimLimiter.prune(now);
    for (const [id, s] of server.sessions) {
      if (now > s.expiresAt && !s.completed) {
        s.cancelReason = "expired";
        broadcast(s, { type: "expired", sessionId: id });
        appendHistory({ id, timestamp: new Date(s.createdAt).toISOString(), direction: s.mode === "send" ? "send" : s.mode === "receive" ? "receive" : s.mode, name: s.meta.name, sizeBytes: s.meta.sizeBytes, status: "expired" });
        for (const ws of s.clientSockets) { try { ws.close(1000, "Expired"); } catch { /* ignore */ } }
        server.sessions.delete(id);
        log.warn(`Session expired: ${s.meta.name}`);
      }
    }
  }, 15_000);
  sweep.unref();

  const shutdown = async () => {
    try { if (getActiveServer() === server) { await server.stop(); setActiveServer(null); } }
    catch { /* ignore */ }
  };
  process.once("SIGINT", () => { void shutdown().finally(() => process.exit(0)); });
  process.once("SIGTERM", () => { void shutdown().finally(() => process.exit(0)); });

  const control = writeControlFile({ pid: process.pid, port, host, startedAt: Date.now() });
  // Avoid logging the control token.
  void control;
  setActiveServer(server);
  return server;
}

export function makeSession(mode: SessionMode, meta: WormholeSession["meta"], ttlMinutes: number): WormholeSession {
  const now = Date.now();
  return {
    id: generateSessionId(), mode, code: generatePairingCode(), token: generateToken(),
    createdAt: now, expiresAt: now + ttlMinutes * 60_000, meta,
    used: false, completed: false, failed: false, bytesTransferred: 0, clientSockets: new Set(),
  };
}

async function showSessionInfo(server: ActiveServer, s: WormholeSession): Promise<void> {
  const url = `${server.url}/?s=${encodeURIComponent(s.id)}&t=${encodeURIComponent(s.token)}`;
  log.blank();
  log.kv("PAIRING CODE:", theme.primary.bold(s.code));
  log.kv("URL:", theme.cyan(url));
  log.kv("EXPIRES:", theme.gray(new Date(s.expiresAt).toLocaleTimeString()));
  log.blank();
  try { console.log(await renderQrToTerminal(url)); }
  catch { log.warn("Could not render QR code here. Use the URL or pairing code."); }
  log.blank();
  log.info("Scan the QR code or open the URL on a device on the same Wi-Fi.");
  log.info("Windows: allow Node.js through Windows Firewall (Private networks) if prompted.");
  log.info("If the phone cannot connect, run: wormhole doctor");
}

function intro(server: ActiveServer, title: string): void {
  log.blank();
  log.system("Initializing WORMHOLE...");
  log.network(`Local interface detected: ${server.host}`);
  log.network(`Listening on 0.0.0.0:${server.port} (advertising http://${server.host}:${server.port})`);
  log.security("Pairing engine ready.");
  log.system(title);
  log.blank();
  if (server.host === "127.0.0.1") {
    log.warn("No LAN IP detected; using 127.0.0.1. Other devices will NOT be able to connect.");
    log.info("Connect to Wi-Fi/Ethernet or set a host: wormhole config --host <lan-ip>");
  }
}

export async function startSendSession(filePath: string, opts: StartOptions = {}): Promise<void> {
  const cfg = loadConfig();
  const server = await ensureServer(opts);
  const stat = fs.statSync(filePath);
  const name = path.basename(filePath);
  const s = makeSession("send", { name, sizeBytes: stat.size, filePath }, cfg.sessionTtlMinutes);
  addSession(s);
  intro(server, "Transfer server initialized.");
  log.kv("FILE:", theme.white(name));
  log.kv("SIZE:", theme.white(formatBytes(stat.size)));
  log.status("Waiting for receiver...");
  await showSessionInfo(server, s);
  log.status("Press Ctrl+C to stop the session.");
}

export async function startReceiveSession(opts: StartOptions & { outDir?: string } = {}): Promise<void> {
  const cfg = loadConfig();
  const server = await ensureServer(opts);
  const outDir = path.resolve(opts.outDir ?? cfg.receiveDir);
  fs.mkdirSync(outDir, { recursive: true });
  const s = makeSession("receive", { name: "Incoming files", filePath: outDir }, cfg.sessionTtlMinutes);
  addSession(s);
  intro(server, "Receive server initialized.");
  log.kv("MODE:", theme.white("RECEIVE (phone -> computer)"));
  log.kv("SAVE TO:", theme.white(outDir));
  log.status("Waiting for sender...");
  await showSessionInfo(server, s);
  log.status("Press Ctrl+C to stop the session.");
}

export async function startShareSession(opts: { kind: "text" | "url"; value: string; port?: number }): Promise<void> {
  const cfg = loadConfig();
  const server = await ensureServer({ port: opts.port });
  if (opts.kind === "url") {
    let parsed: URL;
    try { parsed = new URL(opts.value); } catch { throw new Error("Invalid URL. Include the scheme, e.g. https://example.com"); }
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only http(s) URLs are supported.");
  }
  const meta = opts.kind === "text"
    ? { name: "Shared text", text: opts.value, sizeBytes: Buffer.byteLength(opts.value, "utf8") }
    : { name: "Shared URL", url: opts.value };
  const s = makeSession(opts.kind, meta, cfg.sessionTtlMinutes);
  addSession(s);
  intro(server, "Share session initialized.");
  log.kv("MODE:", theme.white(opts.kind.toUpperCase()));
  if (opts.kind === "url") log.kv("URL:", theme.cyan(opts.value));
  else log.kv("SIZE:", theme.white(formatBytes(Buffer.byteLength(opts.value, "utf8"))));
  log.status("Waiting for receiver...");
  await showSessionInfo(server, s);
  log.status("Press Ctrl+C to stop the session.");
}
