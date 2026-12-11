import type { SyntaxProblem } from "./java-syntax";

export type SyntaxProfileKind =
  | "c-like"
  | "python-like"
  | "hash-script"
  | "lua-like"
  | "ruby-like"
  | "elixir-like"
  | "shell"
  | "powershell"
  | "lisp"
  | "ml"
  | "markup"
  | "html"
  | "css"
  | "yaml"
  | "toml"
  | "sql"
  | "hcl"
  | "assembly"
  | "autohotkey"
  | "none";

export interface CustomSyntaxSpec {
  profile?: SyntaxProfileKind;
  lineComment?: string;
  blockComment?: [string, string];
  nestedBlockComments?: boolean;
}

interface ScannerRules {
  lineComments: string[];
  blockComment?: [string, string];
  nestedBlockComments?: boolean;
  backtickEscape?: boolean;
  singleQuoteMode: "char" | "string-single" | "string-multiline" | "none" | "rust-char-or-lifetime" | "raw-single-no-escape";
  doubleQuoteMultiline?: boolean;
  tripleQuotes?: boolean;
  backtickStrings?: boolean;
  cppRawStrings?: boolean;
  rustRawStrings?: boolean;
  csharpVerbatim?: boolean;
  zigMultilineStrings?: boolean;
  luaLongBrackets?: boolean;
  powershellHereStrings?: boolean;
  checkBrackets?: boolean;
  checkPreprocessor?: boolean;
  disallowTripleEquals?: boolean;
  polyglotHints?: "rust" | "go" | "kotlin" | "php" | "lua" | "zig" | "odin" | "dart" | "swift" | "gdscript" | "scala" | "c" | "cpp" | "csharp";
  phpTags?: boolean;
  hashCommentNeedsBoundary?: boolean;
}

const bracketOpeners: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const bracketClosers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
const bracketNames: Record<string, string> = {
  "(": "runde Klammer",
  "[": "eckige Klammer",
  "{": "geschweifte Klammer",
};

const VOID_HTML_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

