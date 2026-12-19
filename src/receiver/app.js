(() => {
  const $ = (id) => document.getElementById(id);
  const statusDot = $("statusDot");
  const statusText = $("statusText");
  const sessionInfo = $("sessionInfo");
  const errorBox = $("errorBox");
  const claimBox = $("claimBox");
  const sendBox = $("sendBox");
  const receiveBox = $("receiveBox");
  const textBox = $("textBox");
  const urlBox = $("urlBox");
  const progressBox = $("progressBox");
  const resultBox = $("resultBox");

  const params = new URLSearchParams(location.search);
  let sessionId = params.get("s") || "";
  let token = params.get("t") || "";
  let session = null;

  function setStatus(text, kind) {
    statusText.textContent = text;
    statusDot.className = "dot " + (kind || "");
  }
  function show(el) { el.classList.remove("hidden"); }
  function hide(el) { el.classList.add("hidden"); }
  function showError(msg) { errorBox.textContent = msg; show(errorBox); }
  function clearError() { errorBox.textContent = ""; hide(errorBox); }
  function fmtBytes(bytes) {
    if (bytes == null || isNaN(bytes)) return "-";
    if (bytes < 1024) return bytes + " B";
    const units = ["KB", "MB", "GB", "TB"];
    let v = bytes / 1024, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v >= 10 ? v.toFixed(1) : v.toFixed(2)) + " " + units[i];
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { ...(opts.headers || {}), "X-Wormhole-Token": token },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("Request failed: " + res.status));
    return data;
  }

  function connectWs() {
    if (!sessionId || !token) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws?s=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(token)}`);
    ws.onopen = () => setStatus("Connected", "ok");
    ws.onmessage = (ev) => {
      try { handleEvent(JSON.parse(ev.data)); } catch { /* ignore */ }
    };
  }

  function handleEvent(msg) {
    if (msg.type === "progress") {
      show(progressBox);
      const pct = msg.percent || (msg.total ? (msg.bytes / msg.total) * 100 : 0);
      $("progressBar").style.width = Math.max(0, Math.min(100, pct)) + "%";
      $("progressPct").textContent = (pct || 0).toFixed(0) + "%";
      const total = msg.total ? ` / ${fmtBytes(msg.total)}` : "";
      $("progressDetail").textContent = `${fmtBytes(msg.bytes)}${total}`;
      $("progressLabel").textContent = msg.direction === "upload" ? "Uploading..." : "Downloading...";
    }
    if (msg.type === "transfer-complete") {
      show(resultBox);
      $("resultTitle").textContent = "Transfer complete";
      $("resultMessage").textContent = msg.direction === "upload"
        ? "Files were delivered to the computer."
        : "Transfer completed successfully.";
      setStatus("Done", "ok");
      $("progressBar").style.width = "100%";
      $("progressPct").textContent = "100%";
    }
    if (msg.type === "file-received") {
      show(resultBox);
      $("resultTitle").textContent = "File received";
      $("resultMessage").textContent = `${msg.name} (${fmtBytes(msg.size)}) saved on the computer.`;
    }
    if (msg.type === "transfer-error") {
      showError(msg.message || "Transfer failed.");
      setStatus("Error", "err");
    }
    if (msg.type === "expired") {
      showError("This session has expired.");
      setStatus("Expired", "err");
    }
  }

  async function loadSession() {
    if (!sessionId || !token) {
      setStatus("Waiting for pairing code", "");
      show(claimBox);
      sessionInfo.textContent = "No session in link. Enter the 6-digit code from the terminal.";
      return;
    }
    clearError();
    setStatus("Loading session...", "");
    try {
      session = await api(`/api/session/${encodeURIComponent(sessionId)}`);
      sessionInfo.textContent = `Session ${session.id.slice(0, 8)} · mode: ${session.mode}`;
      setStatus("Connected", "ok");
      connectWs();
      renderMode();
    } catch (err) {
      showError(err.message);
      setStatus("Could not load session", "err");
      show(claimBox);
    }
  }

  function renderMode() {
    hide(claimBox);
    hide(sendBox); hide(receiveBox); hide(textBox); hide(urlBox);
    if (!session) return;

    if (session.mode === "send") {
      show(sendBox);
      $("fileName").textContent = session.meta.name || "file";
      $("fileSize").textContent = fmtBytes(session.meta.sizeBytes);
    } else if (session.mode === "receive") {
      show(receiveBox);
    } else if (session.mode === "text") {
      show(textBox);
      loadSharePayload();
    } else if (session.mode === "url") {
      show(urlBox);
      loadSharePayload();
    }
  }

  async function loadSharePayload() {
    try {
      const data = await api(`/api/share/${encodeURIComponent(sessionId)}`);
      if (data.kind === "text") {
        $("textContent").value = data.text || "";
      } else if (data.kind === "url") {
        $("urlText").textContent = data.url || "";
        $("openUrlBtn").href = data.url || "#";
      }
      show(resultBox);
      $("resultTitle").textContent = "Shared content ready";
      $("resultMessage").textContent = data.kind === "url" ? "You can open or copy the link." : "You can copy the text below.";
    } catch (err) {
      showError(err.message);
    }
  }

  async function doDownload() {
    clearError();
    $("downloadBtn").disabled = true;
    show(progressBox);
    $("progressLabel").textContent = "Downloading...";
    try {
      const res = await fetch(`/api/download/${encodeURIComponent(sessionId)}`, {
        headers: { "X-Wormhole-Token": token },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || ("Download failed: " + res.status));
      }
      const total = Number(res.headers.get("Content-Length") || 0);
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        const pct = total ? (received / total) * 100 : 0;
        $("progressBar").style.width = pct + "%";
        $("progressPct").textContent = pct.toFixed(0) + "%";
        $("progressDetail").textContent = `${fmtBytes(received)}${total ? " / " + fmtBytes(total) : ""}`;
      }
      const blob = new Blob(chunks);
      const a = document.createElement("a");
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = (session && session.meta && session.meta.name) || "download";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      $("progressBar").style.width = "100%";
      $("progressPct").textContent = "100%";
      show(resultBox);
      $("resultTitle").textContent = "Download complete";
      $("resultMessage").textContent = "File saved to your device.";
      setStatus("Done", "ok");
    } catch (err) {
      showError(err.message);
      $("downloadBtn").disabled = false;
      setStatus("Error", "err");
    }
  }

  async function doUpload() {
    clearError();
    const input = $("fileInput");
    if (!input.files || input.files.length === 0) {
      showError("Choose at least one file first.");
      return;
    }
    $("uploadBtn").disabled = true;
    show(progressBox);
    $("progressLabel").textContent = "Uploading...";

    const form = new FormData();
    for (const file of input.files) form.append("files", file, file.name);

    try {
      const result = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/upload/${encodeURIComponent(sessionId)}`);
        xhr.setRequestHeader("X-Wormhole-Token", token);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const pct = (e.loaded / e.total) * 100;
            $("progressBar").style.width = pct + "%";
            $("progressPct").textContent = pct.toFixed(0) + "%";
            $("progressDetail").textContent = `${fmtBytes(e.loaded)} / ${fmtBytes(e.total)}`;
          }
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || "{}");
            if (xhr.status >= 200 && xhr.status < 300) resolve(data);
            else reject(new Error(data.error || "Upload failed"));
          } catch (e) { reject(e); }
        };
        xhr.onerror = () => reject(new Error("Network error during upload"));
        xhr.send(form);
      });
      $("progressBar").style.width = "100%";
      $("progressPct").textContent = "100%";
      show(resultBox);
      $("resultTitle").textContent = "Upload complete";
      const names = (result.saved || []).map((s) => s.name).join(", ");
      $("resultMessage").textContent = names ? `Saved on computer: ${names}` : "Files delivered to the computer.";
      setStatus("Done", "ok");
    } catch (err) {
      showError(err.message);
      $("uploadBtn").disabled = false;
      setStatus("Error", "err");
    }
  }

  async function doClaim() {
    clearError();
    const code = $("codeInput").value.trim();
    if (!/^\d{6}$/.test(code)) {
      showError("Enter a 6-digit code.");
      return;
    }
    try {
      const res = await fetch("/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not claim code");
      sessionId = data.sessionId;
      token = data.token;
      const url = new URL(location.href);
      url.searchParams.set("s", sessionId);
      url.searchParams.set("t", token);
      history.replaceState({}, "", url.toString());
      hide(claimBox);
      await loadSession();
    } catch (err) {
      showError(err.message);
    }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); setStatus("Copied", "ok"); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
      setStatus("Copied", "ok");
    }
  }

  $("downloadBtn").addEventListener("click", doDownload);
  $("uploadBtn").addEventListener("click", doUpload);
  $("claimBtn").addEventListener("click", doClaim);
  $("copyTextBtn").addEventListener("click", () => copyText($("textContent").value));
  $("copyUrlBtn").addEventListener("click", () => copyText($("urlText").textContent));

  loadSession();
})();
