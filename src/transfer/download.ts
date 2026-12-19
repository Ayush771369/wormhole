import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Express, Request, Response } from "express";
import { authorizeSession, getBearerOrHeaderToken } from "../security/tokens.js";
import { broadcast } from "./events.js";
import { appendHistory } from "../storage/history.js";
import { log, formatBytes, progressBar } from "../terminal/logger.js";

function contentType(name: string): string {
  const ext = path.extname(name).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8", ".json": "application/json",
    ".zip": "application/zip", ".mp4": "video/mp4", ".mp3": "audio/mpeg",
  };
  return map[ext] ?? "application/octet-stream";
}

export function registerDownloadRoutes(app: Express): void {
  app.get("/api/download/:id", async (req: Request, res: Response) => {
    const id = req.params.id;
    const token = getBearerOrHeaderToken(req) ?? (typeof req.query.t === "string" ? req.query.t : null);
    const auth = authorizeSession(id, token);
    if (!auth.ok || !auth.session) { res.status(auth.status).json({ error: auth.message }); return; }
    const session = auth.session;

    if (session.mode !== "send") { res.status(400).json({ error: "Not a file-send session" }); return; }
    if (session.used && session.completed) { res.status(410).json({ error: "Already transferred" }); return; }
    if (!session.meta.filePath || !fs.existsSync(session.meta.filePath)) {
      res.status(404).json({ error: "Source file unavailable" }); return;
    }

    const filePath = session.meta.filePath;
    const total = fs.statSync(filePath).size;
    const name = session.meta.name;
    session.used = true;
    session.bytesTransferred = 0;

    res.setHeader("Content-Type", contentType(name));
    res.setHeader("Content-Length", String(total));
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");

    log.network(`Receiver connected for "${name}".`);
    log.transfer("Transfer started.");
    broadcast(session, { type: "transfer-start", sessionId: id, direction: "download", name, total });

    let last = 0;
    const meter = new Transform({
      transform(chunk, _enc, cb) {
        session.bytesTransferred += chunk.length;
        const percent = total > 0 ? (session.bytesTransferred / total) * 100 : 100;
        broadcast(session, { type: "progress", sessionId: id, direction: "download", bytes: session.bytesTransferred, total, percent });
        const now = Date.now();
        if (now - last > 250 || session.bytesTransferred === total) {
          last = now;
          process.stdout.write("\r          \r");
          process.stdout.write(`[ TRANSFER ] ${progressBar(percent)}  ${formatBytes(session.bytesTransferred)}/${formatBytes(total)}`);
        }
        cb(null, chunk);
      },
    });

    try {
      await pipeline(fs.createReadStream(filePath), meter, res);
      process.stdout.write("\n");
      session.completed = true;
      log.success(`Transfer completed: ${name} (${formatBytes(total)})`);
      broadcast(session, { type: "transfer-complete", sessionId: id, direction: "download", name, total });
      appendHistory({ id: session.id, timestamp: new Date().toISOString(), direction: "send", name, sizeBytes: total, status: "completed" });
    } catch (err) {
      process.stdout.write("\n");
      if (!res.writableEnded) res.destroy();
      session.failed = true;
      session.cancelReason = "transfer interrupted";
      const msg = err instanceof Error ? err.message : String(err);
      log.error(`Transfer failed: ${msg}`);
      broadcast(session, { type: "transfer-error", sessionId: id, message: "Transfer interrupted" });
      appendHistory({ id: session.id, timestamp: new Date().toISOString(), direction: "send", name, sizeBytes: total, status: "failed", detail: msg });
    }
  });

  app.get("/api/share/:id", (req: Request, res: Response) => {
    const id = req.params.id;
    const token = getBearerOrHeaderToken(req) ?? (typeof req.query.t === "string" ? req.query.t : null);
    const auth = authorizeSession(id, token);
    if (!auth.ok || !auth.session) { res.status(auth.status).json({ error: auth.message }); return; }
    const session = auth.session;
    if (session.mode !== "text" && session.mode !== "url") { res.status(400).json({ error: "Not a share session" }); return; }
    session.used = true;
    session.completed = true;
    const payload = session.mode === "text" ? { kind: "text", text: session.meta.text } : { kind: "url", url: session.meta.url };
    res.json(payload);
    broadcast(session, { type: "transfer-complete", sessionId: id, direction: session.mode, name: session.meta.name });
    log.success(`${session.mode === "text" ? "Text" : "URL"} delivered to receiver.`);
    appendHistory({ id: session.id, timestamp: new Date().toISOString(), direction: session.mode, name: session.meta.name, sizeBytes: session.meta.sizeBytes, status: "completed" });
  });
}
