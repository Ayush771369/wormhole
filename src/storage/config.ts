import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface WormholeConfig {
  port: number;
  receiveDir: string;
  maxUploadMb: number;
  sessionTtlMinutes: number;
  host?: string;
}

const DEFAULTS: WormholeConfig = {
  port: 8080,
  receiveDir: path.join(os.homedir(), "Wormhole", "received"),
  maxUploadMb: 1024,
  sessionTtlMinutes: 5,
};

function dir(): string { return path.join(os.homedir(), ".wormhole"); }
function file(): string { return path.join(dir(), "config.json"); }
export function getConfigPath(): string { return file(); }
function ensure(): void { fs.mkdirSync(dir(), { recursive: true }); }

export function loadConfig(): WormholeConfig {
  ensure();
  const p = file();
  if (!fs.existsSync(p)) {
    fs.mkdirSync(DEFAULTS.receiveDir, { recursive: true });
    fs.writeFileSync(p, JSON.stringify(DEFAULTS, null, 2) + "\n", "utf8");
    return { ...DEFAULTS };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<WormholeConfig>;
    const cfg: WormholeConfig = { ...DEFAULTS, ...raw };
    if (!Number.isFinite(cfg.port) || cfg.port < 1 || cfg.port > 65535) cfg.port = DEFAULTS.port;
    if (!Number.isFinite(cfg.maxUploadMb) || cfg.maxUploadMb <= 0) cfg.maxUploadMb = DEFAULTS.maxUploadMb;
    if (!Number.isFinite(cfg.sessionTtlMinutes) || cfg.sessionTtlMinutes < 1) cfg.sessionTtlMinutes = DEFAULTS.sessionTtlMinutes;
    if (typeof cfg.receiveDir !== "string" || !cfg.receiveDir.trim()) cfg.receiveDir = DEFAULTS.receiveDir;
    cfg.receiveDir = path.resolve(cfg.receiveDir);
    fs.mkdirSync(cfg.receiveDir, { recursive: true });
    return cfg;
  } catch {
    try { fs.copyFileSync(p, p + ".bad"); } catch { /* ignore */ }
    fs.writeFileSync(p, JSON.stringify(DEFAULTS, null, 2) + "\n", "utf8");
    fs.mkdirSync(DEFAULTS.receiveDir, { recursive: true });
    return { ...DEFAULTS };
  }
}

export function saveConfig(patch: Partial<WormholeConfig>): WormholeConfig {
  const current = loadConfig();
  const next: WormholeConfig = { ...current, ...patch };
  if (next.receiveDir) next.receiveDir = path.resolve(next.receiveDir);
  ensure();
  fs.mkdirSync(next.receiveDir, { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}
