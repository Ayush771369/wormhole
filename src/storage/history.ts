import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export type TransferDirection = "send" | "receive" | "text" | "url";
export type TransferStatus = "completed" | "failed" | "expired" | "cancelled";

export interface HistoryEntry {
  id: string;
  timestamp: string;
  direction: TransferDirection;
  name: string;
  sizeBytes?: number;
  status: TransferStatus;
  detail?: string;
}

const MAX = 200;
function file(): string { return path.join(os.homedir(), ".wormhole", "history.json"); }
function ensure(): void { fs.mkdirSync(path.dirname(file()), { recursive: true }); }

export function loadHistory(): HistoryEntry[] {
  ensure();
  if (!fs.existsSync(file())) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8"));
    return Array.isArray(data) ? data as HistoryEntry[] : [];
  } catch { return []; }
}

export function appendHistory(entry: HistoryEntry): void {
  ensure();
  const entries = loadHistory();
  entries.unshift(entry);
  fs.writeFileSync(file(), JSON.stringify(entries.slice(0, MAX), null, 2) + "\n", "utf8");
}

export function clearHistory(): void {
  ensure();
  fs.writeFileSync(file(), "[]\n", "utf8");
}

function size(bytes?: number): string {
  if (bytes == null) return "-".padEnd(10);
  if (bytes < 1024) return `${bytes}B`.padEnd(10);
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 ? v.toFixed(1) : v.toFixed(2)}${units[i]}`.padEnd(10);
}

export function formatHistory(entries: HistoryEntry[]): string {
  if (entries.length === 0) return "No transfer history.";
  const lines = [
    `${"TIME".padEnd(20)} ${"DIR".padEnd(8)} ${"STATUS".padEnd(10)} ${"SIZE".padEnd(10)} NAME`,
    "-".repeat(78),
    ...entries.slice(0, 30).map((e) => {
      const time = e.timestamp.replace("T", " ").slice(0, 19);
      return `${time} ${e.direction.padEnd(8)} ${e.status.padEnd(10)} ${size(e.sizeBytes)} ${e.name}`;
    }),
  ];
  return lines.join("\n");
}
