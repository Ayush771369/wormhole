import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import http from "node:http";
import { WebSocketServer } from "ws";
import { registerDownloadRoutes } from "../src/transfer/download.js";
import { registerUploadRoutes } from "../src/transfer/upload.js";
import { makeSession } from "../src/network/server.js";
import { setActiveServer, getActiveServer, type ActiveServer } from "../src/network/sessions.js";
import { loadConfig, saveConfig } from "../src/storage/config.js";

function sha256(buf: Buffer): string { return crypto.createHash("sha256").update(buf).digest("hex"); }

describe("real streaming transfers over HTTP", () => {
  let server: http.Server;
  let base = "";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wh-integration-"));
  const originalConfig = loadConfig();

  beforeAll(async () => {
    saveConfig({ receiveDir: path.join(tmp, "received"), maxUploadMb: 10 });
    const app = express();
    app.use(express.json());
    app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'wormhole', version: '1.0.0' }));
    registerDownloadRoutes(app);
    registerUploadRoutes(app);
    server = http.createServer(app);
    const wss = new WebSocketServer({ server });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    base = `http://127.0.0.1:${port}`;
    const active: ActiveServer = {
      httpServer: server, wss, port, host: "127.0.0.1", url: base,
      sessions: new Map(), startedAt: Date.now(), stop: async () => {},
    };
    setActiveServer(active);
  });

  afterAll(async () => {
    setActiveServer(null);
    await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(tmp, { recursive: true, force: true });
    saveConfig({ receiveDir: originalConfig.receiveDir, maxUploadMb: originalConfig.maxUploadMb });
  });

  it("downloads a file and hash matches", async () => {
    const source = path.join(tmp, "payload.bin");
    const data = crypto.randomBytes(512 * 1024);
    fs.writeFileSync(source, data);
    const s = makeSession("send", { name: "payload.bin", sizeBytes: data.length, filePath: source }, 5);
    getActiveServer()!.sessions.set(s.id, s);

    const res = await fetch(`${base}/api/download/${s.id}`, { headers: { "X-Wormhole-Token": s.token } });
    expect(res.status).toBe(200);
    const received = Buffer.from(await res.arrayBuffer());
    expect(sha256(received)).toBe(sha256(data));
    // stream pipeline updates session state after response flush; poll briefly
    await new Promise((r) => setTimeout(r, 100));
    expect(s.completed).toBe(true);
  });

  it("exposes a local health endpoint", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.name).toBe("wormhole");
  });

  it("rejects download without token", async () => {
    const source = path.join(tmp, "secret.bin");
    fs.writeFileSync(source, "secret");
    const s = makeSession("send", { name: "secret.bin", sizeBytes: 5, filePath: source }, 5);
    getActiveServer()!.sessions.set(s.id, s);
    const res = await fetch(`${base}/api/download/${s.id}`);
    expect(res.status).toBe(401);
  });

  it("uploads multipart file and hash matches", async () => {
    const s = makeSession("receive", { name: "Incoming files", filePath: path.join(tmp, "received") }, 5);
    getActiveServer()!.sessions.set(s.id, s);
    const data = crypto.randomBytes(256 * 1024);
    const form = new FormData();
    form.append("files", new Blob([data]), "uploaded.bin");
    const res = await fetch(`${base}/api/upload/${s.id}`, {
      method: "POST", headers: { "X-Wormhole-Token": s.token }, body: form,
    });
    expect(res.status).toBe(200);
    const savedPath = path.join(tmp, "received", "uploaded.bin");
    expect(fs.existsSync(savedPath)).toBe(true);
    expect(sha256(fs.readFileSync(savedPath))).toBe(sha256(data));
    expect(s.completed).toBe(true);
  });

  it("enforces upload size limit", async () => {
    saveConfig({ maxUploadMb: 0.00001 });
    const s = makeSession("receive", { name: "Incoming files", filePath: path.join(tmp, "received") }, 5);
    getActiveServer()!.sessions.set(s.id, s);
    const form = new FormData();
    form.append("files", new Blob([Buffer.alloc(10_000)]), "too-big.bin");
    const res = await fetch(`${base}/api/upload/${s.id}`, {
      method: "POST", headers: { "X-Wormhole-Token": s.token }, body: form,
    });
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(tmp, "received", "too-big.bin"))).toBe(false);
    saveConfig({ maxUploadMb: 10 });
  });
});
