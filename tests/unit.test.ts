import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generatePairingCode, generateToken, timingSafeEqual } from "../src/security/pairing.js";
import { sanitizeFilename, safeJoinReceiveDir, isPrivateLanIp } from "../src/security/validation.js";
import { appendHistory, clearHistory, loadHistory } from "../src/storage/history.js";
import { tokenize } from "../src/cli/interactive-shell.js";
import { authorizeSession } from "../src/security/tokens.js";
import { setActiveServer, getActiveServer, type ActiveServer, type WormholeSession } from "../src/network/sessions.js";

describe("pairing & tokens", () => {
  it("generates 6-digit codes and unpredictable tokens", () => {
    const codes = new Set(Array.from({ length: 500 }, () => generatePairingCode()));
    expect(codes.size).toBeGreaterThan(490);
    for (const c of codes) expect(c).toMatch(/^\d{6}$/);
    const tokens = new Set(Array.from({ length: 100 }, () => generateToken()));
    expect(tokens.size).toBe(100);
    expect([...tokens][0]).toHaveLength(64);
  });
  it("compares tokens safely", () => {
    const t = generateToken();
    expect(timingSafeEqual(t, t)).toBe(true);
    expect(timingSafeEqual(t, generateToken())).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});

describe("filename & path validation", () => {
  it("sanitizes filenames and blocks traversal", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Windows\\System32\\evil.exe")).toBe("evil.exe");
    expect(sanitizeFilename("..")).toBe("upload.bin");
    expect(sanitizeFilename("CON.txt")).toBe("_CON.txt");
  });
  it("keeps files inside receive dir", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wh-test-"));
    expect(safeJoinReceiveDir(dir, "hello.txt")).toBe(path.resolve(dir, "hello.txt"));
    expect(() => safeJoinReceiveDir(dir, "../escape.txt")).toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("classifies LAN IPs", () => {
    expect(isPrivateLanIp("192.168.1.5")).toBe(true);
    expect(isPrivateLanIp("10.0.0.2")).toBe(true);
    expect(isPrivateLanIp("172.16.0.1")).toBe(true);
    expect(isPrivateLanIp("8.8.8.8")).toBe(false);
    expect(isPrivateLanIp("169.254.1.1")).toBe(false);
  });
});

describe("session authorization", () => {
  function makeTestSession(expiresInMs = 60_000): WormholeSession {
    const now = Date.now();
    return {
      id: crypto.randomUUID(), mode: "send", code: generatePairingCode(),
      token: generateToken(), createdAt: now, expiresAt: now + expiresInMs,
      meta: { name: "test.bin", sizeBytes: 1, filePath: "test.bin" },
      used: false, completed: false, failed: false, bytesTransferred: 0,
      clientSockets: new Set(),
    };
  }
  function install(s: WormholeSession) {
    const active = {
      sessions: new Map([[s.id, s]]),
      httpServer: {} as ActiveServer["httpServer"],
      wss: {} as ActiveServer["wss"],
      port: 0, host: "test", url: "http://test", startedAt: Date.now(),
      stop: async () => {},
    } as ActiveServer;
    setActiveServer(active);
    return active;
  }
  it("authorizes only with the exact token", () => {
    const s = makeTestSession();
    install(s);
    expect(authorizeSession(s.id, s.token).ok).toBe(true);
    expect(authorizeSession(s.id, "wrong").status).toBe(403);
    expect(authorizeSession("missing", s.token).status).toBe(404);
    setActiveServer(null);
  });
  it("rejects expired sessions", () => {
    const s = makeTestSession(-1);
    install(s);
    expect(authorizeSession(s.id, s.token).status).toBe(410);
    setActiveServer(null);
  });
});

describe("history", () => {
  it("persists metadata without contents", () => {
    clearHistory();
    appendHistory({ id: "x", timestamp: new Date().toISOString(), direction: "send", name: "file.pdf", sizeBytes: 100, status: "completed" });
    const h = loadHistory();
    expect(h).toHaveLength(1);
    expect(h[0].name).toBe("file.pdf");
    expect(JSON.stringify(h)).not.toContain("file contents");
  });
});

describe("shell tokenizer", () => {
  it("handles quotes", () => {
    expect(tokenize('share --text "hello world"')).toEqual(["share", "--text", "hello world"]);
    expect(tokenize('send "my file.pdf"')).toEqual(["send", "my file.pdf"]);
  });
});
