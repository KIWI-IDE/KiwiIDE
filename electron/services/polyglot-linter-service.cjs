const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawnCapture } = require("./process-utils.cjs");
const { findExecutable } = require("./polyglot-language-service.cjs");

const JS_LIKE_LANGUAGES = new Set([
  "javascript",
  "typescript",
  "javascriptreact",
  "typescriptreact",
  "vue",
  "svelte",
]);

function sameFile(a, b) {
  const na = path.resolve(String(a || "")).replace(/\\/g, "/");
  const nb = path.resolve(String(b || "")).replace(/\\/g, "/");
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function parseRuffDiagnostics(stdout, filePath, root) {
  if (!stdout || !String(stdout).trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const diagnostics = [];
  for (const item of parsed) {
    if (!item || typeof item.message !== "string") continue;
    const itemFile = item.filename ? path.resolve(root, item.filename) : filePath;
    if (!sameFile(itemFile, filePath)) continue;
    const line = Math.max(1, Number(item.location?.row) || 1);
    const column = Math.max(1, Number(item.location?.column) || 1);
    const endLine = Math.max(line, Number(item.end_location?.row) || line);
    const endColumn = Math.max(column + 1, Number(item.end_location?.column) || column + 1);
    const code = typeof item.code === "string" ? item.code : "";
    const isError = !code || code.startsWith("E9") || code === "SyntaxError" || code.startsWith("F8") || code.startsWith("F401") === false && code === "F821";
    diagnostics.push({
      path: filePath,
      line,
      column,
      endLine,
      endColumn,
      severity: isError ? "error" : "warning",
      source: "ruff",
      ...(code ? { code } : {}),
      message: code ? `[${code}] ${item.message}` : item.message,
    });
  }
  return diagnostics;
}

function parseEslintDiagnostics(stdout, filePath) {
  if (!stdout || !String(stdout).trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const diagnostics = [];
  for (const entry of parsed) {
    const entryPath = entry?.filePath ? path.resolve(entry.filePath) : filePath;
    if (!sameFile(entryPath, filePath) || !Array.isArray(entry?.messages)) continue;
    for (const msg of entry.messages) {
      if (!msg || typeof msg.message !== "string") continue;
      const line = Math.max(1, Number(msg.line) || 1);
      const column = Math.max(1, Number(msg.column) || 1);
      const endLine = Math.max(line, Number(msg.endLine) || line);
      const endColumn = Math.max(column + 1, Number(msg.endColumn) || column + 1);
      const code = typeof msg.ruleId === "string" ? msg.ruleId : "";
      const severity = msg.severity === 2 ? "error" : msg.severity === 1 ? "warning" : "info";
      diagnostics.push({
        path: filePath,
        line,
        column,
        endLine,
        endColumn,
        severity,
        source: "eslint",
        ...(code ? { code } : {}),
        message: code ? `[${code}] ${msg.message}` : msg.message,
      });
    }
  }
  return diagnostics;
}

function parseCargoDiagnostics(stdout, filePath, manifestDir) {
  if (!stdout || !String(stdout).trim()) return [];
  const diagnostics = [];
  const seen = new Set();
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("{")) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (entry?.reason !== "compiler-message" || !entry?.message) continue;
    const msg = entry.message;
    const spans = Array.isArray(msg.spans) ? msg.spans : [];
    const primary = spans.find((span) => span?.is_primary) || spans[0];
    if (!primary?.file_name) continue;
    const resolvedSpanFile = path.isAbsolute(primary.file_name)
      ? path.resolve(primary.file_name)
      : path.resolve(manifestDir, primary.file_name);
    if (!sameFile(resolvedSpanFile, filePath)) continue;
    const line = Math.max(1, Number(primary.line_start) || 1);
    const column = Math.max(1, Number(primary.column_start) || 1);
    const endLine = Math.max(line, Number(primary.line_end) || line);
    const endColumn = Math.max(column + 1, Number(primary.column_end) || column + 1);
    const level = String(msg.level || "").toLowerCase();
    const severity = level === "error" ? "error" : level === "warning" ? "warning" : "info";
    const code = typeof msg.code?.code === "string" ? msg.code.code : "";
    const text = String(msg.message || "").trim();
    if (!text) continue;
    const key = `${line}:${column}:${severity}:${code}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push({
      path: filePath,
      line,
      column,
      endLine,
      endColumn,
      severity,
      source: "cargo clippy",
      ...(code ? { code } : {}),
      message: code ? `[${code}] ${text}` : text,
    });
  }
  return diagnostics;
}

function parseGolangciDiagnostics(stdout, filePath, root) {
  if (!stdout || !String(stdout).trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  const issues = Array.isArray(parsed?.Issues) ? parsed.Issues : [];
  const diagnostics = [];
  for (const issue of issues) {
    if (!issue || typeof issue.Text !== "string") continue;
    const issueFile = issue.Pos?.Filename ? path.resolve(root, issue.Pos.Filename) : "";
    if (!issueFile || !sameFile(issueFile, filePath)) continue;
    const line = Math.max(1, Number(issue.Pos?.Line) || 1);
    const column = Math.max(1, Number(issue.Pos?.Column) || 1);
    const severityText = String(issue.Severity || "").toLowerCase();
    const severity = severityText === "error" ? "error" : "warning";
    const linter = typeof issue.FromLinter === "string" ? issue.FromLinter : "golangci-lint";
    diagnostics.push({
      path: filePath,
      line,
      column,
      endLine: line,
      endColumn: column + 1,
      severity,
      source: linter,
      message: issue.Text,
    });
  }
  return diagnostics;
}

function parseGoVetDiagnostics(output, filePath, pkgDir) {
  if (!output || !String(output).trim()) return [];
  const diagnostics = [];
  const pattern = /^(.+?):(\d+)(?::(\d+))?:\s*(.+)$/;
  for (const rawLine of String(output).split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(pattern);
    if (!match) continue;
    const candidate = path.isAbsolute(match[1]) ? path.resolve(match[1]) : path.resolve(pkgDir, match[1]);
    if (!sameFile(candidate, filePath)) continue;
    const line = Math.max(1, Number(match[2]) || 1);
    const column = Math.max(1, Number(match[3]) || 1);
    diagnostics.push({
      path: filePath,
      line,
      column,
      endLine: line,
      endColumn: column + 1,
      severity: "warning",
      source: "go vet",
      message: match[4].trim(),
    });
  }
  return diagnostics;
}

function nearestManifestDir(filePath, root, filename) {
  let dir = path.dirname(path.resolve(filePath));
  const resolvedRoot = path.resolve(root);
  while (true) {
    if (fs.existsSync(path.join(dir, filename))) return dir;
    if (sameFile(dir, resolvedRoot)) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

class PolyglotLinterService {
  constructor(pathGuard, options = {}) {
    this.guard = pathGuard;
    this.environments = options.environments;
    this.env = options.env || process.env;
    this.spawnImpl = options.spawnImpl || spawnCapture;
    this.findExecutable = options.findExecutable || findExecutable;
    this.inFlight = new Map();
  }

  async resolveTool(command, root, extraPaths = []) {
    const resolvedEnv = this.environments?.resolve(root);
    const searchPaths = [...extraPaths, ...(resolvedEnv?.binDirs || [])].filter(Boolean);
    const mergedEnv = { ...this.env, ...(resolvedEnv?.env || {}) };
    const found = await this.findExecutable(command, { env: mergedEnv, searchPaths });
    return { binary: found, env: mergedEnv };
  }

  async lint(payload = {}) {
    const root = this.guard.assertWorkspace(payload.root);
    const filePath = this.guard.assertAllowed(path.resolve(root, String(payload.file || "")), root);
    const language = String(payload.language || "").toLowerCase();
    const key = `${root.toLowerCase()}::${filePath.toLowerCase()}::${language}`;
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const run = this._lint(root, filePath, language).finally(() => {
      if (this.inFlight.get(key) === run) this.inFlight.delete(key);
    });
    this.inFlight.set(key, run);
    return run;
  }

  async _lint(root, filePath, language) {
    if (language === "python") {
      const { binary, env } = await this.resolveTool("ruff", root);
      if (!binary) return { tool: "", available: false, diagnostics: [] };
      const res = await this.spawnImpl(
        binary,
        ["check", "--output-format", "json", "--no-fix", "--quiet", filePath],
        { cwd: root, env, timeoutMs: 12_000 },
      ).catch(() => null);
      if (!res) return { tool: "ruff", available: true, diagnostics: [] };
      return { tool: "ruff", available: true, diagnostics: parseRuffDiagnostics(res.stdout, filePath, root) };
    }

    if (JS_LIKE_LANGUAGES.has(language)) {
      const localBin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "eslint.cmd" : "eslint");
      let binary = "";
      let env = { ...this.env };
      try {
        await fsp.access(localBin);
        binary = localBin;
        const resolvedEnv = this.environments?.resolve(root);
        env = { ...this.env, ...(resolvedEnv?.env || {}) };
      } catch {
        const resolved = await this.resolveTool("eslint", root);
        binary = resolved.binary;
        env = resolved.env;
      }
      if (!binary) return { tool: "", available: false, diagnostics: [] };
      const res = await this.spawnImpl(
        binary,
        ["--format", "json", "--no-color", filePath],
        { cwd: root, env, timeoutMs: 15_000 },
      ).catch(() => null);
      if (!res || (res.code !== 0 && res.code !== 1 && !String(res.stdout || "").trim().startsWith("["))) {
        return { tool: "eslint", available: true, diagnostics: [] };
      }
      return { tool: "eslint", available: true, diagnostics: parseEslintDiagnostics(res.stdout, filePath) };
    }

    if (language === "rust") {
      const manifestDir = nearestManifestDir(filePath, root, "Cargo.toml");
      if (!manifestDir) return { tool: "", available: false, diagnostics: [] };
      const { binary, env } = await this.resolveTool("cargo", root);
      if (!binary) return { tool: "", available: false, diagnostics: [] };
      const res = await this.spawnImpl(
        binary,
        ["clippy", "--message-format=json", "--quiet"],
        { cwd: manifestDir, env, timeoutMs: 25_000 },
      ).catch(() => null);
      if (!res) return { tool: "cargo clippy", available: true, diagnostics: [] };
      return { tool: "cargo clippy", available: true, diagnostics: parseCargoDiagnostics(res.stdout, filePath, manifestDir) };
    }

    if (language === "go") {
      const pkgDir = path.dirname(filePath);
      const { binary: golangci, env } = await this.resolveTool("golangci-lint", root);
      if (golangci) {
        const res = await this.spawnImpl(
          golangci,
          ["run", "--out-format", "json", "."],
          { cwd: pkgDir, env, timeoutMs: 20_000 },
        ).catch(() => null);
        if (res && String(res.stdout || "").trim().startsWith("{")) {
          return { tool: "golangci-lint", available: true, diagnostics: parseGolangciDiagnostics(res.stdout, filePath, pkgDir) };
        }
      }
      const goTool = await this.resolveTool("go", root);
      if (!goTool.binary) return { tool: "", available: false, diagnostics: [] };
      const res = await this.spawnImpl(
        goTool.binary,
        ["vet", "."],
        { cwd: pkgDir, env: goTool.env, timeoutMs: 15_000 },
      ).catch(() => null);
      if (!res) return { tool: "go vet", available: true, diagnostics: [] };
      return {
        tool: "go vet",
        available: true,
        diagnostics: parseGoVetDiagnostics(`${res.stderr || ""}\n${res.stdout || ""}`, filePath, pkgDir),
      };
    }

    return { tool: "", available: false, diagnostics: [] };
  }
}

module.exports = {
  PolyglotLinterService,
  parseRuffDiagnostics,
  parseEslintDiagnostics,
  parseCargoDiagnostics,
  parseGolangciDiagnostics,
  parseGoVetDiagnostics,
};
