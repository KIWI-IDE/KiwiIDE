import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { PathGuard } = require("../electron/services/path-guard.cjs");
const { WorkspaceService } = require("../electron/services/workspace-service.cjs");
const { IndexService } = require("../electron/services/index-service.cjs");

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
});

describe("IndexService.applyChanges incremental disk index updates", () => {
  it("adds, modifies, deletes files and ignores .kiwi without triggering a full walk", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-index-inc-"));
    roots.push(root);
    const srcDir = path.join(root, "src");
    fs.mkdirSync(srcDir, { recursive: true });
    const appJava = path.join(srcDir, "App.java");
    fs.writeFileSync(appJava, "public class App { void run() {} }\n", "utf8");

    const guard = new PathGuard();
    guard.register(root);
    const workspace = new WorkspaceService(guard, { trashItem: async () => undefined }, () => undefined);
    const index = new IndexService(guard, workspace);

    const initial = await index.build(root);
    expect(initial.files.map((f: any) => f.path)).toEqual(["src/App.java"]);

    const collectSpy = vi.spyOn(workspace, "collectFiles");

    // 1. Add a new Python file + a new Java file
    const helperPy = path.join(srcDir, "helper.py");
    const extraJava = path.join(srcDir, "Extra.java");
    fs.writeFileSync(helperPy, "def greet():\n    return 1\n", "utf8");
    fs.writeFileSync(extraJava, "package demo;\npublic class Extra { int count() { return 2; } }\n", "utf8");

    const afterAdd = await index.applyChanges(root, { paths: [helperPy, extraJava], kind: "rename" });
    expect(collectSpy).not.toHaveBeenCalled();
    expect(afterAdd.files.map((f: any) => f.path).sort()).toEqual(["src/App.java", "src/Extra.java", "src/helper.py"]);
    const extraEntry = afterAdd.files.find((f: any) => f.path === "src/Extra.java");
    expect(extraEntry.symbols.some((s: any) => s.name === "Extra")).toBe(true);
    expect(extraEntry.symbols.some((s: any) => s.name === "count")).toBe(true);

    // 2. Modify Extra.java -> updated symbols reflected on disk
    await new Promise((r) => setTimeout(r, 25));
    fs.writeFileSync(extraJava, "package demo;\npublic class Extra { int renamedMethod() { return 42; } }\n", "utf8");
    await index.applyChanges(root, { paths: [extraJava], kind: "change" });
    const reloaded = JSON.parse((await index.load(root)).text);
    const modifiedExtra = reloaded.files.find((f: any) => f.path === "src/Extra.java");
    expect(modifiedExtra.symbols.some((s: any) => s.name === "renamedMethod")).toBe(true);

    // 3. Ignored .kiwi path does not pollute index
    const internalFile = path.join(root, ".kiwi", "notes.txt");
    fs.writeFileSync(internalFile, "internal", "utf8");
    await index.applyChanges(root, { paths: [internalFile], kind: "rename" });
    const afterInternal = JSON.parse((await index.load(root)).text);
    expect(afterInternal.files.some((f: any) => f.path.includes(".kiwi"))).toBe(false);

    // 4. Delete directory subtree -> nested indexed files removed cleanly
    fs.rmSync(srcDir, { recursive: true, force: true });
    const afterDelete = await index.applyChanges(root, { paths: [srcDir], kind: "delete" });
    expect(afterDelete.files).toEqual([]);
  });

  it("returns null safely when no index exists yet", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-index-empty-"));
    roots.push(root);
    const guard = new PathGuard();
    guard.register(root);
    const workspace = new WorkspaceService(guard, { trashItem: async () => undefined }, () => undefined);
    const index = new IndexService(guard, workspace);
    const file = path.join(root, "a.py");
    fs.writeFileSync(file, "x = 1\n", "utf8");
    const result = await index.applyChanges(root, { paths: [file] });
    expect(result).toBeNull();
  });
});
