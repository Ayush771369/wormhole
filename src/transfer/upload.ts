import fs from "node:fs";
import path from "node:path";
import Busboy from "busboy";
import type { Express, Request, Response } from "express";
import { authorizeSession, getBearerOrHeaderToken } from "../security/tokens.js";
import { broadcast } from "./events.js";
import { appendHistory } from "../storage/history.js";
import { loadConfig } from "../storage/config.js";
import { sanitizeFilename } from "../security/validation.js";
import { log, formatBytes, progressBar } from "../terminal/logger.js";

function uniqueTarget(dir: string, filename: string): string {
  const safe = sanitizeFilename(filename);
  const parsed = path.parse(safe);
  let candidate = path.join(dir, safe);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${i})${parsed.ext}`);
    i++;
  }
  return candidate;
}

export function registerUploadRoutes(app: Express): void {
  app.post("/api/upload/:id", (req: Request, res: Response) => {
    const id = req.params.id;
    const token = getBearerOrHeaderToken(req) ?? (typeof req.query.t === "string" ? req.query.t : null);
    const auth = authorizeSession(id, token);
    if (!auth.ok || !auth.session) { res.status(auth.status).json({ error: auth.message }); return; }
    const session = auth.session;

    if (session.mode !== "receive") { res.status(400).json({ error: "Not a receive session" }); return; }
    const cfg = loadConfig();
    const outDir = path.resolve(session.meta.filePath || cfg.receiveDir);
    fs.mkdirSync(outDir, { recursive: true });

    const contentType = req.headers["content-type"];
    if (!contentType || !contentType.includes("multipart/form-data")) {
      res.status(400).json({ error: "Expected multipart/form-data" }); return;
    }

    // Enforce size from config with a minimum so fractional test/dev configs still work.
    const maxBytes = Math.max(1024, Math.floor(cfg.maxUploadMb * 1024 * 1024));
    let bb: ReturnType<typeof Busboy>;
    try {
      bb = Busboy({ headers: req.headers, limits: { files: 10, fileSize: maxBytes, fields: 20 } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg }); return;
    }

    const saved: Array<{ name: string; size: number }> = [];
    const errors: string[] = [];
    const pending: Promise<void>[] = [];
    let filesSeen = 0;

    bb.on("file", (_field, file, info) => {
      filesSeen++;
      const safeName = sanitizeFilename(info.filename || `upload-${Date.now()}.bin`);
      const target = uniqueTarget(outDir, safeName);
      const temp = target + ".part-" + Math.random().toString(16).slice(2);
      const totalHeader = Number(req.headers["content-length"] || 0) || undefined;
      let bytes = 0;
      let last = 0;

      log.network(`Receiving file: ${safeName}`);
      broadcast(session, { type: "transfer-start", sessionId: id, direction: "upload", name: safeName, total: totalHeader });

      const out = fs.createWriteStream(temp, { flags: "wx" });
      const p = new Promise<void>((resolve) => {
        file.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          session.bytesTransferred += chunk.length;
          const pct = totalHeader ? Math.min(100, (bytes / totalHeader) * 100) : 0;
          broadcast(session, { type: "progress", sessionId: id, direction: "upload", name: safeName, bytes, total: totalHeader, percent: pct });
          const now = Date.now();
          if (now - last > 250) {
            last = now;
            process.stdout.write("\r          \r");
            if (totalHeader) process.stdout.write(`[ TRANSFER ] ${progressBar(pct)}  ${formatBytes(bytes)}/${formatBytes(totalHeader)}`);
            else process.stdout.write(`[ TRANSFER ] ${formatBytes(bytes)} received`);
          }
        });
        file.on("limit", () => {
          errors.push(`File exceeds max upload size (${cfg.maxUploadMb} MB): ${safeName}`);
          file.unpipe(out);
          out.destroy();
          file.resume();
        });
        out.on("error", (err) => { errors.push(err.message); resolve(); });
        out.on("close", () => {
          if (errors.length === 0) {
            try {
              fs.renameSync(temp, target);
              const st = fs.statSync(target);
              saved.push({ name: path.basename(target), size: st.size });
              log.success(`Received: ${path.basename(target)} (${formatBytes(st.size)})`);
              broadcast(session, { type: "file-received", sessionId: id, name: path.basename(target), size: st.size });
              appendHistory({ id: `${session.id}:${path.basename(target)}:${Date.now()}`, timestamp: new Date().toISOString(), direction: "receive", name: path.basename(target), sizeBytes: st.size, status: "completed" });
            } catch (err) {
              errors.push(err instanceof Error ? err.message : String(err));
            }
          } else {
            try { fs.unlinkSync(temp); } catch { /* ignore */ }
          }
          resolve();
        });
      });
      pending.push(p);
      file.pipe(out);
    });

    bb.on("error", (err: Error) => { errors.push(err.message); });
    bb.on("close", async () => {
      await Promise.all(pending);
      process.stdout.write("\n");
      if (errors.length > 0) {
        session.failed = true;
        broadcast(session, { type: "transfer-error", sessionId: id, message: errors[0] });
        if (!res.headersSent) res.status(400).json({ ok: false, error: errors[0], saved });
        return;
      }
      if (filesSeen === 0) {
        session.failed = true;
        if (!res.headersSent) res.status(400).json({ ok: false, error: "No file was uploaded", saved });
        return;
      }
      session.completed = true;
      session.used = true;
      broadcast(session, { type: "transfer-complete", sessionId: id, direction: "upload", saved });
      if (!res.headersSent) res.json({ ok: true, saved });
    });

    req.pipe(bb);
  });
}
