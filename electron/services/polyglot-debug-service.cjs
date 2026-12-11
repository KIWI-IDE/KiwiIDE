const crypto = require("node:crypto");
const EventEmitter = require("node:events");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { prepareCommand, spawnCapture, terminateProcessTree } = require("./process-utils.cjs");
const { findExecutable } = require("./polyglot-language-service.cjs");
const { languageForFile } = require("./polyglot-project-service.cjs");

const JS_TS_LANGUAGES = new Set([
  "javascript",
  "typescript",
  "javascriptreact",
  "typescriptreact",
  "node",
]);

function sameFile(a, b) {
  const na = path.resolve(String(a || "")).replace(/\\/g, "/");
  const nb = path.resolve(String(b || "")).replace(/\\/g, "/");
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function encodeDapMessage(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

function extractDapMessages(bufferState) {
  const messages = [];
  while (true) {
    const headerEnd = bufferState.buffer.indexOf("\r\n\r\n");
    if (headerEnd < 0) break;
    const headerText = bufferState.buffer.slice(0, headerEnd).toString("ascii");
    const lengthMatch = headerText.match(/Content-Length:\s*(\d+)/i);
    if (!lengthMatch) {
      bufferState.buffer = bufferState.buffer.slice(headerEnd + 4);
      continue;
    }
    const contentLength = Number(lengthMatch[1]);
    const totalLength = headerEnd + 4 + contentLength;
    if (bufferState.buffer.length < totalLength) break;
    const bodyText = bufferState.buffer.slice(headerEnd + 4, totalLength).toString("utf8");
    bufferState.buffer = bufferState.buffer.slice(totalLength);
    try {
      messages.push(JSON.parse(bodyText));
    } catch {
      // Ignore malformed frames cleanly.
    }
  }
  return messages;
}

class DapConnection extends EventEmitter {
  constructor(readable, writable) {
    super();
    this.readable = readable;
    this.writable = writable;
    this.seq = 1;
    this.pending = new Map();
    this.bufferState = { buffer: Buffer.alloc(0) };
    this.closed = false;

    readable.on("data", (chunk) => {
      this.bufferState.buffer = Buffer.concat([this.bufferState.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      for (const msg of extractDapMessages(this.bufferState)) {
        if (msg.type === "response") {
          const waiter = this.pending.get(msg.request_seq);
          if (waiter) {
            this.pending.delete(msg.request_seq);
            clearTimeout(waiter.timer);
            if (msg.success) waiter.resolve(msg.body || {});
            else waiter.reject(new Error(msg.message || `DAP-Fehler bei ${msg.command || "Anfrage"}`));
          }
        } else if (msg.type === "event") {
          this.emit("event", msg.event, msg.body || {});
        } else if (msg.type === "request") {
          this.emit("request", msg);
        }
      }
    });

    const failPending = (reason) => {
      if (this.closed) return;
      this.closed = true;
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(reason));
      }
      this.pending.clear();
      this.emit("close");
    };
    readable.on("close", () => failPending("DAP-Verbindung geschlossen."));
    readable.on("error", (err) => failPending(err?.message || "DAP-Verbindungsfehler."));
    writable.on("error", () => undefined);
  }

  request(command, args = {}, timeoutMs = 15_000) {
    if (this.closed) return Promise.reject(new Error("DAP-Verbindung ist bereits geschlossen."));
    const seq = this.seq++;
    const payload = { seq, type: "request", command, ...(args ? { arguments: args } : {}) };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error(`DAP-Zeitüberschreitung bei ${command}.`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(seq, { resolve, reject, timer });
      try {
        this.writable.write(encodeDapMessage(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(seq);
        reject(err);
      }
    });
  }

  respond(req, success = true, body = {}) {
    if (this.closed) return;
    try {
      this.writable.write(encodeDapMessage({
        seq: this.seq++,
        type: "response",
        request_seq: req.seq,
        success,
        command: req.command,
        body,
      }));
    } catch {
      // Ignore write after close.
    }
  }

  dispose() {
    this.closed = true;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("DAP-Sitzung beendet."));
    }
    this.pending.clear();
  }
}

function encodeWebSocketTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = 0x80 | payload.length;
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i += 1) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

