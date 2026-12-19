import http from "node:http";
import { execSync } from "node:child_process";
import { loadConfig, getConfigPath } from "../../storage/config.js";
import { pickPrimaryAddress } from "../../network/address-discovery.js";
import { readControlFile } from "../../network/control.js";
import { getActiveServer } from "../../network/sessions.js";
import { log } from "../../terminal/logger.js";
import { theme } from "../../terminal/colors.js";

type Status = "OK" | "WARN" | "FAIL" | "INFO";

function line(status: Status, msg: string): void {
  const tag = status === "OK" ? theme.primary("[  OK  ]")
    : status === "WARN" ? theme.amber("[ WARN ]")
    : status === "FAIL" ? theme.red("[ FAIL ]")
    : theme.cyan("[ INFO ]");
  console.log(`${tag} ${msg}`);
}

function tryExec(cmd: string): string | null {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

async function httpCheck(url: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 2500 }, (res) => {
      res.resume();
      resolve({ ok: res.statusCode === 200, detail: `HTTP ${res.statusCode}` });
    });
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, detail: "timeout" }); });
    req.on("error", (e) => resolve({ ok: false, detail: e.message }));
  });
}

function getNetTcpListen(port: number): string | null {
  if (process.platform === "win32") {
    return tryExec(`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress"`);
  }
  return tryExec(`ss -ltnp | grep :${port} || netstat -an | grep ${port} | grep LISTEN`);
}

function getWindowsNetworkProfile(): string | null {
  if (process.platform !== "win32") return null;
  return tryExec(`powershell -NoProfile -Command "Get-NetConnectionProfile | Select-Object Name,InterfaceAlias,NetworkCategory | ConvertTo-Json -Compress"`);
}

function getWindowsFirewallRuleDetails(port: number): string | null {
  if (process.platform !== "win32") return null;
  const script = `Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow | ForEach-Object { $p = $_ | Get-NetFirewallPortFilter; if ($p.LocalPort -eq '${port}') { $a = $_ | Get-NetFirewallAddressFilter; [PSCustomObject]@{Name=$_.Name; Profile=$_.Profile.ToString(); RemoteAddress=($a.RemoteAddress -join ','); LocalPort=($p.LocalPort -join ',')} | ConvertTo-Json -Compress } }`;
  return tryExec(`powershell -NoProfile -Command "${script.replace(/"/g, '\\"')}"`);
}

