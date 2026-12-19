import { log } from "../../terminal/logger.js";
import { startShareSession } from "../../network/server.js";

export interface ShareOptions { text?: string; url?: string; port?: number; }

export async function runShare(opts: ShareOptions): Promise<void> {
  const hasText = typeof opts.text === "string";
  const hasUrl = typeof opts.url === "string";
  if (hasText === hasUrl) {
    log.error("Use exactly one of --text or --url.");
    process.exitCode = 1;
    return;
  }
  if (hasText) {
    await startShareSession({ kind: "text", value: opts.text ?? "", port: opts.port });
  } else {
    await startShareSession({ kind: "url", value: opts.url ?? "", port: opts.port });
  }
}