function positionAt(text: string, offset: number): { line: number; column: number } {
  const safe = Math.max(0, Math.min(offset, text.length));
  const lines = text.slice(0, safe).split(/\r?\n/);
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function rulesForLanguage(languageId: string, custom?: CustomSyntaxSpec): ScannerRules | null {
  const id = String(languageId || "").toLowerCase();

  switch (id) {
    case "rust":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: true,
        singleQuoteMode: "rust-char-or-lifetime",
        rustRawStrings: true,
        checkBrackets: true,
        disallowTripleEquals: true,
        polyglotHints: "rust",
      };
    case "go":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "char",
        backtickStrings: true,
        checkBrackets: true,
        disallowTripleEquals: true,
        polyglotHints: "go",
      };
    case "kotlin":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: true,
        singleQuoteMode: "char",
        tripleQuotes: true,
        checkBrackets: true,
        polyglotHints: "kotlin",
      };
    case "scala":
    case "groovy":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: id === "scala",
        singleQuoteMode: id === "groovy" ? "string-single" : "char",
        tripleQuotes: true,
        checkBrackets: true,
      };
    case "c":
    case "cpp":
    case "objective-c":
    case "objective-cpp":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "char",
        cppRawStrings: id === "cpp" || id === "objective-cpp",
        checkBrackets: true,
        checkPreprocessor: true,
        disallowTripleEquals: true,
        polyglotHints: id === "c" ? "c" : "cpp",
      };
    case "csharp":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "char",
        tripleQuotes: true,
        csharpVerbatim: true,
        checkBrackets: true,
        checkPreprocessor: true,
        disallowTripleEquals: true,
        polyglotHints: "csharp",
      };
    case "php":
      return {
        lineComments: ["//", "#"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "string-multiline",
        doubleQuoteMultiline: true,
        checkBrackets: true,
        phpTags: true,
        polyglotHints: "php",
      };
    case "lua":
      return {
        lineComments: ["--"],
        luaLongBrackets: true,
        singleQuoteMode: "string-single",
        checkBrackets: true,
        polyglotHints: "lua",
      };
    case "dart":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "string-single",
        tripleQuotes: true,
        checkBrackets: true,
        disallowTripleEquals: true,
        polyglotHints: "dart",
      };
    case "zig":
      return {
        lineComments: ["//"],
        singleQuoteMode: "char",
        zigMultilineStrings: true,
        checkBrackets: true,
        disallowTripleEquals: true,
        polyglotHints: "zig",
      };
    case "swift":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: true,
        singleQuoteMode: "none",
        tripleQuotes: true,
        checkBrackets: true,
        polyglotHints: "swift",
      };
    case "odin":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: true,
        singleQuoteMode: "char",
        backtickStrings: true,
        checkBrackets: true,
        disallowTripleEquals: true,
        polyglotHints: "odin",
      };
    case "v":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        nestedBlockComments: true,
        singleQuoteMode: "string-single",
        checkBrackets: true,
        disallowTripleEquals: true,
      };
    case "gleam":
    case "solidity":
    case "protobuf":
      return {
        lineComments: ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: id === "solidity" ? "string-single" : "none",
        checkBrackets: true,
        disallowTripleEquals: id !== "solidity",
      };
    case "terraform":
    case "hcl":
      return {
        lineComments: ["#", "//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "none",
        checkBrackets: true,
      };
    case "css":
    case "scss":
    case "less":
      return {
        lineComments: id === "css" ? [] : ["//"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
    case "sql":
      return {
        lineComments: ["--"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "string-multiline",
        doubleQuoteMultiline: true,
        backtickStrings: true,
        checkBrackets: true,
      };
    case "powershell":
      return {
        lineComments: ["#"],
        blockComment: ["<#", "#>"],
        backtickEscape: true,
        powershellHereStrings: true,
        singleQuoteMode: "string-multiline",
        doubleQuoteMultiline: true,
        checkBrackets: true,
      };
    case "shell":
    case "bash":
    case "zsh":
      return {
        lineComments: ["#"],
        hashCommentNeedsBoundary: true,
        singleQuoteMode: "raw-single-no-escape",
        doubleQuoteMultiline: true,
        backtickStrings: true,
        checkBrackets: true,
      };
    case "ruby":
      return {
        lineComments: ["#"],
        blockComment: ["=begin", "=end"],
        singleQuoteMode: "string-multiline",
        doubleQuoteMultiline: true,
        checkBrackets: true,
      };
    case "elixir":
    case "r":
    case "julia":
    case "nim":
    case "nix":
    case "perl":
    case "cmake":
    case "makefile":
    case "dockerfile":
    case "graphql":
      return {
        lineComments: ["#"],
        blockComment: id === "julia" ? ["#=", "=#"] : id === "nix" ? ["/*", "*/"] : id === "nim" ? ["#[", "]#"] : undefined,
        nestedBlockComments: id === "nim" || id === "julia",
        singleQuoteMode: id === "elixir" || id === "nix" ? "char" : id === "nim" ? "char" : "string-multiline",
        doubleQuoteMultiline: true,
        tripleQuotes: id === "elixir" || id === "julia" || id === "nim",
        checkBrackets: true,
      };
    case "gdscript":
      return {
        lineComments: ["#"],
        singleQuoteMode: "string-single",
        tripleQuotes: true,
        checkBrackets: true,
        polyglotHints: "gdscript",
      };
    case "haskell":
      return {
        lineComments: ["--"],
        blockComment: ["{-", "-}"],
        nestedBlockComments: true,
        singleQuoteMode: "char",
        checkBrackets: true,
      };
    case "ocaml":
    case "fsharp":
      return {
        lineComments: id === "fsharp" ? ["//"] : [],
        blockComment: ["(*", "*)"],
        nestedBlockComments: true,
        singleQuoteMode: "char",
        tripleQuotes: id === "fsharp",
        checkBrackets: true,
      };
    case "clojure":
    case "scheme":
      return {
        lineComments: [";"],
        singleQuoteMode: "none",
        doubleQuoteMultiline: true,
        checkBrackets: true,
      };
    case "erlang":
      return {
        lineComments: ["%"],
        singleQuoteMode: "string-single",
        doubleQuoteMultiline: true,
        checkBrackets: true,
      };
    case "assembly":
      return {
        lineComments: [";"],
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
    case "autohotkey":
      return {
        lineComments: [";"],
        blockComment: ["/*", "*/"],
        backtickEscape: true,
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
    case "ini":
      return {
        lineComments: [";", "#"],
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
    default:
      if (!custom?.profile || custom.profile === "none") return null;
      return rulesFromCustomProfile(custom);
  }
}

function rulesFromCustomProfile(custom: CustomSyntaxSpec): ScannerRules | null {
  const lineComments = custom.lineComment ? [custom.lineComment] : [];
  switch (custom.profile) {
    case "c-like":
      return {
        lineComments: lineComments.length ? lineComments : ["//"],
        blockComment: custom.blockComment || ["/*", "*/"],
        nestedBlockComments: custom.nestedBlockComments,
        singleQuoteMode: "char",
        checkBrackets: true,
      };
    case "python-like":
    case "hash-script":
      return {
        lineComments: lineComments.length ? lineComments : ["#"],
        blockComment: custom.blockComment,
        nestedBlockComments: custom.nestedBlockComments,
        singleQuoteMode: "string-single",
        tripleQuotes: custom.profile === "python-like",
        checkBrackets: true,
      };
    case "lua-like":
      return {
        lineComments: lineComments.length ? lineComments : ["--"],
        blockComment: custom.blockComment,
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
    case "ruby-like":
    case "elixir-like":
      return {
        lineComments: lineComments.length ? lineComments : ["#"],
        blockComment: custom.blockComment,
        singleQuoteMode: "string-multiline",
        doubleQuoteMultiline: true,
        tripleQuotes: custom.profile === "elixir-like",
        checkBrackets: true,
      };
    case "shell":
      return rulesForLanguage("shell");
    case "powershell":
      return rulesForLanguage("powershell");
    case "lisp":
      return rulesForLanguage("clojure");
    case "ml":
      return rulesForLanguage("haskell");
    case "sql":
      return rulesForLanguage("sql");
    case "hcl":
      return rulesForLanguage("terraform");
    case "assembly":
      return rulesForLanguage("assembly");
    case "autohotkey":
      return rulesForLanguage("autohotkey");
    default:
      if (lineComments.length || custom.blockComment) {
        return {
          lineComments,
          blockComment: custom.blockComment,
          nestedBlockComments: custom.nestedBlockComments,
          singleQuoteMode: "string-single",
          checkBrackets: true,
        };
      }
      return {
        lineComments: ["//", "#"],
        blockComment: ["/*", "*/"],
        singleQuoteMode: "string-single",
        checkBrackets: true,
      };
  }
}

function scanMarkupProblems(source: string, isHtml: boolean): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  const text = String(source || "");
  const stack: Array<{ name: string; line: number; column: number }> = [];
  let line = 1;
  let column = 1;

  const advanceBy = (slice: string) => {
    for (let i = 0; i < slice.length; i += 1) {
      if (slice[i] === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
  };

  let index = 0;
  while (index < text.length) {
    if (text.startsWith("<!--", index)) {
      const end = text.indexOf("-->", index + 4);
      if (end < 0) {
        problems.push({
          line,
          column,
          length: 4,
          kind: "unterminated-comment",
          message: "HTML/XML-Kommentar „<!--“ wird nicht mit „-->“ geschlossen.",
          severity: "error",
        });
        break;
      }
      advanceBy(text.slice(index, end + 3));
      index = end + 3;
      continue;
    }

    if (text.startsWith("<![CDATA[", index)) {
      const end = text.indexOf("]]>", index + 9);
      if (end < 0) {
        problems.push({
          line,
          column,
          length: 9,
          kind: "unterminated-comment",
          message: "CDATA-Abschnitt wird nicht mit „]]>“ geschlossen.",
          severity: "error",
        });
        break;
      }
      advanceBy(text.slice(index, end + 3));
      index = end + 3;
      continue;
    }

    if (text.startsWith("<?", index)) {
      const end = text.indexOf("?>", index + 2);
      if (end < 0) break;
      advanceBy(text.slice(index, end + 2));
      index = end + 2;
      continue;
    }

    if (text[index] === "<") {
      if (/^<![A-Za-z]/.test(text.slice(index))) {
        const end = text.indexOf(">", index + 2);
        if (end < 0) break;
        advanceBy(text.slice(index, end + 1));
        index = end + 1;
        continue;
      }

      const tagMatch = /^<(\/)?([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/)?>/.exec(text.slice(index));
      if (tagMatch) {
        const [fullTag, closing, rawName, , selfClosing] = tagMatch;
        const name = isHtml ? rawName.toLowerCase() : rawName;
        const tagLine = line;
        const tagColumn = column;

        if (!closing && !selfClosing && (!isHtml || !VOID_HTML_TAGS.has(name))) {
          stack.push({ name, line: tagLine, column: tagColumn });
          advanceBy(fullTag);
          index += fullTag.length;

          if (isHtml && (name === "script" || name === "style" || name === "textarea" || name === "title")) {
            const closeRe = new RegExp(`<\\/${name}\\s*>`, "i");
            const closeHit = closeRe.exec(text.slice(index));
            if (closeHit) {
              advanceBy(text.slice(index, index + closeHit.index + closeHit[0].length));
              index += closeHit.index + closeHit[0].length;
              stack.pop();
            }
          }
          continue;
        }

        if (closing) {
          if (isHtml && VOID_HTML_TAGS.has(name)) {
            advanceBy(fullTag);
            index += fullTag.length;
            continue;
          }
          const open = stack.pop();
          if (!open) {
            problems.push({
              line: tagLine,
              column: tagColumn,
              length: fullTag.length,
              kind: "unexpected-tag",
              message: `Schließendes </${rawName}> ohne passendes öffnendes Tag.`,
              severity: "error",
            });
          } else if (open.name !== name) {
            problems.push({
              line: tagLine,
              column: tagColumn,
              length: fullTag.length,
              kind: "mismatched-tag",
              message: `</${rawName}> passt nicht zum geöffneten <${open.name}> in Zeile ${open.line}.`,
              severity: "error",
            });
          }
        }

        advanceBy(fullTag);
        index += fullTag.length;
        continue;
      }
    }

    if (!isHtml && text[index] === "&") {
      if (!/^&(?:[a-zA-Z][\w.-]*|#\d+|#x[0-9a-fA-F]+);/.test(text.slice(index))) {
        problems.push({
          line,
          column,
          length: 1,
          kind: "invalid-syntax",
          message: "Ungeschütztes „&“ in XML — als „&amp;“ schreiben.",
          severity: "error",
        });
      }
    }

    advanceBy(text[index]);
    index += 1;
  }

  for (const open of stack) {
    problems.push({
      line: open.line,
      column: open.column,
      length: open.name.length + 2,
      kind: "unclosed-tag",
      message: `Tag <${open.name}> wird nie geschlossen.`,
      severity: "error",
    });
  }

  return problems.sort((a, b) => a.line - b.line || a.column - b.column);
}

function scanYamlProblems(source: string): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  const lines = String(source || "").split(/\r?\n/);
  const seen = new Map<string, number>();
  let inBlockScalar = false;
  let blockIndent = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    const lineNum = lineIdx + 1;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (inBlockScalar) {
      if (trimmed && indent <= blockIndent) inBlockScalar = false;
      else continue;
    }

    if (!trimmed || trimmed.startsWith("#")) continue;

    const tab = line.slice(0, indent).indexOf("\t");
    if (tab >= 0) {
      problems.push({
        line: lineNum,
        column: tab + 1,
        length: 1,
        kind: "invalid-syntax",
        message: "YAML erlaubt keine Tabs zur Einrückung; Leerzeichen verwenden.",
        severity: "error",
      });
    }

    const key = trimmed.match(/^(-\s*)?([^\s#"'[{][^:#]*):(\S)/);
    if (key && !/^https?$/i.test(key[2].trim())) {
      const col = line.indexOf(`:${key[3]}`);
      problems.push({
        line: lineNum,
        column: col >= 0 ? col + 1 : 1,
        length: 2,
        kind: "invalid-syntax",
        message: "Nach dem Doppelpunkt fehlt ein Leerzeichen.",
        severity: "error",
      });
    }

    const mappingKey = trimmed.match(/^([^\s#-][^:#]*):(?:\s|$)/);
    if (mappingKey) {
      const name = mappingKey[1].trim();
      const scope = `${indent}:${name}`;
      for (const existingKey of [...seen.keys()]) {
        if (Number(existingKey.split(":")[0]) > indent) seen.delete(existingKey);
      }
      if (seen.has(scope)) {
        problems.push({
          line: lineNum,
          column: indent + 1,
          length: name.length,
          kind: "duplicate-key",
          message: `Schlüssel „${name}“ ist auf dieser Ebene bereits in Zeile ${seen.get(scope)} definiert.`,
          severity: "warning",
        });
      } else {
        seen.set(scope, lineNum);
      }
    }

    if (/[|>][-+]?\s*$/.test(trimmed)) {
      inBlockScalar = true;
      blockIndent = indent;
    }
  }

  return problems;
}

function scanTomlProblems(source: string): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  const text = String(source || "");
  const lines = text.split(/\r?\n/);
  let multilineQuote: '"""' | "'''" | null = null;
  let multilineLine = 1;
  let multilineCol = 1;
  let bracketDepth = 0;
  const seenTables = new Set<string>();
  let seenKeys = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNum = i + 1;
    const wasBracketDepth = bracketDepth;
    let col = 1;
    let cursor = 0;

    if (multilineQuote) {
      const end = raw.indexOf(multilineQuote);
      if (end >= 0) {
        multilineQuote = null;
        cursor = end + 3;
        col = cursor + 1;
      } else {
        continue;
      }
    }

    let lineCode = "";
    let inString: '"' | "'" | null = null;
    let stringStartCol = 1;

    while (cursor < raw.length) {
      const ch = raw[cursor];
      const next = raw[cursor + 1];
      if (inString) {
        if (inString === '"' && ch === "\\" && next !== undefined) {
          cursor += 2;
          col += 2;
          continue;
        }
        if (ch === inString) {
          inString = null;
        }
        cursor += 1;
        col += 1;
        continue;
      }
      if (ch === "#") break;
      if (raw.startsWith('"""', cursor) || raw.startsWith("'''", cursor)) {
        const delim = raw.slice(cursor, cursor + 3) as '"""' | "'''";
        const closeIdx = raw.indexOf(delim, cursor + 3);
        if (closeIdx >= 0) {
          cursor = closeIdx + 3;
          col = cursor + 1;
          lineCode += '""';
          continue;
        }
        multilineQuote = delim;
        multilineLine = lineNum;
        multilineCol = col;
        break;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        stringStartCol = col;
        lineCode += ch;
        cursor += 1;
        col += 1;
        continue;
      }
      if (ch === "[" || ch === "{" || ch === "(") bracketDepth += 1;
      else if (ch === "]" || ch === "}" || ch === ")") {
        bracketDepth -= 1;
        if (bracketDepth < 0) {
          problems.push({
            line: lineNum,
            column: col,
            length: 1,
            kind: "unexpected-bracket",
            message: `Unerwartete schließende Klammer „${ch}“ in TOML.`,
            severity: "error",
          });
          bracketDepth = 0;
        }
      }
      lineCode += ch;
      cursor += 1;
      col += 1;
    }

    if (inString) {
      problems.push({
        line: lineNum,
        column: stringStartCol,
        length: Math.max(1, raw.length - stringStartCol + 1),
        kind: "unterminated-string",
        message: "Zeichenkette in TOML wird vor dem Zeilenende nicht geschlossen.",
        severity: "error",
      });
    }

    const trimmed = lineCode.trim();
    const hadOpenBracket = bracketDepth > 0 || (wasBracketDepth > 0);
    if (!multilineQuote && !hadOpenBracket && trimmed) {
      if (trimmed.startsWith("[")) {
        seenKeys = new Set<string>();
        const isArrayTable = trimmed.startsWith("[[");
        const closed = isArrayTable ? /\[\[.+\]\]$/.test(trimmed) : /^\[.+\]$/.test(trimmed);
        if (!closed) {
          problems.push({
            line: lineNum,
            column: raw.indexOf("[") + 1,
            length: trimmed.length,
            kind: "invalid-syntax",
            message: "TOML-Tabellenkopf wird nicht geschlossen.",
            severity: "error",
          });
        } else if (!isArrayTable) {
          const tableName = trimmed.slice(1, -1).trim();
          if (tableName && seenTables.has(tableName)) {
            problems.push({
              line: lineNum,
              column: raw.indexOf("[") + 1,
              length: trimmed.length,
              kind: "duplicate-key",
              message: `TOML-Tabelle „[${tableName}]“ wurde bereits definiert.`,
              severity: "warning",
            });
          } else if (tableName) {
            seenTables.add(tableName);
          }
        }
      } else if (!trimmed.includes("=") && !trimmed.startsWith("]") && !trimmed.startsWith("}")) {
        problems.push({
          line: lineNum,
          column: raw.search(/\S/) + 1,
          length: trimmed.length,
          kind: "invalid-syntax",
          message: "Ungültige TOML-Zeile: Zuweisung „schlüssel = wert“ oder „[sektion]“ erwartet.",
          severity: "error",
        });
      } else if (trimmed.includes("=")) {
        const keyPart = trimmed.slice(0, trimmed.indexOf("=")).trim();
        if (keyPart) {
          if (seenKeys.has(keyPart)) {
            problems.push({
              line: lineNum,
              column: raw.search(/\S/) + 1,
              length: keyPart.length,
              kind: "duplicate-key",
              message: `Doppelter TOML-Schlüssel „${keyPart}“ in diesem Abschnitt.`,
              severity: "warning",
            });
          } else {
            seenKeys.add(keyPart);
          }
        }
      }
    }
  }

  if (multilineQuote) {
    problems.push({
      line: multilineLine,
      column: multilineCol,
      length: 3,
      kind: "unterminated-string",
      message: "Mehrzeilige TOML-Zeichenkette wird nicht geschlossen.",
      severity: "error",
    });
  }
  if (bracketDepth > 0) {
    problems.push({
      line: lines.length,
      column: Math.max(1, lines[lines.length - 1]?.length || 1),
      length: 1,
      kind: "unclosed-bracket",
      message: "Geöffnete Klammer in TOML wird nicht geschlossen.",
      severity: "error",
    });
  }

  return problems;
}

function scanLuaBlocks(cleanLines: string[], problems: SyntaxProblem[]): void {
  const stack: Array<{ kind: "function" | "if" | "loop" | "do" | "repeat"; line: number; column: number; awaitingDo?: boolean }> = [];

  for (let i = 0; i < cleanLines.length; i += 1) {
    const lineText = cleanLines[i];
    const lineNum = i + 1;
    const tokens = lineText.matchAll(/\b(function|if|elseif|else|for|while|do|repeat|until|end)\b/g);

    for (const match of tokens) {
      const kw = match[1];
      const col = (match.index ?? 0) + 1;
      const before = lineText.slice(0, match.index ?? 0);
      if (/\.\s*$/.test(before) || /:\s*$/.test(before)) continue;

      if (kw === "function") {
        stack.push({ kind: "function", line: lineNum, column: col });
      } else if (kw === "if") {
        stack.push({ kind: "if", line: lineNum, column: col });
      } else if (kw === "for" || kw === "while") {
        stack.push({ kind: "loop", line: lineNum, column: col, awaitingDo: true });
      } else if (kw === "do") {
        const top = stack[stack.length - 1];
        if (top?.kind === "loop" && top.awaitingDo) {
          top.awaitingDo = false;
        } else {
          stack.push({ kind: "do", line: lineNum, column: col });
        }
      } else if (kw === "repeat") {
        stack.push({ kind: "repeat", line: lineNum, column: col });
      } else if (kw === "until") {
        const top = stack[stack.length - 1];
        if (!top || top.kind !== "repeat") {
          problems.push({
            line: lineNum,
            column: col,
            length: 5,
            kind: "unexpected-block",
            message: "„until“ ohne passendes „repeat“.",
            severity: "error",
          });
        } else {
          stack.pop();
        }
      } else if (kw === "end") {
        const top = stack[stack.length - 1];
        if (!top || top.kind === "repeat") {
          problems.push({
            line: lineNum,
            column: col,
            length: 3,
            kind: "unexpected-block",
            message: "„end“ ohne passenden geöffneten Block.",
            severity: "error",
          });
        } else {
          stack.pop();
        }
      }
    }
  }

  for (const open of stack) {
    const expected = open.kind === "repeat" ? "until" : "end";
    problems.push({
      line: open.line,
      column: open.column,
      length: open.kind.length,
      kind: "unclosed-block",
      message: `Block ab Zeile ${open.line} wird nie mit „${expected}“ geschlossen.`,
      severity: "error",
    });
  }
}

function scanRubyElixirBlocks(cleanLines: string[], languageId: string, problems: SyntaxProblem[]): void {
  const stack: Array<{ kw: string; line: number; column: number }> = [];
  for (let i = 0; i < cleanLines.length; i += 1) {
    const raw = cleanLines[i];
    const lineNum = i + 1;
    for (const seg of raw.split(";")) {
      const trimmed = seg.trimStart();
      if (!trimmed) continue;
      const col = (seg.length - trimmed.length) + 1;
      if (/^end\b/.test(trimmed)) {
        const top = stack.pop();
        if (!top) {
          problems.push({
            line: lineNum,
            column: col,
            length: 3,
            kind: "unexpected-block",
            message: "„end“ ohne passenden geöffneten Block.",
            severity: "error",
          });
        }
        continue;
      }
      if (languageId === "elixir") {
        if (/\bdo\s*$/.test(trimmed)) {
          stack.push({ kw: "do", line: lineNum, column: col });
        }
        continue;
      }
      if (languageId === "julia") {
        const jMatch = trimmed.match(/^(function|macro|mutable\s+struct|struct|module|baremodule|if|for|while|begin|try|let|quote)\b/);
        if (jMatch) {
          stack.push({ kw: jMatch[1], line: lineNum, column: col });
          continue;
        }
        if (/\bdo(?:\s+\S.*)?$/.test(trimmed)) {
          stack.push({ kw: "do", line: lineNum, column: col });
        }
        continue;
      }
      // Ruby: statement-initial opener, `= if/case/begin`, or trailing `do`
      const rMatch = trimmed.match(/^(?:[A-Za-z_@][\w]*\s*=\s*)?(def|class|module|begin|case|for|while|until|if|unless)\b/);
      if (rMatch) {
        if ((rMatch[1] === "def" || rMatch[1] === "class") && /\bend\b\s*$/.test(trimmed)) continue;
        stack.push({ kw: rMatch[1], line: lineNum, column: col });
      } else if (/\bdo(?:\s*\|[^|]*\|)?\s*$/.test(trimmed)) {
        stack.push({ kw: "do", line: lineNum, column: col });
      }
    }
  }
  for (const open of stack) {
    problems.push({
      line: open.line,
      column: open.column,
      length: open.kw.length,
      kind: "unclosed-block",
      message: `„${open.kw}“-Block aus Zeile ${open.line} wird nie mit „end“ geschlossen.`,
      severity: "error",
    });
  }
}

function scanShellBlocks(cleanLines: string[], problems: SyntaxProblem[]): void {
  const stack: Array<{ kw: string; expected: string; line: number; column: number }> = [];

  for (let i = 0; i < cleanLines.length; i += 1) {
    const raw = cleanLines[i];
    const lineNum = i + 1;
    const segments = raw.split(/;|\||&&/);
    let offset = 0;

    for (const seg of segments) {
      const trimmed = seg.trimStart();
      const col = offset + (seg.length - trimmed.length) + 1;
      offset += seg.length + 1;
      if (!trimmed) continue;

      const head = trimmed.match(/^(if|elif|else|fi|case|esac|for|while|until|done)\b/);
      if (!head) {
        const trailingThen = trimmed.match(/\bthen\b\s*$/);
        if (trailingThen) continue;
        continue;
      }
      const kw = head[1];

      if (kw === "if") stack.push({ kw: "if", expected: "fi", line: lineNum, column: col });
      else if (kw === "case") stack.push({ kw: "case", expected: "esac", line: lineNum, column: col });
      else if (kw === "for" || kw === "while" || kw === "until") {
        stack.push({ kw, expected: "done", line: lineNum, column: col });
      } else if (kw === "fi") {
        const top = stack.pop();
        if (!top || top.expected !== "fi") {
          problems.push({
            line: lineNum,
            column: col,
            length: 2,
            kind: "unexpected-block",
            message: top
              ? `„fi“ schließt „${top.kw}“ aus Zeile ${top.line} nicht (erwartet „${top.expected}“).`
              : "„fi“ ohne passendes „if“.",
            severity: "error",
          });
        }
      } else if (kw === "esac") {
        const top = stack.pop();
        if (!top || top.expected !== "esac") {
          problems.push({
            line: lineNum,
            column: col,
            length: 4,
            kind: "unexpected-block",
            message: top
              ? `„esac“ schließt „${top.kw}“ aus Zeile ${top.line} nicht (erwartet „${top.expected}“).`
              : "„esac“ ohne passendes „case“.",
            severity: "error",
          });
        }
      } else if (kw === "done") {
        const top = stack.pop();
        if (!top || top.expected !== "done") {
          problems.push({
            line: lineNum,
            column: col,
            length: 4,
            kind: "unexpected-block",
            message: top
              ? `„done“ schließt „${top.kw}“ aus Zeile ${top.line} nicht (erwartet „${top.expected}“).`
              : "„done“ ohne passendes „for“, „while“ oder „until“.",
            severity: "error",
          });
        }
      }
    }
  }

  for (const open of stack) {
    problems.push({
      line: open.line,
      column: open.column,
      length: open.kw.length,
      kind: "unclosed-block",
      message: `„${open.kw}“ aus Zeile ${open.line} wird nie mit „${open.expected}“ geschlossen.`,
      severity: "error",
    });
  }
}

function scanGdscriptIndentation(cleanLines: string[], rawLines: string[], problems: SyntaxProblem[]): void {
  const indentStack: number[] = [0];
  let expectIndent: { line: number; keyword: string } | null = null;
  const headerRe = /^(?:static\s+func|func|class_name|class|if|elif|else|for|while|match)\b/;

  for (let i = 0; i < cleanLines.length; i += 1) {
    const clean = cleanLines[i];
    const raw = rawLines[i] || "";
    const trimmed = clean.trim();
    if (!trimmed) continue;

    const lineNum = i + 1;
    let indent = 0;
    for (const ch of raw) {
      if (ch === " ") indent += 1;
      else if (ch === "\t") indent += 4;
      else break;
    }

    if (/^else\s+if\b/.test(trimmed)) {
      problems.push({
        line: lineNum,
        column: raw.indexOf("else") + 1,
        length: 7,
        kind: "polyglot-syntax",
        message: "In GDScript heißt es „elif“, nicht „else if“.",
        severity: "error",
      });
    }

    if (expectIndent) {
      if (indent <= indentStack[indentStack.length - 1]) {
        problems.push({
          line: lineNum,
          column: 1,
          length: Math.max(1, indent || 1),
          kind: "invalid-syntax",
          message: `Einrückung nach „${expectIndent.keyword}“ in Zeile ${expectIndent.line} erwartet.`,
          severity: "error",
        });
      } else {
        indentStack.push(indent);
      }
      expectIndent = null;
    } else if (indent < indentStack[indentStack.length - 1]) {
      const idx = indentStack.lastIndexOf(indent);
      if (idx === -1) {
        problems.push({
          line: lineNum,
          column: 1,
          length: Math.max(1, indent),
          kind: "invalid-syntax",
          message: "Einrückung passt zu keiner übergeordneten Ebene.",
          severity: "error",
        });
      } else {
        indentStack.length = idx + 1;
      }
    }

    if (headerRe.test(trimmed)) {
      const kw = trimmed.match(headerRe)![0];
      if (kw === "class_name") continue;
      if (trimmed.endsWith(":")) {
        expectIndent = { line: lineNum, keyword: kw };
      } else if (!trimmed.includes(":")) {
        problems.push({
          line: lineNum,
          column: Math.max(1, raw.trimEnd().length),
          length: 1,
          kind: "invalid-syntax",
          message: `Doppelpunkt „:“ am Ende der „${kw}“-Anweisung erwartet.`,
          severity: "error",
        });
      }
    }
  }
}

function scanLanguageRules(
  languageId: string,
  source: string,
  rules: ScannerRules,
): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  const text = String(source || "");
  const bracketStack: Array<{ char: string; line: number; column: number }> = [];
  const preprocStack: Array<{ line: number; column: number; kind: string }> = [];
  const codeChars: string[] = [];

  let line = 1;
  let column = 1;
  let state:
    | "code"
    | "html-outside-php"
    | "line-comment"
    | "block-comment"
    | "string-double"
    | "string-single"
    | "triple-double"
    | "triple-single"
    | "backtick"
    | "rust-raw"
    | "cpp-raw"
    | "csharp-verbatim"
    | "lua-long"
    | "ps-here"
    | "heredoc" = rules.phpTags ? "html-outside-php" : "code";

  let blockDepth = 0;
  let openedAtLine = 1;
  let openedAtColumn = 1;
  let rustHashCount = 0;
  let cppRawDelimiter = "";
  let luaEqualsCount = 0;
  let luaLongIsComment = false;
  let psHereEnd = "";
  let pendingHeredoc: { marker: string; stripTabs: boolean; line: number; column: number } | null = null;
  let activeHeredoc: { marker: string; stripTabs: boolean; line: number; column: number } | null = null;

  const advance = (ch: string) => {
    codeChars.push(state === "code" ? ch : ch === "\n" ? "\n" : " ");
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  };

  const escapeChar = rules.backtickEscape ? "`" : "\\";
  const isShell = languageId === "shell" || languageId === "bash" || languageId === "zsh";
  const supportsHeredoc = isShell || languageId === "terraform" || languageId === "hcl";

  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    const next = text[index + 1];
    const next2 = text[index + 2];

    if (state === "heredoc" && activeHeredoc) {
      if (column === 1) {
        const lineEnd = text.indexOf("\n", index);
        const lineContent = (lineEnd < 0 ? text.slice(index) : text.slice(index, lineEnd)).replace(/\r$/, "");
        const candidate = activeHeredoc.stripTabs ? lineContent.replace(/^\t+/, "") : lineContent;
        if (candidate === activeHeredoc.marker) {
          for (let k = 0; k < lineContent.length; k += 1) advance(text[index + k]);
          index += Math.max(0, lineContent.length - 1);
          activeHeredoc = null;
          state = "code";
          continue;
        }
      }
      advance(ch);
      continue;
    }

    if (state === "html-outside-php") {
      if (text.startsWith("<?php", index) || text.startsWith("<?=", index) || (text.startsWith("<?", index) && !text.startsWith("<?xml", index))) {
        const len = text.startsWith("<?php", index) ? 5 : text.startsWith("<?=", index) ? 3 : 2;
        for (let k = 0; k < len; k += 1) advance(text[index + k]);
        state = "code";
        index += len - 1;
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "line-comment") {
      if (ch === "\n") {
        if (pendingHeredoc) {
          activeHeredoc = pendingHeredoc;
          pendingHeredoc = null;
          advance(ch);
          state = "heredoc";
          continue;
        }
        state = "code";
      }
      advance(ch);
      continue;
    }

    if (state === "block-comment") {
      if (rules.blockComment) {
        const [openSeq, closeSeq] = rules.blockComment;
        if (rules.nestedBlockComments && text.startsWith(openSeq, index)) {
          blockDepth += 1;
          for (let k = 0; k < openSeq.length; k += 1) advance(text[index + k]);
          index += openSeq.length - 1;
          continue;
        }
        if (text.startsWith(closeSeq, index)) {
          blockDepth = Math.max(0, blockDepth - 1);
          for (let k = 0; k < closeSeq.length; k += 1) advance(text[index + k]);
          index += closeSeq.length - 1;
          if (blockDepth === 0) state = "code";
          continue;
        }
      }
      advance(ch);
      continue;
    }

    if (state === "lua-long") {
      const closing = `]${"=".repeat(luaEqualsCount)}]`;
      if (text.startsWith(closing, index)) {
        for (let k = 0; k < closing.length; k += 1) advance(text[index + k]);
        index += closing.length - 1;
        state = "code";
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "rust-raw") {
      const closing = `"${"#".repeat(rustHashCount)}`;
      if (text.startsWith(closing, index)) {
        for (let k = 0; k < closing.length; k += 1) advance(text[index + k]);
        index += closing.length - 1;
        state = "code";
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "cpp-raw") {
      const closing = `)${cppRawDelimiter}"`;
      if (text.startsWith(closing, index)) {
        for (let k = 0; k < closing.length; k += 1) advance(text[index + k]);
        index += closing.length - 1;
        state = "code";
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "csharp-verbatim") {
      if (ch === '"' && next === '"') {
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }
      if (ch === '"') state = "code";
      advance(ch);
      continue;
    }

    if (state === "ps-here") {
      if (column === 1 && text.startsWith(psHereEnd, index)) {
        advance(ch);
        advance(next!);
        index += 1;
        state = "code";
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "triple-double" || state === "triple-single") {
      const delim = state === "triple-double" ? '"""' : "'''";
      if (ch === escapeChar && next !== undefined) {
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }
      if (text.startsWith(delim, index)) {
        for (let k = 0; k < 3; k += 1) advance(text[index + k]);
        index += 2;
        state = "code";
        continue;
      }
      advance(ch);
      continue;
    }

    if (state === "backtick") {
      if (languageId === "shell" || languageId === "bash" || languageId === "zsh") {
        if (ch === "\\" && next !== undefined) {
          advance(ch);
          advance(next);
          index += 1;
          continue;
        }
      }
      if (ch === "`") state = "code";
      advance(ch);
      continue;
    }

    if (state === "string-double" || state === "string-single") {
      const quote = state === "string-double" ? '"' : "'";
      if (rules.singleQuoteMode !== "raw-single-no-escape" || state === "string-double") {
        if (ch === escapeChar) {
          advance(ch);
          if (next !== undefined) {
            advance(next);
            index += 1;
          }
          continue;
        }
      }
      if (languageId === "sql" && ch === quote && next === quote) {
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }
      const allowsMultiline = state === "string-double"
        ? Boolean(rules.doubleQuoteMultiline)
        : rules.singleQuoteMode === "string-multiline" || rules.singleQuoteMode === "raw-single-no-escape";

      if (ch === "\n" && !allowsMultiline) {
        problems.push({
          line: openedAtLine,
          column: openedAtColumn,
          length: Math.max(1, column - openedAtColumn),
          kind: state === "string-single" && rules.singleQuoteMode === "char" ? "unterminated-char" : "unterminated-string",
          message: state === "string-single" && rules.singleQuoteMode === "char"
            ? "Zeichenliteral wird nicht geschlossen."
            : "Zeichenkette wird vor dem Zeilenende nicht geschlossen.",
          severity: "error",
        });
        state = "code";
        advance(ch);
        continue;
      }
      if (ch === quote) state = "code";
      advance(ch);
      continue;
    }

    // state === "code"
    if (ch === "\n" && pendingHeredoc) {
      activeHeredoc = pendingHeredoc;
      pendingHeredoc = null;
      advance(ch);
      state = "heredoc";
      continue;
    }

    if (isShell && ch === "\\" && next !== undefined) {
      codeChars.push(" ");
      line += 0;
      column += 1;
      if (next === "\n") {
        codeChars.push("\n");
        line += 1;
        column = 1;
      } else {
        codeChars.push(" ");
        column += 1;
      }
      index += 1;
      continue;
    }

    if (supportsHeredoc && ch === "<" && next === "<" && next2 !== "<" && !pendingHeredoc) {
      const hdMatch = /^<<(-?)[ \t]*['"]?([A-Za-z_][A-Za-z0-9_-]*)['"]?/.exec(text.slice(index));
      if (hdMatch) {
        pendingHeredoc = { marker: hdMatch[2], stripTabs: hdMatch[1] === "-", line, column };
        for (let k = 0; k < hdMatch[0].length; k += 1) advance(text[index + k]);
        index += hdMatch[0].length - 1;
        continue;
      }
    }

    if (rules.phpTags && ch === "?" && next === ">") {
      advance(ch);
      advance(next);
      index += 1;
      state = "html-outside-php";
      continue;
    }

    // Check Zig multiline string lines: `\\...`
    if (rules.zigMultilineStrings && ch === "\\" && next === "\\") {
      state = "line-comment";
      advance(ch);
      advance(next);
      index += 1;
      continue;
    }

    // Lua long comment `--[[` / `--[=[` and long string `[[` / `[=[`
    if (rules.luaLongBrackets) {
      if (ch === "-" && next === "-" && text[index + 2] === "[") {
        const eqMatch = /^--\[(=*)\[/.exec(text.slice(index));
        if (eqMatch) {
          luaEqualsCount = eqMatch[1].length;
          luaLongIsComment = true;
          openedAtLine = line;
          openedAtColumn = column;
          for (let k = 0; k < eqMatch[0].length; k += 1) advance(text[index + k]);
          index += eqMatch[0].length - 1;
          state = "lua-long";
          continue;
        }
      }
      if (ch === "[") {
        const eqMatch = /^\[(=*)\[/.exec(text.slice(index));
        if (eqMatch) {
          luaEqualsCount = eqMatch[1].length;
          luaLongIsComment = false;
          openedAtLine = line;
          openedAtColumn = column;
          for (let k = 0; k < eqMatch[0].length; k += 1) advance(text[index + k]);
          index += eqMatch[0].length - 1;
          state = "lua-long";
          continue;
        }
      }
    }

    // Line comments
    let matchedLineComment = false;
    for (const prefix of rules.lineComments) {
      if (!text.startsWith(prefix, index)) continue;
      if (prefix === "#" && rules.hashCommentNeedsBoundary) {
        const prev = index > 0 ? text[index - 1] : "\n";
        if (!/[\s;|&(]/.test(prev)) continue;
      }
      if (prefix === "#" && (languageId === "c" || languageId === "cpp" || languageId === "objective-c" || languageId === "objective-cpp" || languageId === "csharp")) {
        continue;
      }
      state = "line-comment";
      for (let k = 0; k < prefix.length; k += 1) advance(text[index + k]);
      index += prefix.length - 1;
      matchedLineComment = true;
      break;
    }
    if (matchedLineComment) continue;

    // Block comments
    if (rules.blockComment) {
      const [openSeq] = rules.blockComment;
      const rubyBoundaryOk = openSeq !== "=begin" || column === 1;
      if (rubyBoundaryOk && text.startsWith(openSeq, index)) {
        state = "block-comment";
        blockDepth = 1;
        openedAtLine = line;
        openedAtColumn = column;
        for (let k = 0; k < openSeq.length; k += 1) advance(text[index + k]);
        index += openSeq.length - 1;
        continue;
      }
    }

    // C / C++ / C# preprocessor directives
    if (rules.checkPreprocessor && ch === "#" && column === 1 + (text.slice(index - column + 1, index).match(/^[ \t]*/)?.[0].length || 0)) {
      const directive = /^#\s*(ifdef|ifndef|if|elif|else|endif|region|endregion)\b/.exec(text.slice(index));
      if (directive) {
        const kw = directive[1];
        if (kw === "if" || kw === "ifdef" || kw === "ifndef" || kw === "region") {
          preprocStack.push({ line, column, kind: kw });
        } else if (kw === "endif" || kw === "endregion") {
          const expectedOpen = kw === "endregion" ? ["region"] : ["if", "ifdef", "ifndef"];
          const top = preprocStack.pop();
          if (!top || !expectedOpen.includes(top.kind)) {
            problems.push({
              line,
              column,
              length: directive[0].length,
              kind: "unexpected-block",
              message: `Präprozessor-Direktive „#${kw}“ ohne passendes „#${expectedOpen[0]}“.`,
              severity: "error",
            });
          }
        }
      }
    }

    // PowerShell here-strings @"..."@ / @'...'@
    if (rules.powershellHereStrings && ch === "@" && (next === '"' || next === "'") && /[\r\n]/.test(text[index + 2] || "")) {
      psHereEnd = `${next}@`;
      openedAtLine = line;
      openedAtColumn = column;
      advance(ch);
      advance(next);
      index += 1;
      state = "ps-here";
      continue;
    }

    // Rust raw strings: r"...", r#"..."#, br#"..."#, cr#"..."#
    if (rules.rustRawStrings && (ch === "r" || ((ch === "b" || ch === "c") && next === "r"))) {
      const prev = index > 0 ? text[index - 1] : "";
      if (!/[A-Za-z0-9_]/.test(prev)) {
        const rawMatch = /^(?:[bc]?r)(#*)"/.exec(text.slice(index));
        if (rawMatch) {
          rustHashCount = rawMatch[1].length;
          openedAtLine = line;
          openedAtColumn = column;
          for (let k = 0; k < rawMatch[0].length; k += 1) advance(text[index + k]);
          index += rawMatch[0].length - 1;
          state = "rust-raw";
          continue;
        }
      }
    }

    // C++ raw strings: R"delim(...)delim"
    if (rules.cppRawStrings && ch === "R" && next === '"') {
      const prev = index > 0 ? text[index - 1] : "";
      if (!/[A-Za-z0-9_]/.test(prev)) {
        const rawMatch = /^R"([^\s()\\]{0,16})\(/.exec(text.slice(index));
        if (rawMatch) {
          cppRawDelimiter = rawMatch[1];
          openedAtLine = line;
          openedAtColumn = column;
          for (let k = 0; k < rawMatch[0].length; k += 1) advance(text[index + k]);
          index += rawMatch[0].length - 1;
          state = "cpp-raw";
          continue;
        }
      }
    }

    // C# verbatim @"..."
    if (rules.csharpVerbatim && ch === "@" && next === '"') {
      openedAtLine = line;
      openedAtColumn = column;
      advance(ch);
      advance(next);
      index += 1;
      state = "csharp-verbatim";
      continue;
    }

    // Triple-quoted strings
    if (rules.tripleQuotes && ((ch === '"' && next === '"' && next2 === '"') || (ch === "'" && next === "'" && next2 === "'"))) {
      openedAtLine = line;
      openedAtColumn = column;
      state = ch === '"' ? "triple-double" : "triple-single";
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }

    // Double quotes
    if (ch === '"') {
      openedAtLine = line;
      openedAtColumn = column;
      state = "string-double";
      advance(ch);
      continue;
    }

    // Single quotes / char literals / Rust lifetimes
    if (ch === "'" && rules.singleQuoteMode !== "none") {
      if (rules.singleQuoteMode === "rust-char-or-lifetime") {
        // Rust lifetime `'a`, `'static`, `'_` vs char literal `'x'`, `'\n'`, `'\u{1234}'`
        if (next === "\\") {
          openedAtLine = line;
          openedAtColumn = column;
          state = "string-single";
          advance(ch);
          continue;
        }
        const closedChar = /^'[^'\\\n]'/.exec(text.slice(index));
        if (closedChar) {
          for (let k = 0; k < closedChar[0].length; k += 1) advance(text[index + k]);
          index += closedChar[0].length - 1;
          continue;
        }
        const lifetime = /^'[A-Za-z_]\w*/.exec(text.slice(index));
        if (lifetime) {
          for (let k = 0; k < lifetime[0].length; k += 1) advance(text[index + k]);
          index += lifetime[0].length - 1;
          continue;
        }
      }
      openedAtLine = line;
      openedAtColumn = column;
      state = "string-single";
      advance(ch);
      continue;
    }

    // Backtick strings
    if (rules.backtickStrings && ch === "`") {
      openedAtLine = line;
      openedAtColumn = column;
      state = "backtick";
      advance(ch);
      continue;
    }

    // Polyglot operator mistakes (`===`, `!==`)
    if (rules.disallowTripleEquals && (ch === "=" || ch === "!") && next === "=" && next2 === "=") {
      const op = `${ch}==`;
      problems.push({
        line,
        column,
        length: 3,
        kind: "polyglot-syntax",
        message: `In dieser Sprache gibt es keinen Operator „${op}“; verwende „${ch}=“.`,
        severity: "error",
      });
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }

    // Lua polyglot mistakes
    if (rules.polyglotHints === "lua") {
      if (ch === "!" && next === "=") {
        problems.push({
          line,
          column,
          length: 2,
          kind: "polyglot-syntax",
          message: "In Lua heißt ungleich „~=“, nicht „!=“.",
          severity: "error",
        });
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }
      if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
        problems.push({
          line,
          column,
          length: 2,
          kind: "polyglot-syntax",
          message: ch === "&" ? "Verwende in Lua „and“ statt „&&“." : "Verwende in Lua „or“ statt „||“.",
          severity: "error",
        });
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }
    }

    // Bracket tracking
    if (rules.checkBrackets) {
      if (bracketOpeners[ch]) {
        bracketStack.push({ char: ch, line, column });
        advance(ch);
        continue;
      }
      if (bracketClosers[ch]) {
        // In shell `case` patterns like `foo)`, allow unmatched `)` at top-level when preceded by pattern tokens
        const open = bracketStack[bracketStack.length - 1];
        if (!open && (languageId === "shell" || languageId === "bash" || languageId === "zsh") && ch === ")") {
          advance(ch);
          continue;
        }
        bracketStack.pop();
        if (!open) {
          problems.push({
            line,
            column,
            length: 1,
            kind: "unexpected-bracket",
            message: `„${ch}“ schließt eine ${bracketNames[bracketClosers[ch]]}, die nie geöffnet wurde.`,
            severity: "error",
          });
        } else if (bracketOpeners[open.char] !== ch) {
          problems.push({
            line,
            column,
            length: 1,
            kind: "mismatched-bracket",
            message: `„${ch}“ passt nicht zur ${bracketNames[open.char]} in Zeile ${open.line}.`,
            severity: "error",
          });
        }
        advance(ch);
        continue;
      }
    }

    advance(ch);
  }

  // EOF checks
  if (state === "block-comment") {
    const [openSeq, closeSeq] = rules.blockComment || ["/*", "*/"];
    problems.push({
      line: openedAtLine,
      column: openedAtColumn,
      length: openSeq.length,
      kind: "unterminated-comment",
      message: `Blockkommentar „${openSeq}“ wird nie mit „${closeSeq}“ geschlossen.`,
      severity: "error",
    });
  } else if (state === "heredoc" && activeHeredoc) {
    problems.push({
      line: activeHeredoc.line,
      column: activeHeredoc.column,
      length: activeHeredoc.marker.length + 2,
      kind: "unterminated-string",
      message: `Heredoc „${activeHeredoc.marker}“ wird nie geschlossen.`,
      severity: "error",
    });
  } else if (state === "lua-long") {
    problems.push({
      line: openedAtLine,
      column: openedAtColumn,
      length: 2,
      kind: luaLongIsComment ? "unterminated-comment" : "unterminated-string",
      message: luaLongIsComment
        ? "Mehrzeiliger Lua-Kommentar wird nie geschlossen."
        : "Mehrzeilige Lua-Zeichenkette wird nie geschlossen.",
      severity: "error",
    });
  } else if (
    state === "string-double" || state === "string-single" || state === "triple-double" ||
    state === "triple-single" || state === "backtick" || state === "rust-raw" ||
    state === "cpp-raw" || state === "csharp-verbatim" || state === "ps-here"
  ) {
    const isChar = state === "string-single" && (rules.singleQuoteMode === "char" || rules.singleQuoteMode === "rust-char-or-lifetime");
    problems.push({
      line: openedAtLine,
      column: openedAtColumn,
      length: 1,
      kind: isChar ? "unterminated-char" : "unterminated-string",
      message: isChar ? "Zeichenliteral wird nicht geschlossen." : "Zeichenkette wird nicht geschlossen.",
      severity: "error",
    });
  }

  for (const open of bracketStack) {
    problems.push({
      line: open.line,
      column: open.column,
      length: 1,
      kind: "unclosed-bracket",
      message: `${bracketNames[open.char]} „${open.char}“ wird nie geschlossen.`,
      severity: "error",
    });
  }

  for (const pre of preprocStack) {
    const closer = pre.kind === "region" ? "#endregion" : "#endif";
    problems.push({
      line: pre.line,
      column: pre.column,
      length: pre.kind.length + 1,
      kind: "unclosed-block",
      message: `Präprozessor-Block „#${pre.kind}“ wird nie mit „${closer}“ geschlossen.`,
      severity: "error",
    });
  }

  // Secondary line-level checks on clean code (strings/comments stripped)
  const cleanText = codeChars.join("");
  const cleanLines = cleanText.split(/\r?\n/);
  const rawLines = text.split(/\r?\n/);

  if (languageId === "lua") {
    scanLuaBlocks(cleanLines, problems);
  } else if (languageId === "ruby" || languageId === "elixir" || languageId === "julia") {
    scanRubyElixirBlocks(cleanLines, languageId, problems);
  } else if (languageId === "shell" || languageId === "bash" || languageId === "zsh") {
    scanShellBlocks(cleanLines, problems);
  } else if (languageId === "gdscript") {
    scanGdscriptIndentation(cleanLines, rawLines, problems);
  }

  // Unambiguous polyglot keyword checks
  if (rules.polyglotHints) {
    for (let i = 0; i < cleanLines.length; i += 1) {
      const lineNum = i + 1;
      const trimmed = cleanLines[i].trim();
      if (!trimmed) continue;
      const raw = rawLines[i] || "";

      if (rules.polyglotHints === "rust") {
        if (/^(?:pub\s+)?(?:def|func)\s+[A-Za-z_]\w*\s*\(/.test(trimmed)) {
          const kw = /\b(def|func)\b/.exec(trimmed)![1];
          problems.push({
            line: lineNum,
            column: Math.max(1, raw.indexOf(kw) + 1),
            length: kw.length,
            kind: "polyglot-syntax",
            message: `In Rust werden Funktionen mit „fn“ deklariert, nicht mit „${kw}“.`,
            severity: "error",
          });
        }
      } else if (rules.polyglotHints === "go") {
        if (/^(?:def|fn)\s+[A-Za-z_]\w*\s*\(/.test(trimmed)) {
          const kw = /\b(def|fn)\b/.exec(trimmed)![1];
          problems.push({
            line: lineNum,
            column: Math.max(1, raw.indexOf(kw) + 1),
            length: kw.length,
            kind: "polyglot-syntax",
            message: `In Go werden Funktionen mit „func“ deklariert, nicht mit „${kw}“.`,
            severity: "error",
          });
        }
        if (/^while\b[\s(]/.test(trimmed)) {
          problems.push({
            line: lineNum,
            column: Math.max(1, raw.indexOf("while") + 1),
            length: 5,
            kind: "polyglot-syntax",
            message: "In Go gibt es kein „while“; verwende stattdessen „for“.",
            severity: "error",
          });
        }
      } else if (rules.polyglotHints === "kotlin") {
        if (/^(?:public\s+|private\s+|internal\s+)?(?:def|func)\s+[A-Za-z_]\w*\s*\(/.test(trimmed)) {
          const kw = /\b(def|func)\b/.exec(trimmed)![1];
          problems.push({
            line: lineNum,
            column: Math.max(1, raw.indexOf(kw) + 1),
            length: kw.length,
            kind: "polyglot-syntax",
            message: `In Kotlin werden Funktionen mit „fun“ deklariert, nicht mit „${kw}“.`,
            severity: "error",
          });
        }
      } else if (rules.polyglotHints === "php") {
        if (/^(?:\}\s*)?elif\b/.test(trimmed)) {
          problems.push({
            line: lineNum,
            column: Math.max(1, raw.indexOf("elif") + 1),
            length: 4,
            kind: "polyglot-syntax",
            message: "In PHP heißt es „elseif“ oder „else if“, nicht „elif“.",
            severity: "error",
          });
        }
      }
    }
  }

  return problems.sort((a, b) => a.line - b.line || a.column - b.column);
}

/**
 * Runs instant structural and language-specific syntax checking for any polyglot,
 * markup, configuration, or custom user-defined language.
 */
export function findPolyglotSyntaxProblems(
  languageId: string,
  source: string,
  customSpec?: CustomSyntaxSpec,
): SyntaxProblem[] {
  const id = String(languageId || "").toLowerCase();
  const profile = customSpec?.profile;

  if (id === "html" || id === "svelte" || id === "vue" || profile === "html") {
    return scanMarkupProblems(source, true);
  }
  if (id === "xml" || id === "svg" || profile === "markup") {
    return scanMarkupProblems(source, false);
  }
  if (id === "yaml" || id === "yml") {
    return scanYamlProblems(source);
  }
  if (id === "toml") {
    return scanTomlProblems(source);
  }

  const rules = rulesForLanguage(id, customSpec);
  if (!rules) return [];
  return scanLanguageRules(id, source, rules);
}

export { positionAt as syntaxPositionAt };
