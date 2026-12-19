import { readControlFile, removeControlFile } from "../../network/control.js";
import { getActiveServer, setActiveServer } from "../../network/sessions.js";
import { log } from "../../terminal/logger.js";

export async function runStop(): Promise<void> {
  const active = getActiveServer();
  if (active) {
    await active.stop();
    setActiveServer(null);
    removeControlFile();
    log.success("WORMHOLE server stopped.");
    return;
  }

  const control = readControlFile();
  if (!control) { log.warn("No active WORMHOLE server is running."); return; }

  try {
    const res = await fetch(`http://127.0.0.1:${control.port}/api/stop`, {
      method: "POST",
      headers: { "X-Wormhole-Token": control.token },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      log.success(`WORMHOLE server on port ${control.port} stopped.`);
    } else {
      // Stale control file.
      removeControlFile();
      log.warn("No running server responded. Removed stale control file.");
    }
  } catch {
    // Process may have exited; clean up stale control.
    removeControlFile();
    log.warn("No running server responded. Removed stale control file.");
  }
}
