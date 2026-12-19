#!/usr/bin/env node
import { Command } from "commander";
import { renderBanner, getVersion } from "../terminal/banner.js";
import { log } from "../terminal/logger.js";
import { theme } from "../terminal/colors.js";
import { loadConfig, saveConfig, getConfigPath } from "../storage/config.js";
import { loadHistory, clearHistory, formatHistory } from "../storage/history.js";
import { pickPrimaryAddress } from "../network/address-discovery.js";
import { getActiveServer } from "../network/sessions.js";
import { readControlFile } from "../network/control.js";
import { runSend } from "./commands/send.js";
import { runReceive } from "./commands/receive.js";
import { runShare } from "./commands/share.js";
import { runStop } from "./commands/stop.js";
import { runDoctor } from "./commands/doctor.js";
import { runInteractiveShell } from "./interactive-shell.js";

const program = new Command();
program.name("wormhole").description("WORMHOLE - Local network file and text sharing")
  .version(getVersion(), "-v, --version", "Show version")
  .helpOption("-h, --help", "Show help");

program.command("send").description("Send a file to another device on the local network")
  .argument("<file-path>", "Path to the file to send")
  .option("-p, --port <port>", "Port to use", (v) => Number(v))
  .action(async (file: string, opts: { port?: number }) => runSend(file, opts));

program.command("receive").description("Receive files from another device on the local network")
  .option("-p, --port <port>", "Port to use", (v) => Number(v))
  .option("-o, --out <dir>", "Output directory")
  .action(async (opts: { port?: number; out?: string }) => runReceive(opts));

program.command("share").description("Share text or a URL with another device")
  .option("--text <text>", "Text to share")
  .option("--url <url>", "URL to share")
  .option("-p, --port <port>", "Port to use", (v) => Number(v))
  .action(async (opts: { text?: string; url?: string; port?: number }) => runShare(opts));

program.command("status").description("Show network status and active session info").action(async () => {
  const cfg = loadConfig();
  const { address, candidates, usedOverride } = pickPrimaryAddress(cfg.host);
  const active = getActiveServer();
  console.log(renderBanner());
  log.system("WORMHOLE status");
  log.network(address ? `Primary LAN address: ${address}${usedOverride ? " (manual override)" : ""}` : "No usable LAN IPv4 address detected.");
  for (const c of candidates) {
    console.log(theme.gray(`  ${c.address === address ? "*" : "-"} ${c.name.padEnd(24)} ${c.address}  (score ${c.score})`));
  }
  log.info(`Default port: ${cfg.port}`);
  log.info(`Receive dir: ${cfg.receiveDir}`);
  log.info(`Max upload: ${cfg.maxUploadMb} MB · Session TTL: ${cfg.sessionTtlMinutes} min`);
  const control = readControlFile();
  log.status(active ? `Active server: ${active.url} (${active.sessions.size} session(s))` : control ? `Active server detected on port ${control.port} (pid ${control.pid}).` : "No active transfer server.");
  log.info("Windows: if another device cannot connect, allow Node.js through Windows Firewall for private networks.");
  log.blank();
});

program.command("history").description("Show recent transfer history")
  .option("--clear", "Clear transfer history")
  .action(async (opts: { clear?: boolean }) => {
    if (opts.clear) { clearHistory(); log.success("Transfer history cleared."); return; }
    console.log(theme.gray(formatHistory(loadHistory())));
  });

program.command("config").description("Show or update configuration")
  .option("--port <port>", "Default port", (v) => Number(v))
  .option("--receive-dir <dir>", "Default receive directory")
  .option("--max-upload-mb <mb>", "Max upload size in MB", (v) => Number(v))
  .option("--ttl <minutes>", "Session TTL in minutes", (v) => Number(v))
  .option("--host <ip>", "Manual LAN IP override")
  .option("--reset-host", "Clear manual host override")
  .action(async (opts: { port?: number; receiveDir?: string; maxUploadMb?: number; ttl?: number; host?: string; resetHost?: boolean }) => {
    const patch: Record<string, unknown> = {};
    if (opts.port != null) patch.port = opts.port;
    if (opts.receiveDir) patch.receiveDir = opts.receiveDir;
    if (opts.maxUploadMb != null) patch.maxUploadMb = opts.maxUploadMb;
    if (opts.ttl != null) patch.sessionTtlMinutes = opts.ttl;
    if (opts.host) patch.host = opts.host;
    if (opts.resetHost) patch.host = undefined;
    if (Object.keys(patch).length) {
      log.success("Configuration updated.");
      console.log(theme.gray(JSON.stringify(saveConfig(patch), null, 2)));
    } else {
      log.info(`Config file: ${getConfigPath()}`);
      console.log(theme.gray(JSON.stringify(loadConfig(), null, 2)));
    }
  });

program.command("stop").description("Stop the active WORMHOLE server/session").action(async () => runStop());

program.command("doctor").description("Diagnose local network/server issues for LAN sharing").action(async () => runDoctor());

async function main(): Promise<void> {
  if (process.argv.length === 2) {
    console.log(renderBanner());
    log.system("Initializing WORMHOLE...");
    const cfg = loadConfig();
    const { address } = pickPrimaryAddress(cfg.host);
    if (address) log.network(`Local interface detected: ${address}`);
    else log.warn("No LAN IPv4 detected. Connect to Wi-Fi/Ethernet before sharing.");
    log.security("Pairing engine ready.");
    log.system("Transfer daemon initialized.");
    log.status("Waiting for command...");
    log.blank();
    log.info("Type 'help' for commands. Press Ctrl+C to exit.");
    await runInteractiveShell(program);
    return;
  }
  await program.parseAsync(process.argv);
}

main().catch((err: unknown) => {
  log.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