function encodeWebSocketPong(payload = Buffer.alloc(0)) {
  const mask = crypto.randomBytes(4);
  const len = Math.min(payload.length, 125);
  const header = Buffer.from([0x8a, 0x80 | len]);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

class CdpWebSocketClient extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.rxBuffer = Buffer.alloc(0);
    this.fragmentChunks = [];
    this.fragmentOpcode = 0;
    this.closed = false;
  }

  connect(wsUrl, timeoutMs = 10_000) {
    const parsed = new URL(wsUrl);
    const port = Number(parsed.port || 80);
    const host = parsed.hostname || "127.0.0.1";
    const resourcePath = `${parsed.pathname || "/"}${parsed.search || ""}`;
    return new Promise((resolve, reject) => {
      let upgraded = false;
      let timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("Zeitüberschreitung beim Verbinden mit Node Inspector."));
      }, timeoutMs);
      timer.unref?.();

      const socket = net.connect(port, host, () => {
        const wsKey = crypto.randomBytes(16).toString("base64");
        const handshake = [
          `GET ${resourcePath} HTTP/1.1`,
          `Host: ${host}:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${wsKey}`,
          "Sec-WebSocket-Version: 13",
          "\r\n",
        ].join("\r\n");
        socket.write(handshake);
      });
      this.socket = socket;

      socket.on("data", (chunk) => {
        this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
        if (!upgraded) {
          const headerEnd = this.rxBuffer.indexOf("\r\n\r\n");
          if (headerEnd < 0) return;
          const header = this.rxBuffer.slice(0, headerEnd).toString("ascii");
          this.rxBuffer = this.rxBuffer.slice(headerEnd + 4);
          if (!/^HTTP\/1\.[01]\s+101\b/i.test(header)) {
            clearTimeout(timer);
            reject(new Error("WebSocket-Handshake mit Node Inspector fehlgeschlagen."));
            return;
          }
          upgraded = true;
          clearTimeout(timer);
          resolve();
        }
        this._drainFrames();
      });

      socket.on("error", (err) => {
        clearTimeout(timer);
        if (!upgraded) reject(err);
        this._cleanup(err?.message || "Inspector-Verbindungsfehler.");
      });

      socket.on("close", () => {
        clearTimeout(timer);
        this._cleanup("Inspector-Verbindung geschlossen.");
      });
    });
  }

  _drainFrames() {
    while (this.rxBuffer.length >= 2) {
      const first = this.rxBuffer[0];
      const second = this.rxBuffer[1];
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let payloadLength = second & 0x7f;
      let offset = 2;
      if (payloadLength === 126) {
        if (this.rxBuffer.length < 4) break;
        payloadLength = this.rxBuffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLength === 127) {
        if (this.rxBuffer.length < 10) break;
        payloadLength = Number(this.rxBuffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLength = masked ? 4 : 0;
      if (this.rxBuffer.length < offset + maskLength + payloadLength) break;
      let payload = this.rxBuffer.slice(offset + maskLength, offset + maskLength + payloadLength);
      if (masked) {
        const maskKey = this.rxBuffer.slice(offset, offset + 4);
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i += 1) unmasked[i] = payload[i] ^ maskKey[i & 3];
        payload = unmasked;
      }
      this.rxBuffer = this.rxBuffer.slice(offset + maskLength + payloadLength);

      if (opcode === 0x8) {
        this._cleanup("Inspector beendet.");
        return;
      }
      if (opcode === 0x9) {
        try { this.socket?.write(encodeWebSocketPong(payload)); } catch {}
        continue;
      }
      if (opcode === 0x0) {
        this.fragmentChunks.push(payload);
        if (!fin) continue;
        payload = Buffer.concat(this.fragmentChunks);
        this.fragmentChunks = [];
      } else if (!fin) {
        this.fragmentOpcode = opcode;
        this.fragmentChunks = [payload];
        continue;
      }
      if (opcode === 0x1 || (opcode === 0x0 && this.fragmentOpcode === 0x1)) {
        this.fragmentOpcode = 0;
        let message;
        try {
          message = JSON.parse(payload.toString("utf8"));
        } catch {
          continue;
        }
        if (message.id !== undefined) {
          const waiter = this.pending.get(message.id);
          if (waiter) {
            this.pending.delete(message.id);
            clearTimeout(waiter.timer);
            if (message.error) waiter.reject(new Error(message.error.message || "CDP-Fehler"));
            else waiter.resolve(message.result || {});
          }
        } else if (message.method) {
          this.emit("event", message.method, message.params || {});
        }
      }
    }
  }

  _cleanup(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.pending.clear();
    this.emit("close");
  }

  send(method, params = {}, timeoutMs = 10_000) {
    if (this.closed || !this.socket || this.socket.destroyed) {
      return Promise.reject(new Error("Inspector-Verbindung ist nicht aktiv."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP-Zeitüberschreitung bei ${method}.`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket.write(encodeWebSocketTextFrame(JSON.stringify({ id, method, params })));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  dispose() {
    this.closed = true;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Debug-Sitzung beendet."));
    }
    this.pending.clear();
    try { this.socket?.destroy(); } catch {}
    this.socket = null;
  }
}

function formatCdpValue(remote) {
  if (!remote) return { value: "undefined", type: "undefined", hasChildren: false };
  if (remote.type === "undefined") return { value: "undefined", type: "undefined", hasChildren: false };
  if ("value" in remote && remote.type !== "object" && remote.type !== "function") {
    return {
      value: remote.type === "string" ? JSON.stringify(remote.value) : String(remote.value),
      type: remote.subtype || remote.type,
      hasChildren: false,
    };
  }
  const value = remote.description
    || (remote.subtype === "null" ? "null" : undefined)
    || remote.className
    || String(remote.type || "object");
  return {
    value,
    type: remote.subtype || remote.className || remote.type || "object",
    hasChildren: Boolean(remote.objectId),
    objectId: remote.objectId || "",
  };
}

class PolyglotDebugService {
  constructor(pathGuard, environments, send, options = {}) {
    this.guard = pathGuard;
    this.environments = environments;
    this.send = send;
    this.env = options.env || process.env;
    this.spawnImpl = options.spawnImpl || spawn;
    this.spawnCaptureImpl = options.spawnCaptureImpl || spawnCapture;
    this.findExecutable = options.findExecutable || findExecutable;
    this.terminateImpl = options.terminateImpl || terminateProcessTree;
    this.session = null;
  }

  isActive() {
    return Boolean(this.session);
  }

  async resolveTool(command, root) {
    const context = this.environments?.resolve(root);
    const mergedEnv = { ...this.env, ...(context?.env || {}) };
    const binary = await this.findExecutable(command, {
      env: mergedEnv,
      searchPaths: context?.binDirs || [],
    });
    return { binary, env: mergedEnv };
  }

  _lineBreakpoints(breakpoints = []) {
    return (Array.isArray(breakpoints) ? breakpoints : [])
      .filter((bp) => bp && bp.type !== "exception" && bp.enabled !== false && bp.path && Number.isInteger(bp.line) && bp.line > 0);
  }

  async start(payload = {}) {
    await this.stop();
    const root = this.guard.assertWorkspace(payload.root);
    const targetFile = payload.file ? this.guard.assertAllowed(path.resolve(root, String(payload.file)), root) : "";
    const langFromType = String(payload.configuration?.type || "").toLowerCase();
    const language = (targetFile ? languageForFile(targetFile) : "") || (langFromType !== "java" ? langFromType : "") || "node";

    this.send("debug:output", {
      stream: "stdout",
      text: `Debug-Start (${language}): ${targetFile ? path.basename(targetFile) : path.basename(root)}\n`,
    });

    if (JS_TS_LANGUAGES.has(language)) {
      return this._startCdp(root, targetFile, payload.configuration, payload.breakpoints);
    }
    if (language === "python") {
      return this._startDapPython(root, targetFile, payload.configuration, payload.breakpoints);
    }
    if (language === "go") {
      return this._startDapGo(root, targetFile, payload.configuration, payload.breakpoints);
    }
    if (["rust", "c", "cpp", "zig"].includes(language)) {
      return this._startDapNative(root, targetFile, language, payload.configuration, payload.breakpoints);
    }
    throw new Error(`Integriertes Debugging für „${language}“ wird noch nicht unterstützt (verfügbar: Java, JavaScript/TypeScript, Python, Go, Rust, C/C++, Zig).`);
  }

  async _startCdp(root, targetFile, configuration = {}, initialBreakpoints = []) {
    if (!targetFile) throw new Error("Keine JavaScript/TypeScript-Datei zum Debuggen ausgewählt.");
    const { binary: nodeBin, env } = await this.resolveTool("node", root);
    const command = nodeBin || process.execPath;
    const mergedEnv = { ...env, ...(configuration?.env || {}) };
    const args = ["--inspect-brk=127.0.0.1:0", targetFile];
    const prepared = prepareCommand(command, args);
    const child = this.spawnImpl(prepared.command, prepared.args, {
      cwd: root,
      env: mergedEnv,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: prepared.verbatim,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const client = new CdpWebSocketClient();
    const session = {
      kind: "cdp",
      root,
      language: languageForFile(targetFile) || "javascript",
      child,
      client,
      scripts: new Map(),
      cdpBreakpoints: new Map(),
      tempBreakpointId: "",
      callFrames: [],
      selectedFrameIndex: 0,
      refCounter: 1,
      refToObjectId: new Map(),
      hasInitialPaused: false,
      paused: false,
      currentPath: targetFile,
      currentLine: 1,
      lastBreakpoints: this._lineBreakpoints(initialBreakpoints),
    };
    this.session = session;
    this.send("debug:state", { status: "starting", engine: "cdp" });

    let resolveWsUrl;
    let rejectWsUrl;
    const wsUrlPromise = new Promise((resolve, reject) => {
      resolveWsUrl = resolve;
      rejectWsUrl = reject;
    });

    let stderrAcc = "";
    child.stdout?.on("data", (chunk) => {
      this.send("debug:output", { stream: "stdout", text: chunk.toString() });
    });
    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      if (!stderrAcc.includes("Debugger listening on")) {
        stderrAcc += text;
        const match = stderrAcc.match(/Debugger listening on (ws:\/\/[^\s\r\n]+)/);
        if (match) resolveWsUrl(match[1]);
      }
      if (text.includes("Waiting for the debugger to disconnect")) {
        // Node pauses before process exit until the inspector socket closes.
        if (this.session === session) client.dispose();
        return;
      }
      if (!/^Debugger listening on ws:\/\//m.test(text) && !/^For help, see:/m.test(text)) {
        this.send("debug:output", { stream: "stderr", text });
      }
    });
    child.once("error", (err) => rejectWsUrl(err));
    child.once("close", (code) => {
      rejectWsUrl(new Error(`Node-Prozess beendet (${code ?? 0}).`));
      if (this.session === session) {
        this.session = null;
        client.dispose();
        this.send("debug:state", { status: "stopped", engine: "cdp", code: code ?? 0 });
      }
    });

    const wsUrl = await wsUrlPromise;
    await client.connect(wsUrl);
    const port = Number(new URL(wsUrl).port || 0);

    client.on("event", async (method, params) => {
      if (this.session !== session) return;
      if (method === "Debugger.scriptParsed") {
        let resolvedPath = "";
        if (typeof params.url === "string") {
          if (params.url.startsWith("file://")) {
            try { resolvedPath = fileURLToPath(params.url); } catch {}
          } else if (path.isAbsolute(params.url)) {
            resolvedPath = params.url;
          }
        }
        session.scripts.set(params.scriptId, { url: params.url || "", path: resolvedPath });
      } else if (method === "Runtime.consoleAPICalled") {
        const line = (params.args || []).map((arg) => formatCdpValue(arg).value).join(" ");
        this.send("debug:output", {
          stream: params.type === "error" ? "stderr" : "stdout",
          text: `${line}\n`,
        });
      } else if (method === "Debugger.resumed") {
        session.paused = false;
        this.send("debug:state", { status: "running", engine: "cdp" });
      } else if (method === "Debugger.paused") {
        if (session.tempBreakpointId) {
          await client.send("Debugger.removeBreakpoint", { breakpointId: session.tempBreakpointId }).catch(() => undefined);
          session.tempBreakpointId = "";
        }
        const firstEntry = !session.hasInitialPaused;
        session.hasInitialPaused = true;
        const callFrames = Array.isArray(params.callFrames) ? params.callFrames : [];
        const top = callFrames[0];
        const topScript = top ? session.scripts.get(top.location?.scriptId) : null;
        const topLine = (top?.location?.lineNumber ?? 0) + 1;
        const hasLineOneBp = session.lastBreakpoints.some((bp) => sameFile(bp.path, targetFile) && bp.line === 1);
        if (firstEntry && session.lastBreakpoints.length > 0 && !hasLineOneBp && params.reason === "Break on start") {
          await client.send("Debugger.resume").catch(() => undefined);
          return;
        }
        session.paused = true;
        session.callFrames = callFrames;
        session.selectedFrameIndex = 0;
        session.refToObjectId.clear();
        session.refCounter = 1;

        const frames = callFrames.map((frame, index) => {
          const scriptInfo = session.scripts.get(frame.location?.scriptId);
          const filePath = scriptInfo?.path || "";
          const sourceName = filePath ? path.basename(filePath) : (scriptInfo?.url || "<eval>");
          return {
            id: index,
            threadId: 1,
            className: sourceName,
            methodName: frame.functionName || "(anonymous)",
            sourceName,
            ...(filePath ? { path: filePath } : {}),
            line: (frame.location?.lineNumber ?? 0) + 1,
          };
        });
        session.currentPath = topScript?.path || targetFile;
        session.currentLine = topLine;

        this.send("debug:threads", {
          threads: [{ id: 1, name: "Node.js main", status: 2, suspended: true, selected: true }],
        });
        this.send("debug:stack", { threadId: 1, frames });
        this.send("debug:state", {
          status: "paused",
          engine: "cdp",
          threadId: 1,
          className: frames[0]?.className || path.basename(targetFile),
          path: session.currentPath,
          line: topLine,
          reason: params.reason || "paused",
        });
        await this._emitCdpFrameVariables(session, 0);
      }
    });

    await client.send("Runtime.enable");
    await client.send("Debugger.enable");
    await this._syncCdpBreakpoints(session, session.lastBreakpoints);
    this.send("debug:state", { status: "running", engine: "cdp" });
    await client.send("Runtime.runIfWaitingForDebugger");
    return { started: true, engine: "cdp", port, mainClass: path.basename(targetFile) };
  }

  async _emitCdpFrameVariables(session, frameIndex) {
    const frame = session.callFrames[frameIndex];
    if (!frame || !session.client) {
      this.send("debug:variables", { scope: "locals", variables: [] });
      return;
    }
    const scopes = Array.isArray(frame.scopeChain) ? frame.scopeChain.filter((s) => s.type !== "global").slice(0, 3) : [];
    const variables = [];
    for (const scope of scopes) {
      if (!scope.object?.objectId) continue;
      const props = await session.client.send("Runtime.getProperties", {
        objectId: scope.object.objectId,
        ownProperties: true,
        generatePreview: true,
      }).catch(() => ({ result: [] }));
      for (const prop of props.result || []) {
        if (!prop?.name || prop.name === "__proto__") continue;
        const formatted = formatCdpValue(prop.value);
        let referenceId = 0;
        if (formatted.hasChildren && formatted.objectId) {
          referenceId = session.refCounter++;
          session.refToObjectId.set(referenceId, formatted.objectId);
        }
        variables.push({
          name: prop.name,
          value: formatted.value,
          type: formatted.type,
          ...(referenceId ? { referenceId, hasChildren: true } : { hasChildren: false }),
        });
      }
    }
    this.send("debug:variables", { scope: "locals", variables: variables.slice(0, 120) });
  }

  async _syncCdpBreakpoints(session, breakpoints) {
    if (!session.client) return;
    session.lastBreakpoints = this._lineBreakpoints(breakpoints);
    for (const bpId of session.cdpBreakpoints.values()) {
      await session.client.send("Debugger.removeBreakpoint", { breakpointId: bpId }).catch(() => undefined);
    }
    session.cdpBreakpoints.clear();
    for (const bp of session.lastBreakpoints) {
      const url = pathToFileURL(path.resolve(bp.path)).toString();
      const res = await session.client.send("Debugger.setBreakpointByUrl", {
        url,
        lineNumber: Math.max(0, bp.line - 1),
        ...(bp.condition ? { condition: bp.condition } : {}),
      }).catch(() => null);
      if (res?.breakpointId) session.cdpBreakpoints.set(`${bp.path}:${bp.line}`, res.breakpointId);
    }
  }

  async _startDapPython(root, targetFile, configuration = {}, initialBreakpoints = []) {
    if (!targetFile) throw new Error("Keine Python-Datei zum Debuggen ausgewählt.");
    const context = this.environments?.resolve(root);
    const python = this.environments?.command(context, ["python", "python3", "py"]) || "python";
    const env = { ...this.env, ...(context?.env || {}), ...(configuration?.env || {}) };
    const probe = await this.spawnCaptureImpl(python, ["-c", "import debugpy; print(debugpy.__file__)"], {
      cwd: root, env, timeoutMs: 8_000,
    }).catch(() => ({ code: 1 }));
    if (probe.code !== 0) {
      throw new Error(`debugpy nicht gefunden. Installiere mit: ${python} -m pip install debugpy`);
    }
    return this._launchStdioDap({
      root,
      language: "python",
      command: python,
      args: ["-m", "debugpy.adapter"],
      env,
      targetFile,
      initialBreakpoints,
      launchArguments: {
        request: "launch",
        type: "python",
        program: targetFile,
        cwd: root,
        console: "internalConsole",
        justMyCode: true,
        stopOnEntry: this._lineBreakpoints(initialBreakpoints).length === 0,
      },
    });
  }

  async _startDapGo(root, targetFile, configuration = {}, initialBreakpoints = []) {
    const { binary: dlv, env } = await this.resolveTool("dlv", root);
    if (!dlv) {
      throw new Error("Delve (dlv) nicht gefunden. Installiere mit: go install github.com/go-delve/delve/cmd/dlv@latest");
    }
    const mergedEnv = { ...env, ...(configuration?.env || {}) };
    const program = targetFile ? path.dirname(targetFile) : root;
    const prepared = prepareCommand(dlv, ["dap", "--listen=127.0.0.1:0"]);
    const child = this.spawnImpl(prepared.command, prepared.args, {
      cwd: root,
      env: mergedEnv,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: prepared.verbatim,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let resolveEndpoint;
    let rejectEndpoint;
    const endpointPromise = new Promise((resolve, reject) => {
      resolveEndpoint = resolve;
      rejectEndpoint = reject;
    });
    let outAcc = "";
    const checkListen = (chunk) => {
      const text = chunk.toString();
      outAcc += text;
      const m = outAcc.match(/DAP server listening at:\s*([\d.]+):(\d+)/i);
      if (m) resolveEndpoint({ host: m[1], port: Number(m[2]) });
    };
    child.stdout?.on("data", checkListen);
    child.stderr?.on("data", checkListen);
    child.once("error", (err) => rejectEndpoint(err));
    child.once("close", (code) => rejectEndpoint(new Error(`dlv beendet (${code ?? 0}).`)));

    const { host, port } = await endpointPromise;
    const socket = await new Promise((resolve, reject) => {
      const s = net.connect(port, host, () => resolve(s));
      s.once("error", reject);
    });
    return this._runDapSession({
      root,
      language: "go",
      child,
      connection: new DapConnection(socket, socket),
      socket,
      port,
      targetFile: targetFile || root,
      initialBreakpoints,
      launchArguments: {
        request: "launch",
        type: "go",
        mode: "debug",
        program,
        cwd: root,
      },
    });
  }

  async _startDapNative(root, targetFile, language, configuration = {}, initialBreakpoints = []) {
    const adapter = (await this.resolveTool("lldb-dap", root)).binary
      ? await this.resolveTool("lldb-dap", root)
      : await this.resolveTool("lldb-vscode", root);
    if (!adapter.binary) {
      throw new Error(`Kein DAP-Adapter (lldb-dap) für ${language} im PATH gefunden.`);
    }
    const program = await this._prepareNativeBinary(root, targetFile, language, adapter.env);
    return this._launchStdioDap({
      root,
      language,
      command: adapter.binary,
      args: [],
      env: { ...adapter.env, ...(configuration?.env || {}) },
      targetFile: targetFile || program,
      initialBreakpoints,
      launchArguments: {
        request: "launch",
        type: "lldb",
        program,
        cwd: root,
        stopOnEntry: this._lineBreakpoints(initialBreakpoints).length === 0,
      },
    });
  }

  async _prepareNativeBinary(root, targetFile, language, env) {
    if (language === "rust" && fs.existsSync(path.join(root, "Cargo.toml"))) {
      const cargo = await this.resolveTool("cargo", root);
      if (!cargo.binary) throw new Error("Cargo nicht im PATH gefunden.");
      const res = await this.spawnCaptureImpl(cargo.binary, ["build", "--message-format=json", "--quiet"], {
        cwd: root, env, timeoutMs: 60_000,
      });
      if (res.code !== 0) throw new Error(res.stderr || res.output || "Cargo Build fehlgeschlagen.");
      let executable = "";
      for (const line of String(res.stdout || "").split(/\r?\n/)) {
        if (!line.trim().startsWith("{")) continue;
        try {
          const entry = JSON.parse(line);
          if (entry.reason === "compiler-artifact" && entry.executable && entry.target?.kind?.includes("bin")) {
            executable = entry.executable;
          }
        } catch {}
      }
      if (!executable) throw new Error("Keine ausführbare Cargo-Binary gefunden.");
      return executable;
    }
    if (!targetFile) throw new Error("Keine Quelldatei zum Kompilieren und Debuggen angegeben.");
    const debugDir = path.join(root, ".kiwi", "debug");
    await fsp.mkdir(debugDir, { recursive: true });
    const outBinary = path.join(debugDir, `${path.basename(targetFile, path.extname(targetFile))}${process.platform === "win32" ? ".exe" : ""}`);
    const compilerNames = language === "c" ? ["gcc", "clang"] : language === "cpp" ? ["g++", "clang++"] : language === "rust" ? ["rustc"] : ["zig"];
    let compiler = "";
    for (const candidate of compilerNames) {
      const resolved = await this.resolveTool(candidate, root);
      if (resolved.binary) { compiler = resolved.binary; break; }
    }
    if (!compiler) throw new Error(`Kein Compiler (${compilerNames.join("/")}) zum Erstellen der Debug-Binary gefunden.`);
    const args = language === "zig"
      ? ["build-exe", targetFile, `-femit-bin=${outBinary}`]
      : ["-g", targetFile, "-o", outBinary];
    const buildRes = await this.spawnCaptureImpl(compiler, args, { cwd: path.dirname(targetFile), env, timeoutMs: 30_000 });
    if (buildRes.code !== 0) throw new Error(buildRes.stderr || buildRes.output || "Debug-Build fehlgeschlagen.");
    return outBinary;
  }

  async _launchStdioDap({ root, language, command, args, env, targetFile, initialBreakpoints, launchArguments }) {
    const prepared = prepareCommand(command, args);
    const child = this.spawnImpl(prepared.command, prepared.args, {
      cwd: root,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: prepared.verbatim,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const connection = new DapConnection(child.stdout, child.stdin);
    return this._runDapSession({
      root,
      language,
      child,
      connection,
      port: 0,
      targetFile,
      initialBreakpoints,
      launchArguments,
    });
  }

  async _runDapSession({ root, language, child, connection, socket = null, port = 0, targetFile, initialBreakpoints, launchArguments }) {
    const session = {
      kind: "dap",
      root,
      language,
      child,
      connection,
      socket,
      activeThreadId: 1,
      stackFrames: [],
      lastBreakpoints: this._lineBreakpoints(initialBreakpoints),
      currentPath: targetFile,
      currentLine: 1,
    };
    this.session = session;
    this.send("debug:state", { status: "starting", engine: "dap" });

    let resolveInitialized;
    const initializedPromise = new Promise((resolve) => { resolveInitialized = resolve; });

    child.stderr?.on("data", (chunk) => {
      this.send("debug:output", { stream: "stderr", text: chunk.toString() });
    });
    child.once("close", (code) => {
      if (this.session === session) {
        this.session = null;
        connection.dispose();
        try { socket?.destroy(); } catch {}
        this.send("debug:state", { status: "stopped", engine: "dap", code: code ?? 0 });
      }
    });

    connection.on("request", (req) => {
      if (req.command === "runInTerminal") connection.respond(req, false, {});
      else connection.respond(req, true, {});
    });

    connection.on("event", async (eventName, body) => {
      if (this.session !== session) return;
      if (eventName === "initialized") {
        resolveInitialized();
      } else if (eventName === "output") {
        if (body.output) {
          this.send("debug:output", {
            stream: body.category === "stderr" ? "stderr" : "stdout",
            text: body.output,
          });
        }
      } else if (eventName === "continued") {
        this.send("debug:state", { status: "running", engine: "dap" });
      } else if (eventName === "terminated" || eventName === "exited") {
        await this.stop();
      } else if (eventName === "stopped") {
        const threadId = Number(body.threadId) || session.activeThreadId || 1;
        session.activeThreadId = threadId;
        const threadsRes = await connection.request("threads").catch(() => ({ threads: [] }));
        const threads = (threadsRes.threads || []).map((thread) => ({
          id: thread.id,
          name: thread.name || `Thread ${thread.id}`,
          status: thread.id === threadId ? 2 : 1,
          suspended: thread.id === threadId,
          selected: thread.id === threadId,
        }));
        if (threads.length) this.send("debug:threads", { threads });

        const stackRes = await connection.request("stackTrace", { threadId, startFrame: 0, levels: 40 }).catch(() => ({ stackFrames: [] }));
        session.stackFrames = stackRes.stackFrames || [];
        const frames = session.stackFrames.map((frame) => {
          const framePath = frame.source?.path || "";
          const sourceName = frame.source?.name || (framePath ? path.basename(framePath) : "<unknown>");
          return {
            id: frame.id,
            threadId,
            className: sourceName,
            methodName: frame.name || "(frame)",
            sourceName,
            ...(framePath ? { path: framePath } : {}),
            line: Number(frame.line) || 1,
          };
        });
        this.send("debug:stack", { threadId, frames });
        const top = frames[0];
        session.currentPath = top?.path || session.currentPath;
        session.currentLine = top?.line || 1;
        this.send("debug:state", {
          status: "paused",
          engine: "dap",
          threadId,
          className: top?.className || path.basename(session.currentPath),
          path: session.currentPath,
          line: session.currentLine,
          reason: body.reason || "stopped",
        });
        if (session.stackFrames[0]) {
          await this._emitDapFrameVariables(session, session.stackFrames[0].id);
        }
      }
    });

    await connection.request("initialize", {
      adapterID: language,
      clientID: "kiwi-ide",
      clientName: "Kiwi IDE",
      linesStartAt1: true,
      columnsStartAt1: true,
      pathFormat: "path",
      supportsVariableType: true,
      supportsRunInTerminalRequest: false,
    });
    this.send("debug:state", { status: "running", engine: "dap" });
    const launchPromise = connection.request("launch", launchArguments, 25_000);
    await Promise.race([initializedPromise, new Promise((resolve) => setTimeout(resolve, 4_000))]);
    await this._syncDapBreakpoints(session, session.lastBreakpoints);
    await connection.request("configurationDone").catch(() => undefined);
    await launchPromise;
    return { started: true, engine: "dap", port, mainClass: path.basename(targetFile) };
  }

  async _emitDapFrameVariables(session, frameId) {
    const scopesRes = await session.connection.request("scopes", { frameId }).catch(() => ({ scopes: [] }));
    const variables = [];
    for (const scope of (scopesRes.scopes || []).slice(0, 2)) {
      if (!scope.variablesReference) continue;
      const varsRes = await session.connection.request("variables", { variablesReference: scope.variablesReference }).catch(() => ({ variables: [] }));
      for (const variable of varsRes.variables || []) {
        variables.push({
          name: variable.name,
          value: String(variable.value ?? ""),
          type: variable.type || "",
          ...(variable.variablesReference > 0
            ? { referenceId: variable.variablesReference, hasChildren: true }
            : { hasChildren: false }),
        });
      }
    }
    this.send("debug:variables", { scope: "locals", variables: variables.slice(0, 120) });
  }

  async _syncDapBreakpoints(session, breakpoints) {
    session.lastBreakpoints = this._lineBreakpoints(breakpoints);
    const byFile = new Map();
    for (const bp of session.lastBreakpoints) {
      const resolved = path.resolve(bp.path);
      if (!byFile.has(resolved)) byFile.set(resolved, []);
      byFile.get(resolved).push({
        line: bp.line,
        ...(bp.condition ? { condition: bp.condition } : {}),
        ...(bp.hitCondition ? { hitCondition: bp.hitCondition } : {}),
      });
    }
    for (const [filePath, bps] of byFile.entries()) {
      await session.connection.request("setBreakpoints", {
        source: { path: filePath, name: path.basename(filePath) },
        breakpoints: bps,
      }).catch(() => undefined);
    }
  }

  async updateBreakpoints(root, breakpoints) {
    const session = this.session;
    if (!session || !sameFile(session.root, root)) return;
    if (session.kind === "cdp") await this._syncCdpBreakpoints(session, breakpoints);
    else if (session.kind === "dap") await this._syncDapBreakpoints(session, breakpoints);
  }

  async command(cmd, argument) {
    const session = this.session;
    if (!session) throw new Error("Keine aktive Debug-Sitzung.");
    if (session.kind === "cdp") {
      const client = session.client;
      if (cmd === "continue") return client.send("Debugger.resume");
      if (cmd === "pause") return client.send("Debugger.pause");
      if (cmd === "stepOver") return client.send("Debugger.stepOver");
      if (cmd === "stepInto") return client.send("Debugger.stepInto");
      if (cmd === "stepOut") return client.send("Debugger.stepOut");
      if (cmd === "restartFrame") {
        const frame = session.callFrames[session.selectedFrameIndex || 0];
        if (frame?.callFrameId) return client.send("Debugger.restartFrame", { callFrameId: frame.callFrameId }).catch(() => undefined);
        return false;
      }
      if (cmd === "selectFrame") {
        const idx = Math.max(0, Number(argument) || 0);
        session.selectedFrameIndex = idx;
        await this._emitCdpFrameVariables(session, idx);
        return true;
      }
      if (cmd === "variables") {
        const refId = Number(argument) || 0;
        const objectId = session.refToObjectId.get(refId);
        if (!objectId) return false;
        const props = await client.send("Runtime.getProperties", {
          objectId,
          ownProperties: true,
          generatePreview: true,
        }).catch(() => ({ result: [] }));
        const children = (props.result || [])
          .filter((prop) => prop?.name && prop.name !== "__proto__")
          .slice(0, 100)
          .map((prop) => {
            const formatted = formatCdpValue(prop.value);
            let childRef = 0;
            if (formatted.hasChildren && formatted.objectId) {
              childRef = session.refCounter++;
              session.refToObjectId.set(childRef, formatted.objectId);
            }
            return {
              name: prop.name,
              value: formatted.value,
              type: formatted.type,
              ...(childRef ? { referenceId: childRef, hasChildren: true } : { hasChildren: false }),
            };
          });
        this.send("debug:variables", { scope: String(refId), variables: children });
        return true;
      }
      if (cmd === "evaluate") {
        const expression = String(argument || "").trim();
        if (!expression) return null;
        const frame = session.callFrames[session.selectedFrameIndex || 0];
        const res = frame?.callFrameId
          ? await client.send("Debugger.evaluateOnCallFrame", {
            callFrameId: frame.callFrameId,
            expression,
            generatePreview: true,
          }).catch((err) => ({ exceptionDetails: { text: err.message } }))
          : await client.send("Runtime.evaluate", {
            expression,
            generatePreview: true,
          }).catch((err) => ({ exceptionDetails: { text: err.message } }));
        if (res.exceptionDetails) {
          this.send("debug:watch", {
            name: expression,
            expression,
            value: res.exceptionDetails.text || "Fehler bei Auswertung",
            type: "error",
          });
          return null;
        }
        const formatted = formatCdpValue(res.result);
        this.send("debug:watch", {
          name: expression,
          expression,
          value: formatted.value,
          type: formatted.type,
        });
        return formatted;
      }
      if (cmd === "runToCursor") {
        const parsed = typeof argument === "string" ? JSON.parse(argument) : argument;
        if (parsed?.file && Number(parsed?.line) > 0) {
          const url = pathToFileURL(path.resolve(parsed.file)).toString();
          const bp = await client.send("Debugger.setBreakpointByUrl", {
            url,
            lineNumber: Number(parsed.line) - 1,
          }).catch(() => null);
          session.tempBreakpointId = bp?.breakpointId || "";
          return client.send("Debugger.resume");
        }
      }
      return false;
    }

    const connection = session.connection;
    const threadId = session.activeThreadId || 1;
    if (cmd === "continue") return connection.request("continue", { threadId });
    if (cmd === "pause") return connection.request("pause", { threadId });
    if (cmd === "stepOver") return connection.request("next", { threadId });
    if (cmd === "stepInto") return connection.request("stepIn", { threadId });
    if (cmd === "stepOut") return connection.request("stepOut", { threadId });
    if (cmd === "restartFrame") {
      const frameId = session.stackFrames[0]?.id;
      if (frameId !== undefined) return connection.request("restartFrame", { frameId }).catch(() => false);
      return false;
    }
    if (cmd === "selectThread") {
      const tid = Number(argument);
      if (Number.isInteger(tid)) session.activeThreadId = tid;
      return true;
    }
    if (cmd === "selectFrame") {
      const fid = Number(argument);
      if (Number.isInteger(fid)) await this._emitDapFrameVariables(session, fid);
      return true;
    }
    if (cmd === "variables") {
      const refId = Number(argument) || 0;
      if (refId <= 0) return false;
      const res = await connection.request("variables", { variablesReference: refId }).catch(() => ({ variables: [] }));
      const variables = (res.variables || []).slice(0, 100).map((variable) => ({
        name: variable.name,
        value: String(variable.value ?? ""),
        type: variable.type || "",
        ...(variable.variablesReference > 0
          ? { referenceId: variable.variablesReference, hasChildren: true }
          : { hasChildren: false }),
      }));
      this.send("debug:variables", { scope: String(refId), variables });
      return true;
    }
    if (cmd === "evaluate") {
      const expression = String(argument || "").trim();
      if (!expression) return null;
      const frameId = session.stackFrames[0]?.id;
      const res = await connection.request("evaluate", {
        expression,
        ...(frameId !== undefined ? { frameId } : {}),
        context: "watch",
      }).catch((err) => ({ error: err.message }));
      if (res.error) {
        this.send("debug:watch", { name: expression, expression, value: res.error, type: "error" });
        return null;
      }
      this.send("debug:watch", { name: expression, expression, value: String(res.result ?? ""), type: res.type || "" });
      return res;
    }
    if (cmd === "setVariable") {
      const parsed = typeof argument === "string" ? JSON.parse(argument) : argument;
      const frameId = session.stackFrames[0]?.id;
      if (!frameId || !parsed?.target) return false;
      const scopesRes = await connection.request("scopes", { frameId }).catch(() => ({ scopes: [] }));
      const localsRef = scopesRes.scopes?.[0]?.variablesReference;
      if (!localsRef) return false;
      await connection.request("setVariable", {
        variablesReference: localsRef,
        name: parsed.target,
        value: String(parsed.value ?? ""),
      });
      await this._emitDapFrameVariables(session, frameId);
      return true;
    }
    return false;
  }

  async stop() {
    const session = this.session;
    if (!session) return true;
    this.session = null;
    if (session.kind === "cdp") {
      if (session.paused) {
        await session.client?.send("Runtime.terminateExecution", {}, 400).catch(() => undefined);
      }
      session.client?.dispose();
    } else if (session.kind === "dap") {
      await session.connection?.request("disconnect", { terminateDebuggee: true }, 1_000).catch(() => undefined);
      session.connection?.dispose();
      try { session.socket?.destroy(); } catch {}
    }
    if (session.child) {
      await this.terminateImpl(session.child).catch(() => undefined);
    }
    this.send("debug:state", { status: "stopped", engine: session.kind });
    return true;
  }
}

module.exports = {
  PolyglotDebugService,
  DapConnection,
  CdpWebSocketClient,
  encodeDapMessage,
  extractDapMessages,
  encodeWebSocketTextFrame,
  formatCdpValue,
};
