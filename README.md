

# WORMHOLE

**P2P FILE TRANSFER PROTOCOL v1.0**

WORMHOLE is a local-first terminal tool for sending files, text and URLs between devices on the same Wi-Fi/LAN network. It runs one small Node.js process: the terminal is the control plane, and a mobile-friendly browser page is the receiver.

No cloud storage. No accounts. No third-party transfer service. Files are streamed directly over the local network.

## Install

Requirements: Node.js 18+ (Windows 10/11 prioritized).

```bash
npm install
npm run build
npm link
```

After linking, run `wormhole` from any terminal.

For development:

```bash
npm run dev -- send ./file.pdf
```

## Commands

```bash
wormhole                              # interactive shell with banner
wormhole send <file-path>             # computer -> phone/device download
wormhole receive                      # phone/device -> computer upload
wormhole share --text "message"       # text share
wormhole share --url "https://..."    # URL share
wormhole status                       # network/config/active-server info
wormhole doctor                       # diagnose local network/server issues
wormhole history [--clear]            # transfer metadata only
wormhole config                       # show config
wormhole config --port 8080           # update config
wormhole stop                         # stop active server (cross-process)
wormhole help
wormhole --version
```

The interactive shell supports history, quote-aware input, contextual help, validation and `exit`.

### Example: send a file

```bash
wormhole send ./screenshot.png
```

WORMHOLE prints:

- A large FIGlet ANSI Shadow `WORMHOLE` wordmark (interactive shell and `status`).
- The pairing code.
- The LAN URL.
- A terminal QR code.

Open the URL or scan the QR code on a device on the same Wi-Fi, then tap **Download file**.

### Example: receive from a phone

```bash
wormhole receive
```

Open the displayed URL on the phone, choose one or more files and tap **Upload**. Files are streamed into the configured receive folder (default: `~/Wormhole/received` / `%USERPROFILE%\Wormhole\received`).

### Text and URL sharing

```bash
wormhole share --text "Meet at 8"
wormhole share --url "https://example.com"
```

The receiver page displays the text or a safe, user-clicked link (`target="_blank" rel="noopener noreferrer"`).

## Architecture

```text
src/
  cli/          Commander commands + interactive readline shell
  terminal/     FIGlet banner, color theme, structured logs, QR output
  network/      IP discovery, HTTP+WebSocket server, sessions, control file
  transfer/     streaming download/upload, WebSocket progress events
  security/     pairing codes, tokens, filename/path validation, rate limiting
  storage/      JSON config + metadata-only transfer history
  receiver/     static HTML/CSS/vanilla JS mobile receiver page
```

### Local IP discovery

`os.networkInterfaces()` is queried. Candidates must be IPv4, non-loopback and not link-local (`169.254.x.x`). They are scored:

