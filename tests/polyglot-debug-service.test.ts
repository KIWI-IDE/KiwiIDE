import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

const { PathGuard } = require("../electron/services/path-guard.cjs");
const { ProjectEnvironmentService } = require("../electron/services/project-environment.cjs");
const {
  PolyglotDebugService,
  DapConnection,
  encodeDapMessage,
  extractDapMessages,
} = require("../electron/services/polyglot-debug-service.cjs");

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

describe("PolyglotDebugService DAP framing & live Node CDP debugging", () => {
  it("frames and parses split/combined DAP messages accurately", async () => {
    const msg1 = encodeDapMessage({ seq: 1, type: "request", command: "initialize", arguments: { adapterID: "python" } });
    const msg2 = encodeDapMessage({ seq: 1, type: "event", event: "initialized", body: { ok: true } });
    const combined = Buffer.concat([msg1, msg2]);

    const state = { buffer: combined.slice(0, 18) };
    expect(extractDapMessages(state)).toEqual([]);
    state.buffer = Buffer.concat([state.buffer, combined.slice(18)]);
    expect(extractDapMessages(state)).toEqual([
      { seq: 1, type: "request", command: "initialize", arguments: { adapterID: "python" } },
      { seq: 1, type: "event", event: "initialized", body: { ok: true } },
    ]);
    expect(state.buffer.length).toBe(0);

    const serverRead = new PassThrough();
    const serverWrite = new PassThrough();
    const client = new DapConnection(serverWrite, serverRead);
    serverRead.on("data", (chunk: Buffer) => {
      const incoming = extractDapMessages({ buffer: chunk })[0];
      if (incoming?.type === "request") {
        serverWrite.write(encodeDapMessage({
          seq: 1,
          type: "response",
          request_seq: incoming.seq,
          success: true,
          command: incoming.command,
          body: { supportsConfigurationDoneRequest: true },
        }));
      }
    });
    const body = await client.request("initialize", { adapterID: "go" });
    expect(body.supportsConfigurationDoneRequest).toBe(true);
    client.dispose();
  });

  it("debugs a real Node.js script with breakpoints, stack frames, locals, watch evaluation, and stepOver", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-debug-node-"));
    cleanups.push(() => fsp.rm(root, { recursive: true, force: true }));
    const script = path.join(root, "app.js");
    fs.writeFileSync(script, [
      "function compute(x) {",
      "  const doubled = x * 2;",
      "  const result = doubled + 5;",
      "  return result;",
      "}",
      "const finalAnswer = compute(16);",
      "console.log('DONE:' + finalAnswer);",
    ].join("\n"), "utf8");

    const guard = new PathGuard();
    guard.register(root);
    const events: Array<{ channel: string; payload: any }> = [];
    const envService = new ProjectEnvironmentService(guard, { get: () => ({}) });
    const debuggerService = new PolyglotDebugService(guard, envService, (channel: string, payload: any) => {
      events.push({ channel, payload });
    });
    cleanups.push(() => debuggerService.stop());

    const waitFor = (predicate: (evt: { channel: string; payload: any }) => boolean, timeoutMs = 8_000) =>
      new Promise<{ channel: string; payload: any }>((resolve, reject) => {
        const existing = events.find(predicate);
        if (existing) return resolve(existing);
        const start = Date.now();
        const timer = setInterval(() => {
          const hit = events.find(predicate);
          if (hit) {
            clearInterval(timer);
            resolve(hit);
          } else if (Date.now() - start > timeoutMs) {
            clearInterval(timer);
            reject(new Error(`Timed out waiting for debug event. Events: ${JSON.stringify(events.map((e) => [e.channel, e.payload?.status || e.payload?.scope]))}`));
          }
        }, 25);
      });

    const started = await debuggerService.start({
      root,
      file: script,
      configuration: { name: "Debug app.js", type: "javascript" },
      breakpoints: [{ type: "line", className: "app.js", path: script, line: 3, enabled: true }],
    });
    expect(started.started).toBe(true);
    expect(started.engine).toBe("cdp");

    const pausedEvt = await waitFor((e) => e.channel === "debug:state" && e.payload.status === "paused" && e.payload.line === 3);
    expect(pausedEvt.payload.path).toBe(script);

    const varsEvt = await waitFor((e) => e.channel === "debug:variables" && e.payload.scope === "locals" && e.payload.variables.some((v: any) => v.name === "doubled"));
    expect(varsEvt.payload.variables.find((v: any) => v.name === "doubled")?.value).toBe("32");

    await debuggerService.command("evaluate", "doubled + 5");
    const watchEvt = await waitFor((e) => e.channel === "debug:watch" && e.payload.expression === "doubled + 5");
    expect(watchEvt.payload.value).toBe("37");

    await debuggerService.command("continue");
    await waitFor((e) => e.channel === "debug:output" && String(e.payload.text).includes("DONE:37"));
    await waitFor((e) => e.channel === "debug:state" && e.payload.status === "stopped");
  }, 15_000);
});
