import path from "node:path";

const INVALID = /[<>:"/\\|?*\x00-\x1f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(INVALID, "_").trim();
  const cleaned = base.replace(/[. ]+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") return "upload.bin";
  if (RESERVED.test(cleaned)) return `_${cleaned}`;
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}

export function isPathInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function safeJoinReceiveDir(receiveDir: string, filename: string): string {
  if (path.isAbsolute(filename) || filename.split(/[\\/]/).some((p) => p === ".." || p === ".")) {
    throw new Error("Invalid filename");
  }
  const target = path.resolve(receiveDir, sanitizeFilename(filename));
  const parent = path.resolve(receiveDir);
  if (!target.startsWith(parent + path.sep)) throw new Error("Invalid filename");
  return target;
}

export function isPrivateLanIp(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

export function parsePort(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value));
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}
