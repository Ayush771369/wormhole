import { TAG, theme } from "./colors.js";

function write(line: string): void {
  process.stdout.write(line + "\n");
}

export const log = {
  system(msg: string) { write(`${TAG.system} ${theme.dim(msg)}`); },
  network(msg: string) { write(`${TAG.network} ${theme.cyan(msg)}`); },
  security(msg: string) { write(`${TAG.security} ${theme.amber(msg)}`); },
  transfer(msg: string) { write(`${TAG.transfer} ${theme.cyan(msg)}`); },
  status(msg: string) { write(`${TAG.status} ${theme.dim(msg)}`); },
  success(msg: string) { write(`${TAG.success} ${theme.primary(msg)}`); },
  warn(msg: string) { write(`${TAG.warn} ${theme.amber(msg)}`); },
  error(msg: string) { write(`${TAG.error} ${theme.red(msg)}`); },
  info(msg: string) { write(`${TAG.info} ${theme.gray(msg)}`); },
  blank() { write(""); },
  raw(line: string) { write(line); },
  kv(label: string, value: string) { write(`${theme.gray(label.padEnd(14))} ${theme.white(value)}`); },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function progressBar(percent: number, width = 28): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  const empty = width - filled;
  const bar = "█".repeat(filled) + "░".repeat(empty);
  return `${theme.primary(bar)} ${theme.white(clamped.toFixed(0).padStart(3))}%`;
}
