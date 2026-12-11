/**
 * Instant syntax validation for JSON files in the editor.
 * Reports exact syntax failures as well as duplicate object keys.
 */

export interface JsonSyntaxProblem {
  line: number;
  column: number;
  length: number;
  kind: "invalid-json" | "duplicate-key";
  message: string;
  severity?: "error" | "warning";
}

function positionAt(content: string, offset: number): { line: number; column: number } {
  const safe = Math.max(0, Math.min(offset, content.length));
  const lines = content.slice(0, safe).split(/\r?\n/);
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function findDuplicateJsonKeys(content: string): JsonSyntaxProblem[] {
  const problems: JsonSyntaxProblem[] = [];
  const stack: Array<{ kind: "object" | "array"; keys: Map<string, number>; expectKey: boolean }> = [];

  for (let index = 0; index < content.length; index += 1) {
    const ch = content[index];
    if (/\s/.test(ch)) continue;

    if (ch === "{") {
      stack.push({ kind: "object", keys: new Map(), expectKey: true });
      continue;
    }
    if (ch === "}") {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent?.kind === "object") parent.expectKey = false;
      continue;
    }
    if (ch === "[") {
      stack.push({ kind: "array", keys: new Map(), expectKey: false });
      continue;
    }
    if (ch === "]") {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent?.kind === "object") parent.expectKey = false;
      continue;
    }
    if (ch === ",") {
      const top = stack[stack.length - 1];
      if (top?.kind === "object") top.expectKey = true;
      continue;
    }
    if (ch === ":") {
      const top = stack[stack.length - 1];
      if (top?.kind === "object") top.expectKey = false;
      continue;
    }
    if (ch === '"') {
      const start = index;
      index += 1;
      let raw = "";
      while (index < content.length) {
        const inner = content[index];
        if (inner === "\\") {
          raw += content.slice(index, index + 2);
          index += 2;
          continue;
        }
        if (inner === '"') break;
        raw += inner;
        index += 1;
      }
      const top = stack[stack.length - 1];
      if (top?.kind === "object" && top.expectKey) {
        let decoded = raw;
        try { decoded = JSON.parse(`"${raw}"`); } catch { /* raw fallback */ }
        const firstLine = top.keys.get(decoded);
        if (firstLine !== undefined) {
          const pos = positionAt(content, start);
          problems.push({
            line: pos.line,
            column: pos.column,
            length: Math.max(2, index - start + 1),
            kind: "duplicate-key",
            message: `Doppelter JSON-Schlüssel „${decoded}“ (bereits in Zeile ${firstLine} definiert).`,
            severity: "warning",
          });
        } else {
          top.keys.set(decoded, positionAt(content, start).line);
        }
      }
    }
  }
  return problems;
}

export function findJsonSyntaxProblems(source: string): JsonSyntaxProblem[] {
  const content = String(source || "");
  if (!content.trim()) return [];

  try {
    JSON.parse(content);
    return findDuplicateJsonKeys(content);
  } catch (error) {
    const rawMessage = String((error as Error)?.message || error);
    const spot = rawMessage.match(/\(line (\d+) column (\d+)\)/);
    const offsetMatch = rawMessage.match(/at position (\d+)/);
    const offset = offsetMatch ? Number(offsetMatch[1]) : NaN;
    const readable = rawMessage
      .replace(/\s*in JSON at position \d+.*$/s, "")
      .replace(/,\s*"[\s\S]*?"\s*is not valid JSON$/, "")
      .replace(/\s*is not valid JSON$/, "")
      .trim();

    if (spot) {
      return [{
        line: Number(spot[1]),
        column: Number(spot[2]),
        length: 1,
        kind: "invalid-json",
        message: `Ungültiges JSON: ${readable}`,
        severity: "error",
      }];
    }

    const pos = positionAt(content, Number.isFinite(offset) ? offset : 0);
    return [{
      line: pos.line,
      column: pos.column,
      length: 1,
      kind: "invalid-json",
      message: `Ungültiges JSON: ${readable}`,
      severity: "error",
    }];
  }
}