1. RFC1918 private LAN ranges first (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`).
2. Common virtual adapters/TUN/VPN interfaces are de-prioritized.
3. Wi-Fi/Ethernet-style interface names are preferred.

The chosen address is advertised; the server itself binds `0.0.0.0` only while sharing is active. Override detection with:

```bash
wormhole config --host 192.168.1.5
wormhole config --reset-host
```

### Pairing and authorization flow

For each session WORMHOLE creates:

- `sessionId` (UUID).
- A 6-digit pairing code (`crypto.randomInt`, for manual entry).
- A 32-byte random transfer token (`crypto.randomBytes`, the real secret).
- An expiry time (default 5 minutes).

The QR encodes the LAN URL with `?s=<sessionId>&t=<token>`. Every API call requires the token in `X-Wormhole-Token` (or `Authorization: Bearer`). Tokens are compared in constant time. Pairing-code claims are rate-limited per IP (5/minute). Send/text/URL sessions are single-use.

Secrets are never written to history or logs. The history JSON stores only ID-like metadata, filename, direction, size, timestamp and status.

### Streaming and progress

- **Download:** `fs.createReadStream` → byte-counting `Transform` → HTTP response. `Content-Length`, `Content-Disposition` and `nosniff` are set.
- **Upload:** `busboy` streams multipart parts to `.part-*` temp files; bytes are counted per chunk; successful files are atomically renamed to sanitized names; oversized/interrupted files are deleted.
- **Progress:** WebSocket messages (`progress`, `transfer-start`, `transfer-complete`, `transfer-error`, `expired`) update both terminal and browser. Browser upload uses XHR upload progress; browser download uses `ReadableStream` progress.

## Security notes

WORMHOLE opens a temporary LAN server. Only use it on networks where you trust the devices around you. On public or guest Wi-Fi, other connected clients may discover the port. Sessions expire quickly, tokens are required and server lifetime is limited to active sharing.

Implemented protections:

- Cryptographically secure codes/tokens.
- Short-lived sessions and cleanup sweeps.
- Token checks on every transfer endpoint.
- Pairing-code rate limiting.
- Configurable max upload size.
- Sanitized filenames and path-traversal rejection.
- Temp-file-then-rename writes only inside the receive directory.
- No arbitrary filesystem paths or remote command execution.
- No secrets in logs/history.
- Single-use send/share sessions.
- Local-only stop endpoint.

Cross-process `wormhole stop` uses a local control file at `~/.wormhole/server.json` containing a random stop token. It is removed when the server stops.

### Windows Firewall

On Windows 10/11, the first LAN connection may trigger a firewall prompt. Allow **Node.js** on **Private networks**. If you already blocked it, open:

> Windows Security → Firewall & network protection → Allow an app through firewall → Node.js → Private

Then retry. If devices are on guest Wi-Fi / AP isolation / different subnets, they cannot reach the host; connect both devices to the same ordinary LAN network.

## Configuration

Stored at `~/.wormhole/config.json`:

```json
{
  "port": 8080,
  "receiveDir": "C:\\Users\\<you>\\Wormhole\\received",
  "maxUploadMb": 1024,
  "sessionTtlMinutes": 5
}
```

Examples:

```bash
wormhole config --port 9000
wormhole config --max-upload-mb 512
wormhole config --ttl 10
wormhole config --receive-dir "D:\Downloads\Wormhole"
```

## Diagnostics

### `wormhole doctor`

When a phone cannot open the WORMHOLE URL, a transfer cannot start, or you suspect a local network configuration issue, run:

```bash
wormhole doctor
```

The doctor command performs diagnostic checks to help identify common problems between the WORMHOLE process and the local network.

It checks:

1. **LAN IP detection** — displays the selected local IPv4 address and network information.
2. **Listening port** — checks whether the configured WORMHOLE port is available/listening as expected.
3. **Local HTTP health** — checks whether the health endpoint responds locally.
4. **LAN HTTP health** — checks the health endpoint using the selected LAN address.
5. **Windows Firewall visibility** — displays relevant visible firewall rules for the configured port.
6. **Interpretation guidance** — prints information to help understand the results and narrow down likely causes.

WORMHOLE also exposes a health endpoint:

```text
GET /api/health
```

A healthy server responds with:

```json
{
  "ok": true,
  "name": "WORMHOLE",
  "version": "..."
}
```

The exact version value depends on the installed build.

### When should you use it?

| Situation | What to do |
|---|---|
| Phone cannot open the QR URL | Run `wormhole doctor` |
| Browser reports `ERR_ADDRESS_UNREACHABLE` | Check LAN IP, port and network reachability |
| Server starts but transfers do not work | Check the health endpoint and server diagnostics |
| You recently changed Wi-Fi networks | Run diagnostics again to verify the selected LAN IP |
| You suspect Windows Firewall is blocking access | Inspect the firewall information printed by the doctor |

### Understanding network failures

A successful local health check does not necessarily mean another device can reach your computer.

For example, if:

- WORMHOLE is listening on the expected port.
- The laptop can access its own `/api/health` endpoint.
- The phone and laptop appear to be on the same Wi-Fi network.
- The phone still reports `ERR_ADDRESS_UNREACHABLE`.

Then the problem may be outside the WORMHOLE process.

Common causes include:

- Router AP/client isolation.
- Guest Wi-Fi isolation.
- Devices connected to different VLANs or subnets.
- Router LAN-to-WLAN forwarding restrictions.
- Incorrect network interface or advertised IP selection.

**Important:** `wormhole doctor` cannot prove that another device can reach your PC. Its checks diagnose the host and provide clues; they do not replace an actual phone-to-laptop connectivity test.

If packet monitoring on the laptop shows no inbound traffic while the phone attempts to connect, that is evidence that the connection attempt may not be reaching Windows. It is not, by itself, proof of a particular router setting.

## Testing and verification

```bash
npm run build
npm test
npm run test:e2e
```

- `npm test` runs unit + real HTTP integration tests: actual streaming download/upload, SHA-256 hash equality, auth rejection, size limits, sanitization/traversal, expiration and history.
- `npm run test:e2e` launches the built CLI (`wormhole send`), prints the real banner/QR, performs a real HTTP download and verifies SHA-256 equality.

Verified locally on Windows: LAN IP detection selected the active Wi-Fi adapter; the CLI produced a QR code; an HTTP client downloaded a 256 KB file with matching SHA-256; upload integration saved a 256 KB multipart file with matching SHA-256.

## MVP limits / non-goals

- One WORMHOLE server process per host at a time (the shared config port/control file reflects this). Multiple sessions can exist within that process.
- No cloud relay, accounts, subscriptions, analytics, authentication system or remote access.
- LAN/AP isolation and guest Wi-Fi are outside WORMHOLE's control.
- QR payloads contain a local bearer token; do not publicly share screenshots of the QR/URL while the session is active.

