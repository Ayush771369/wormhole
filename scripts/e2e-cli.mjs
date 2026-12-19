import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wormhole-e2e-"));
const file = path.join(dir, "sample.bin");
const data = crypto.randomBytes(1024 * 256);
fs.writeFileSync(file, data);

const child = spawn(process.execPath, ["dist/cli/index.js", "send", file, "--port", "8099"], {
  cwd: process.cwd(),
  env: process.env,
  stdio: ["ignore", "pipe", "pipe"],
});

let out = "";
let url = null;
const stripAnsi = (s) => s.replace(/\x1B\[[0-9;]*m/g, "");
const extract = (chunk) => {
  out += chunk.toString();
  process.stdout.write(chunk);
  const m = stripAnsi(out).match(/http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/\?s=[^\s]+/);
  if (m && !url) url = m[0];
};
child.stdout.on("data", extract);
child.stderr.on("data", (c) => process.stderr.write(c));

const deadline = Date.now() + 15000;
while (!url && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 100));
}
if (!url) {
  child.kill();
  throw new Error("CLI did not print a connection URL");
}

const pageUrl = new URL(url);
const sessionId = pageUrl.searchParams.get("s");
const token = pageUrl.searchParams.get("t");
const downloadUrl = `${pageUrl.origin}/api/download/${sessionId}?t=${encodeURIComponent(token)}`;
const res = await fetch(downloadUrl);
console.log("E2E response", res.status, res.headers.get("content-type"), res.headers.get("content-length"));
if (!res.ok) throw new Error(`Download failed: ${res.status}: ${await res.text()}`);
const received = Buffer.from(await res.arrayBuffer());
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
if (sha(received) !== sha(data)) throw new Error("Hash mismatch");
if (!/PAIRING CODE/.test(out)) throw new Error("Pairing code missing");
if (!/[█▄▀ ]{4,}/.test(out)) throw new Error("QR code missing");

child.kill("SIGINT");
await new Promise((r) => child.once("exit", r));
console.log(`\nE2E OK: real CLI download matched SHA-256 (${sha(received).slice(0, 16)}...)`);
fs.rmSync(dir, { recursive: true, force: true });
