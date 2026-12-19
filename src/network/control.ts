import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { generateToken } from "../security/pairing.js";

export interface ControlFile {
  pid: number;
  port: number;
  host: string;
  token: string;
  startedAt: number;
}

export function controlPath(): string {
  return path.join(os.homedir(), ".wormhole", "server.json");
}

export function writeControlFile(data: Omit<ControlFile, "token">): ControlFile {
  const control: ControlFile = { ...data, token: generateToken(16) };
  fs.mkdirSync(path.dirname(controlPath()), { recursive: true });
  fs.writeFileSync(controlPath(), JSON.stringify(control) + "\n", { encoding: "utf8", mode: 0o600 });
  return control;
}

export function readControlFile(): ControlFile | null {
  try {
    const raw = JSON.parse(fs.readFileSync(controlPath(), "utf8")) as ControlFile;
    if (!raw || !Number.isInteger(raw.port) || !raw.token) return null;
    return raw;
  } catch {
    return null;
  }
}

export function removeControlFile(): void {
  try { fs.unlinkSync(controlPath()); } catch { /* ignore */ }
}
