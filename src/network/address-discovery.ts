import os from "node:os";

export interface NetworkAddress {
  name: string;
  address: string;
  netmask: string;
  family: "IPv4";
  internal: boolean;
  score: number;
  privateLan: boolean;
}

export function isUsableIpv4(address: string, internal: boolean): boolean {
  if (internal) return false;
  const p = address.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (p[0] === 127 || p[0] === 0) return false;
  if (p[0] === 169 && p[1] === 254) return false;
  return true;
}

function score(name: string, address: string): number {
  const lower = name.toLowerCase();
  const [a, b] = address.split(".").map(Number);
  let s = a === 192 && b === 168 ? 30 : a === 10 ? 25 : a === 172 && b >= 16 && b <= 31 ? 20 : 5;
  const virtual = ["virtual", "vethernet", "vmware", "vbox", "hyper-v", "docker", "wsl", "tailscale", "zerotier", "tun", "tap"];
  if (virtual.some((h) => lower.includes(h))) s -= 15;
  const preferred = ["wi-fi", "wifi", "wlan", "ethernet", "eth", "en0", "en1"];
  if (preferred.some((h) => lower.includes(h))) s += 5;
  return s;
}

export function discoverLocalAddresses(): NetworkAddress[] {
  const nets = os.networkInterfaces();
  const out: NetworkAddress[] = [];
  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const e of entries) {
      const fam = String(e.family);
      if (fam !== "IPv4" && fam !== "4") continue;
      if (!isUsableIpv4(e.address, Boolean(e.internal))) continue;
      const [a, b] = e.address.split(".").map(Number);
      out.push({
        name,
        address: e.address,
        netmask: e.netmask || "unknown",
        family: "IPv4",
        internal: false,
        score: score(name, e.address),
        privateLan: a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168),
      });
    }
  }
  out.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
  return out;
}

export function pickPrimaryAddress(override?: string): {
  address: string | null;
  candidates: NetworkAddress[];
  usedOverride: boolean;
} {
  const candidates = discoverLocalAddresses();
  if (override) {
    const host = override.trim();
    if (candidates.some((c) => c.address === host) || isUsableIpv4(host, false)) {
      return { address: host, candidates, usedOverride: true };
    }
  }
  return { address: candidates[0]?.address ?? null, candidates, usedOverride: false };
}
