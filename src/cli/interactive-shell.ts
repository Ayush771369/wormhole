import readline from "node:readline";
import { Command } from "commander";
import { theme } from "../terminal/colors.js";
import { log } from "../terminal/logger.js";

function help(): void {
  log.blank();
  log.info("Commands:");
  for (const [cmd, desc] of [
    ["send <file-path>", "Share a file (computer -> phone)"],
    ["receive", "Receive files (phone -> computer)"],
    ["share --text \"...\"", "Share text"],
    ["share --url \"...\"", "Share a URL"],
    ["status", "Show network/session status"],
    ["history", "Show transfer history"],
    ["config", "Show/update config"],
    ["stop", "Stop active transfer server"],
    ["doctor", "Diagnose LAN connectivity issues"],
    ["help", "Show this help"],
    ["exit", "Exit shell"],
  ]) console.log(`  ${theme.primary(cmd.padEnd(24))} ${theme.gray(desc)}`);
  log.blank();
}

export function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = "", quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && i + 1 < input.length && (input[i + 1] === quote || input[i + 1] === "\\")) { cur += input[i + 1]; i++; }
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) { if (cur) { out.push(cur); cur = ""; } continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export async function runInteractiveShell(program: Command): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin, output: process.stdout, terminal: Boolean(process.stdout.isTTY),
    historySize: 100, prompt: theme.primary("wormhole@localhost:~$ "),
  });

  const run = async (line: string) => {
    const t = line.trim();
    if (!t) { rl.prompt(); return; }
    if (t === "exit" || t === "quit") { rl.close(); return; }
    if (t === "help" || t === "?") { help(); rl.prompt(); return; }
    if (t === "clear" || t === "cls") { console.clear(); rl.prompt(); return; }
    const argv = [process.argv[0], process.argv[1], ...tokenize(t)];
    try { await program.parseAsync(argv); }
    catch (err) { log.error(err instanceof Error ? err.message : String(err)); }
    rl.prompt();
  };

  rl.on("line", (line) => { void run(line); });
  rl.on("SIGINT", () => { log.blank(); log.info("Use 'exit' to quit."); rl.prompt(); });
  rl.on("close", () => { log.blank(); log.system("WORMHOLE session closed."); process.exit(0); });
  rl.prompt();
}