export async function runDoctor(): Promise<void> {
  const cfg = loadConfig();
  const { address, candidates, usedOverride } = pickPrimaryAddress(cfg.host);
  const active = getActiveServer();
  const control = readControlFile();
  const port = active?.port ?? control?.port ?? cfg.port;

  log.blank();
  log.system("WORMHOLE doctor — local diagnostics");
  log.info("This checks local configuration. It cannot prove a remote phone can reach this PC.");
  log.blank();

  line("INFO", `Config: ${getConfigPath()}`);
  line("INFO", `Configured port: ${cfg.port} · TTL: ${cfg.sessionTtlMinutes} min · Max upload: ${cfg.maxUploadMb} MB`);
  if (cfg.host) line("WARN", `Manual host override is set: ${cfg.host} (use \`wormhole config --reset-host\` if wrong)`);
  else line("OK", "No manual host override.");

  log.blank();
  line("INFO", "Network interfaces (IPv4 candidates):");
  if (candidates.length === 0) {
    line("FAIL", "No usable LAN IPv4 interface found. Connect to Wi-Fi/Ethernet.");
  } else {
    for (const c of candidates) {
      const mark = c.address === address ? "selected" : "       ";
      line(c.address === address ? "OK" : "INFO", `${mark} ${c.name.padEnd(26)} ${c.address}  mask=${c.netmask}  score=${c.score}${c.privateLan ? " private-LAN" : ""}`);
    }
  }
  if (address) line("OK", `Selected LAN URL host: ${address}${usedOverride ? " (override)" : ""}`);
  else line("FAIL", "No LAN address selected; URL would fall back to 127.0.0.1 (not reachable from phone).");

  const expectedUrl = `http://${address ?? "127.0.0.1"}:${port}/`;
  line("INFO", `Expected share URL base: ${expectedUrl}`);
  if (control && control.host !== (address ?? "127.0.0.1")) {
    line("WARN", `Running server control file reports host ${control.host}:${control.port} but current selected host is ${address ?? "127.0.0.1"}. Restart the session.`);
  }

  log.blank();
  if (active) line("OK", `Active server in this process: ${active.url}`);
  else if (control) line("WARN", `Control file exists: pid=${control.pid} host=${control.host} port=${control.port} (server may be in another process)`);
  else line("INFO", "No active WORMHOLE server detected in this process. Start one with `wormhole send/receive/share`.");

  const listen = getNetTcpListen(port);
  if (listen) {
    line("OK", `Port ${port} is listening:`);
    console.log(theme.gray("    " + listen.replace(/\n/g, "\n    ")));
    const hasAll = listen.includes("0.0.0.0") || listen.includes("::") || listen.toLowerCase().includes("any");
    const loopbackOnly = listen.includes("127.0.0.1") && !hasAll;
    if (loopbackOnly) line("FAIL", "Server appears bound to loopback only. Remote devices cannot connect.");
    else if (hasAll) line("OK", "Bind includes all interfaces (0.0.0.0/::).");
  } else {
    line("WARN", `Could not confirm a listener on port ${port}. ${active || control ? "Check permissions." : "Start a session first."}`);
  }

  log.blank();
  const localHealth = await httpCheck(`http://127.0.0.1:${port}/api/health`);
  line(localHealth.ok ? "OK" : "WARN", `Local health http://127.0.0.1:${port}/api/health -> ${localHealth.detail}`);
  if (address) {
    const lanHealth = await httpCheck(`http://${address}:${port}/api/health`);
    line(lanHealth.ok ? "OK" : "WARN", `LAN self-check http://${address}:${port}/api/health -> ${lanHealth.detail}`);
    if (!lanHealth.ok && localHealth.ok) {
      line("WARN", "Localhost works but LAN IP self-check failed. This can indicate firewall/binding/interface issues.");
    }
  }

  if (process.platform === "win32") {
    log.blank();
    const profile = getWindowsNetworkProfile();
    if (profile) {
      line("INFO", "Windows network profile(s):");
      console.log(theme.gray("    " + profile.replace(/\n/g, "\n    ")));
    }
    line("INFO", "Windows Firewall (inbound allow rules matching port):");
    const details = getWindowsFirewallRuleDetails(port);
    if (details) {
      console.log(theme.gray("    " + details.replace(/\n/g, "\n    ")));
      line("OK", `Found enabled inbound allow rule(s) referencing port ${port}.`);
      line("WARN", "A matching rule does not guarantee reachability (profile/scope/interface can still block).");
    } else {
      line("WARN", `No enabled inbound allow rule found specifically for port ${port}.`);
      line("INFO", "When Windows prompts, allow Node.js on Private networks. Or create a scoped rule:");
      line("INFO", `  New-NetFirewallRule -DisplayName "WORMHOLE ${port}" -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${port} -Profile Private`);
    }
  }

  log.blank();
  log.system("Interpretation");
  line("INFO", "If the phone shows ERR_ADDRESS_UNREACHABLE but laptop self-check is OK:");
  line("INFO", "  1. Confirm both devices are on the same SSID (not guest/isolated Wi-Fi).");
  line("INFO", "  2. Check router AP/client isolation (common on Xiaomi routers like 192.168.31.1).");
  line("INFO", "  3. Confirm the phone IP is in the same subnet (e.g. 192.168.31.x / 255.255.255.0).");
  line("INFO", "  4. Temporarily test with another device on the same Wi-Fi to isolate phone-vs-network.");
  line("INFO", "  5. If VPN/private relay is enabled on the phone, disable it for the test.");
  line("INFO", "  6. Packet capture clue: ZERO TCP SYNs seen by pktmon on the laptop during phone attempts means packets never reached Windows (path/router isolation), not a Node bind/URL bug.");
  line("INFO", "  7. Do NOT disable Windows Firewall. Use a scoped Private-network rule for the port if needed.");
  line("WARN", "Remote device connectivity was NOT verified by this command.");
  log.blank();
}
