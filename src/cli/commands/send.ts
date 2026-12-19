import fs from "node:fs";
import path from "node:path";
import { log } from "../../terminal/logger.js";
import { startSendSession } from "../../network/server.js";

export interface SendOptions { port?: number; }

export async function runSend(file: string, opts: SendOptions): Promise<void> {
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    log.error(`File not found: ${resolved}`);
    process.exitCode = 1;
    return;
  }
  await startSendSession(resolved, { port: opts.port });
}
