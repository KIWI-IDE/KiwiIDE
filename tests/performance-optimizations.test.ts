import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { PathGuard } = require("../electron/services/path-guard.cjs");
const { WorkspaceService } = require("../electron/services/workspace-service.cjs");
const { IndexService } = require("../electron/services/index-service.cjs");
const { scanTaskComments } = require("../electron/services/task-comment-scanner.cjs");
const { validateFiles } = require("../electron/services/file-validators.cjs");
const { PolyglotProjectService } = require("../electron/services/polyglot-project-service.cjs");

let root: string;
let guard: InstanceType<typeof PathGuard>;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-perf-opt-"));
  guard = new PathGuard();
  guard.register(root);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("workspace & indexing performance optimizations", () => {
  it("walks nested directories and runs literal/regex search accurately with prefiltering", async () => {
    fs.mkdirSync(path.join(root, "src", "core"), { recursive: true });
    fs.mkdirSync(path.join(root, "lib"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "core", "App.java"), "public class App {\n  // HelloKiwi\n  String x = \"helloKiwi\";\n}\n");
    fs.writeFileSync(path.join(root, "src", "Other.rs"), "fn helper() { /* nothing here */ }\n");
    fs.writeFileSync(path.join(root, "lib", "Utils.py"), "# HelloKiwi in python\n");

    const ws = new WorkspaceService(guard, { showItemInFolder: vi.fn() }, vi.fn());
    const collected = await ws.collectFiles(root, () => true);
    expect(collected).toHaveLength(3);

    const caseSensitive = await ws.search(root, "HelloKiwi", { caseSensitive: true });
    expect(caseSensitive.map((m: any) => path.basename(m.path)).sort()).toEqual(["App.java", "Utils.py"]);

    const caseInsensitive = await ws.search(root, "HelloKiwi", { caseSensitive: false });
    expect(caseInsensitive).toHaveLength(3);

    const regexHits = await ws.search(root, "hello\\w+", { regex: true, caseSensitive: false });
    expect(regexHits).toHaveLength(3);
  });

  it("reuses unchanged .java symbols via mtime+size cache in IndexService.build", async () => {
    const javaFile = path.join(root, "Main.java");
    fs.writeFileSync(javaFile, "package demo;\npublic class Main {\n  public void runApp() {}\n}\n");
    const ws = new WorkspaceService(guard, { showItemInFolder: vi.fn() }, vi.fn());
    const indexService = new IndexService(guard, ws);

    const first = await indexService.build(root);
    expect(first.files).toHaveLength(1);
    expect(first.files[0].symbols?.map((s: any) => s.name)).toContain("runApp");

    const readSpy = vi.spyOn(fsp, "readFile");
    const second = await indexService.build(root);
    expect(second.files[0].symbols?.map((s: any) => s.name)).toContain("runApp");
    expect(readSpy.mock.calls.some(([target]) => String(target).endsWith("Main.java"))).toBe(false);

    fs.writeFileSync(javaFile, "package demo;\npublic class Main {\n  public void runApp() {}\n  public void extraMethod() {}\n}\n");
    const third = await indexService.build(root);
    expect(third.files[0].symbols?.map((s: any) => s.name)).toContain("extraMethod");
  });

  it("scans task comments and validates config manifests in parallel batches", async () => {
    const f1 = path.join(root, "clean.ts");
    const f2 = path.join(root, "notes.py");
    const c1 = path.join(root, "Cargo.toml");
    const c2 = path.join(root, "broken.json");
    fs.writeFileSync(f1, "export const value = 1;\n");
    fs.writeFileSync(f2, "# TODO: optimize loop\n");
    fs.writeFileSync(c1, "[package]\nname = \"demo\"\n");
    fs.writeFileSync(c2, "{ broken json");

    const tasks = await scanTaskComments([f1, f2]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kind: "TODO", text: "optimize loop", name: "notes.py" });

    const diagnostics = await validateFiles([c1, c2]);
    expect(diagnostics.some((d: any) => path.basename(d.path) === "broken.json")).toBe(true);
    expect(diagnostics.some((d: any) => path.basename(d.path) === "Cargo.toml")).toBe(false);
  });

  it("skips redundant full tree walks when detect() receives an explicit known file", () => {
    const py = path.join(root, "app.py");
    fs.writeFileSync(py, "print('ok')\n");
    const sub = path.join(root, "deep_dir");
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, "extra.py"), "x = 1\n");

    const readdirSpy = vi.spyOn(fs, "readdirSync");
    const service = new PolyglotProjectService(guard);
    const detected = service.detect(root, py);
    expect(detected).toMatchObject({ language: "python", mainFile: py });
    expect(readdirSpy.mock.calls.some(([dir]) => String(dir).endsWith("deep_dir"))).toBe(false);
  });
});
