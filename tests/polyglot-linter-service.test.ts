import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { PathGuard } = require("../electron/services/path-guard.cjs");
const {
  PolyglotLinterService,
  parseRuffDiagnostics,
  parseEslintDiagnostics,
  parseCargoDiagnostics,
  parseGolangciDiagnostics,
  parseGoVetDiagnostics,
} = require("../electron/services/polyglot-linter-service.cjs");

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
});

describe("PolyglotLinterService diagnostic parsers & execution", () => {
  it("parses Ruff JSON diagnostics for Python", () => {
    const root = path.resolve("C:\\proj");
    const file = path.join(root, "app.py");
    const raw = JSON.stringify([
      {
        code: "F821",
        filename: "app.py",
        location: { row: 4, column: 7 },
        end_location: { row: 4, column: 14 },
        message: "Undefined name `missing`",
      },
      {
        code: "F401",
        filename: "app.py",
        location: { row: 1, column: 1 },
        end_location: { row: 1, column: 10 },
        message: "`os` imported but unused",
      },
    ]);
    const result = parseRuffDiagnostics(raw, file, root);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ path: file, line: 4, column: 7, severity: "error", source: "ruff", code: "F821" });
    expect(result[1]).toMatchObject({ path: file, line: 1, column: 1, severity: "warning", source: "ruff", code: "F401" });
  });

  it("parses ESLint JSON diagnostics for JS/TS/Vue/Svelte", () => {
    const file = path.resolve("C:\\proj\\App.vue");
    const raw = JSON.stringify([
      {
        filePath: file,
        messages: [
          { ruleId: "no-undef", severity: 2, message: "'foo' is not defined.", line: 3, column: 5, endLine: 3, endColumn: 8 },
          { ruleId: "no-unused-vars", severity: 1, message: "'bar' is assigned a value.", line: 2, column: 7 },
        ],
      },
    ]);
    const result = parseEslintDiagnostics(raw, file);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ severity: "error", source: "eslint", code: "no-undef", line: 3, column: 5 });
    expect(result[1]).toMatchObject({ severity: "warning", source: "eslint", code: "no-unused-vars", line: 2, column: 7 });
  });

  it("parses Cargo Clippy NDJSON diagnostics filtered to the active file", () => {
    const manifestDir = path.resolve("C:\\proj");
    const file = path.join(manifestDir, "src", "main.rs");
    const raw = [
      JSON.stringify({ reason: "build-script-executed" }),
      JSON.stringify({
        reason: "compiler-message",
        message: {
          level: "warning",
          code: { code: "clippy::needless_return" },
          message: "unneeded `return` statement",
          spans: [{ file_name: "src/main.rs", is_primary: true, line_start: 10, column_start: 5, line_end: 10, column_end: 14 }],
        },
      }),
      JSON.stringify({
        reason: "compiler-message",
        message: {
          level: "warning",
          code: { code: "dead_code" },
          message: "other file",
          spans: [{ file_name: "src/lib.rs", is_primary: true, line_start: 1, column_start: 1 }],
        },
      }),
    ].join("\n");
    const result = parseCargoDiagnostics(raw, file, manifestDir);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      path: file,
      line: 10,
      column: 5,
      severity: "warning",
      source: "cargo clippy",
      code: "clippy::needless_return",
    });
  });

  it("parses golangci-lint JSON and go vet text diagnostics", () => {
    const pkgDir = path.resolve("C:\\proj\\cmd");
    const file = path.join(pkgDir, "main.go");
    const golangci = parseGolangciDiagnostics(JSON.stringify({
      Issues: [{ FromLinter: "staticcheck", Text: "SA4006 value assigned is never used", Pos: { Filename: "main.go", Line: 8, Column: 2 } }],
    }), file, pkgDir);
    expect(golangci).toHaveLength(1);
    expect(golangci[0]).toMatchObject({ line: 8, column: 2, source: "staticcheck", severity: "warning" });

    const vet = parseGoVetDiagnostics("./main.go:12:4: Sprintf format %d has arg of wrong type", file, pkgDir);
    expect(vet).toHaveLength(1);
    expect(vet[0]).toMatchObject({ line: 12, column: 4, source: "go vet", severity: "warning" });
  });

  it("returns unavailable cleanly when linter binary is absent and runs ruff when mocked", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-lint-"));
    roots.push(root);
    const pyFile = path.join(root, "script.py");
    fs.writeFileSync(pyFile, "print(unknown_var)\n", "utf8");

    const guard = new PathGuard();
    guard.register(root);

    const missingService = new PolyglotLinterService(guard, {
      findExecutable: async () => "",
    });
    expect(await missingService.lint({ root, file: pyFile, language: "python" })).toEqual({
      tool: "",
      available: false,
      diagnostics: [],
    });

    const spawnImpl = vi.fn(async () => ({
      code: 1,
      stdout: JSON.stringify([{
        code: "F821",
        filename: pyFile,
        location: { row: 1, column: 7 },
        end_location: { row: 1, column: 18 },
        message: "Undefined name `unknown_var`",
      }]),
      stderr: "",
    }));
    const activeService = new PolyglotLinterService(guard, {
      findExecutable: async (cmd: string) => cmd === "ruff" ? "ruff" : "",
      spawnImpl,
    });
    const res = await activeService.lint({ root, file: pyFile, language: "python" });
    expect(res.available).toBe(true);
    expect(res.tool).toBe("ruff");
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0].code).toBe("F821");
  });
});
