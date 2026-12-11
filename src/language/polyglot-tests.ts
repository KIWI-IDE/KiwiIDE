export interface PolyglotTestTarget {
  /** 1-based line the gutter icon belongs on. */
  line: number;
  kind: "class" | "method";
  /** Target string compatible with tests.run() / PolyglotTestService (`kiwi-test:...`). */
  id: string;
  label: string;
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function encodePolyglotTestTargetId(selection: { file: string; name?: string; classType?: string }): string {
  return `kiwi-test:${encodeBase64UrlUtf8(JSON.stringify(selection))}`;
}

function maskHashComments(source: string): string {
  return source.replace(/#[^\r\n]*/g, (comment) => comment.replace(/[^\r\n]/g, " "));
}

function maskCStyleCommentsAndStrings(source: string): string {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|`(?:\\.|[^`\\])*`/g,
    (token) => token.replace(/[^\r\n]/g, " "),
  );
}

const lineOf = (source: string, index: number) => source.slice(0, index).split(/\r?\n/).length;

/**
 * Finds runnable tests in non-Java buffers so the editor gutter can place
 * run icons directly next to test functions and suites using unsaved positions.
 */
export function findPolyglotTestTargets(
  languageId: string,
  source: string,
  relativeFilePath: string,
  projectType = "",
): PolyglotTestTarget[] {
  const file = String(relativeFilePath || "").replace(/\\/g, "/");
  const text = String(source || "");
  if (!file || !text.trim()) return [];
  const base = file.split("/").at(-1) || "";
  const targets: PolyglotTestTarget[] = [];

  if (languageId === "python") {
    const looksLikeTest = /(?:^test_.*|_test)\.py$/i.test(base)
      || /\b(?:pytest|unittest)\b/.test(text)
      || /^\s*(?:async\s+)?def\s+test_/m.test(text);
    if (!looksLikeTest) return [];
    const masked = maskHashComments(text);
    const lines = masked.split(/\r?\n/);
    let currentClass: { name: string; indent: number } | null = null;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const classMatch = line.match(/^(\s*)class\s+(Test\w*)\b/);
      if (classMatch) {
        currentClass = { name: classMatch[2], indent: classMatch[1].length };
        targets.push({
          line: i + 1,
          kind: "class",
          label: classMatch[2],
          id: encodePolyglotTestTargetId({ file, classType: classMatch[2] }),
        });
        continue;
      }
      const indentMatch = line.match(/^(\s*)\S/);
      if (currentClass && indentMatch && indentMatch[1].length <= currentClass.indent && !line.trimStart().startsWith("@")) {
        currentClass = null;
      }
      const fnMatch = line.match(/^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/);
      if (fnMatch) {
        const classType = currentClass && fnMatch[1].length > currentClass.indent ? currentClass.name : undefined;
        targets.push({
          line: i + 1,
          kind: "method",
          label: fnMatch[2],
          id: encodePolyglotTestTargetId({ file, ...(classType ? { classType } : {}), name: fnMatch[2] }),
        });
      }
    }
    return targets;
  }

  if (languageId === "go") {
    if (!/_test\.go$/i.test(base)) return [];
    const masked = maskCStyleCommentsAndStrings(text);
    for (const match of masked.matchAll(/^[ \t]*func\s+(Test[A-Z_]\w*|Fuzz[A-Z_]\w*|Example\w*)\s*\(/gm)) {
      targets.push({
        line: lineOf(masked, match.index || 0),
        kind: "method",
        label: match[1],
        id: encodePolyglotTestTargetId({ file, name: match[1] }),
      });
    }
    return targets;
  }

  if (languageId === "rust") {
    const masked = maskCStyleCommentsAndStrings(text);
    const lines = masked.split(/\r?\n/);
    let pendingTestAttr = false;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (/^#\[\s*(?:[\w:]+::)?test\b/.test(trimmed)) {
        pendingTestAttr = true;
        continue;
      }
      if (trimmed.startsWith("#[")) continue;
      if (pendingTestAttr) {
        const fnMatch = trimmed.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*\(/);
        if (fnMatch) {
          targets.push({
            line: i + 1,
            kind: "method",
            label: fnMatch[1],
            id: encodePolyglotTestTargetId({ file, name: fnMatch[1] }),
          });
        }
        pendingTestAttr = false;
      }
    }
    return targets;
  }

  if (["javascript", "typescript", "javascriptreact", "typescriptreact"].includes(languageId)) {
    const looksLikeTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base)
      || /(?:^|\/)__tests__\//.test(file)
      || /\b(?:describe|it|test)\s*(?:\.(?:only|skip|concurrent|todo))?\s*\(\s*['"`]/.test(text);
    if (!looksLikeTest) return [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const suite = line.match(/^\s*describe\s*(?:\.(?:only|skip|concurrent))?\s*\(\s*(['"`])([^'"`]+)\1/);
      if (suite) {
        targets.push({
          line: i + 1,
          kind: "class",
          label: suite[2],
          id: encodePolyglotTestTargetId({ file }),
        });
        continue;
      }
      const tc = line.match(/^\s*(?:it|test)\s*(?:\.(?:only|skip|concurrent))?\s*\(\s*(['"`])([^'"`]+)\1/);
      if (tc) {
        targets.push({
          line: i + 1,
          kind: "method",
          label: tc[2],
          id: encodePolyglotTestTargetId({ file, name: tc[2] }),
        });
      }
    }
    return targets;
  }

  if (languageId === "csharp") {
    const masked = maskCStyleCommentsAndStrings(text);
    const lines = masked.split(/\r?\n/);
    let pendingTestAttr = false;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (/^\[(?:Fact|Theory|Test|TestMethod)(?:\([^\]]*\))?\]/.test(trimmed)) {
        pendingTestAttr = true;
        continue;
      }
      if (trimmed.startsWith("[")) continue;
      if (pendingTestAttr) {
        const methodMatch = trimmed.match(/\b([A-Za-z_]\w*)\s*\(/);
        if (methodMatch && !["class", "struct", "record", "namespace"].includes(methodMatch[1])) {
          targets.push({
            line: i + 1,
            kind: "method",
            label: methodMatch[1],
            id: encodePolyglotTestTargetId({ file, name: methodMatch[1] }),
          });
        }
        pendingTestAttr = false;
      }
    }
    return targets;
  }

  if (languageId === "kotlin" && !["Maven", "Gradle"].includes(projectType)) {
    const masked = maskCStyleCommentsAndStrings(text);
    const lines = masked.split(/\r?\n/);
    let pendingTestAttr = false;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      if (/^@(?:org\.junit\.[^\s(]+|Test\b)/.test(trimmed)) {
        pendingTestAttr = true;
        continue;
      }
      if (trimmed.startsWith("@")) continue;
      if (pendingTestAttr) {
        const fnMatch = trimmed.match(/\bfun\s+(?:`([^`]+)`|([A-Za-z_]\w*))\s*\(/);
        const fnName = fnMatch?.[1] || fnMatch?.[2];
        if (fnName) {
          targets.push({
            line: i + 1,
            kind: "method",
            label: fnName,
            id: encodePolyglotTestTargetId({ file, name: fnName }),
          });
        }
        pendingTestAttr = false;
      }
    }
    return targets;
  }

  return [];
}
