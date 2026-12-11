import { pythonLogicalLines, pythonHeaderColon } from "./python-logical-lines";

/**
 * An immediate structural check for Python sources.
 *
 * Pyright LSP provides full type and semantic diagnostics, but it takes time
 * to initialize and analyze on startup. This scanner provides zero-latency
 * feedback for syntax errors, indentation errors, missing colons, unclosed
 * quotes/brackets, and common polyglot typos directly as the user types.
 */

export type PythonProblemKind =
  | "unclosed-bracket"
  | "unexpected-bracket"
  | "mismatched-bracket"
  | "unterminated-string"
  | "unterminated-fstring"
  | "fstring-empty-expression"
  | "expected-indent"
  | "unindent-mismatch"
  | "unexpected-indent"
  | "missing-colon"
  | "invalid-syntax"
  | "invalid-assignment"
  | "scope-error"
  | "polyglot-syntax";

export interface PythonSyntaxProblem {
  line: number;
  column: number;
  length: number;
  kind: PythonProblemKind;
  message: string;
  severity?: "error" | "warning";
}

const bracketOpeners: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const bracketClosers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const bracketNames: Record<string, string> = {
  "(": "runde Klammer",
  "[": "eckige Klammer",
  "{": "geschweifte Klammer",
};

/** Keywords that introduce a block and must end with `:` */
const COMPOUND_HEADER_PATTERN =
  /^(?:async\s+def\b|def\b|class\b|if\b|elif\b|else\b|for\b|async\s+for\b|while\b|try\b|except\b|finally\b|with\b|async\s+with\b|match\b|case\b)/;

/**
 * Returns the keyword name from a compound header line.
 */
function extractCompoundKeyword(lineText: string): string {
  const match = lineText.match(COMPOUND_HEADER_PATTERN);
  return match ? match[0].replace(/\s+/g, " ") : "";
}

/**
 * Analyzes Python source text and returns syntax problems with line and column.
 */
export function findPythonSyntaxProblems(source: string): PythonSyntaxProblem[] {
  const problems: PythonSyntaxProblem[] = [];
  const text = String(source || "");
  const lines = text.split(/\r\n|\r|\n/);

  // 1. First pass: character scanning for string literals, comments, f-strings, and bracket matching.
  const bracketStack: Array<{ char: string; line: number; column: number }> = [];

  let line = 1;
  let column = 1;
  let state: "code" | "single-quote" | "double-quote" | "triple-single" | "triple-double" | "comment" = "code";
  let openedAtLine = 1;
  let openedAtColumn = 1;
  let isFString = false;
  let fstringBraceDepth = 0;
  const fstringExprStack: Array<{ line: number; column: number; hasExpr: boolean; inFormatOrConv: boolean; nestedDepth: number }> = [];

  const advance = (ch: string) => {
    if (ch === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  };

  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    const next = text[index + 1];
    const next2 = text[index + 2];

    if (state === "comment") {
      if (ch === "\n") {
        state = "code";
      }
      advance(ch);
      continue;
    }

    if (state === "single-quote" || state === "double-quote") {
      const quoteChar = state === "single-quote" ? "'" : '"';

      if (isFString) {
        const topExpr = fstringExprStack[fstringExprStack.length - 1];
        if (!topExpr) {
          if (ch === "{") {
            if (next === "{") {
              advance(ch);
              advance(next);
              index += 1;
              continue;
            }
            fstringExprStack.push({ line, column, hasExpr: false, inFormatOrConv: false, nestedDepth: 0 });
            fstringBraceDepth = 1;
            advance(ch);
            continue;
          }
        } else {
          if (ch === "{") {
            topExpr.nestedDepth += 1;
            topExpr.hasExpr = true;
          } else if (ch === "}") {
            if (topExpr.nestedDepth > 0) {
              topExpr.nestedDepth -= 1;
            } else {
              fstringExprStack.pop();
              fstringBraceDepth = fstringExprStack.length;
              if (!topExpr.hasExpr) {
                problems.push({
                  line: topExpr.line,
                  column: topExpr.column,
                  length: 2,
                  kind: "fstring-empty-expression",
                  message: "Leerer Ausdruck „{}“ im F-String ist nicht zulässig (SyntaxError: f-string: empty expression not allowed).",
                  severity: "error",
                });
              }
            }
          } else if (topExpr.nestedDepth === 0 && !topExpr.inFormatOrConv) {
            if (ch === ":" || ch === "!") {
              topExpr.inFormatOrConv = true;
            } else if (!/\s/.test(ch)) {
              topExpr.hasExpr = true;
            }
          }
        }
      }

      if (ch === "\\") {
        advance(ch);
        if (next !== undefined) {
          advance(next);
          index += 1;
        }
        continue;
      }

      if (ch === "\n") {
        // Unterminated single-line string at newline
        problems.push({
          line: openedAtLine,
          column: openedAtColumn,
          length: Math.max(1, column - openedAtColumn),
          kind: isFString ? "unterminated-fstring" : "unterminated-string",
          message: isFString
            ? (fstringBraceDepth > 0
              ? "F-String-Ausdruck „{“ oder Zeichenkette wird vor dem Zeilenende nicht geschlossen."
              : "F-String wird vor dem Zeilenende nicht geschlossen.")
            : "Zeichenkette wird vor dem Zeilenende nicht geschlossen.",
          severity: "error",
        });
        state = "code";
        isFString = false;
        fstringBraceDepth = 0;
        fstringExprStack.length = 0;
        advance(ch);
        continue;
      }

      if (ch === quoteChar && fstringBraceDepth === 0) {
        state = "code";
        isFString = false;
      }
      advance(ch);
      continue;
    }

    if (state === "triple-single" || state === "triple-double") {
      const quoteChar = state === "triple-single" ? "'" : '"';

      if (isFString) {
        const topExpr = fstringExprStack[fstringExprStack.length - 1];
        if (!topExpr) {
          if (ch === "{") {
            if (next === "{") {
              advance(ch);
              advance(next);
              index += 1;
              continue;
            }
            fstringExprStack.push({ line, column, hasExpr: false, inFormatOrConv: false, nestedDepth: 0 });
            fstringBraceDepth = 1;
            advance(ch);
            continue;
          }
        } else {
          if (ch === "{") {
            topExpr.nestedDepth += 1;
            topExpr.hasExpr = true;
          } else if (ch === "}") {
            if (topExpr.nestedDepth > 0) {
              topExpr.nestedDepth -= 1;
            } else {
              fstringExprStack.pop();
              fstringBraceDepth = fstringExprStack.length;
              if (!topExpr.hasExpr) {
                problems.push({
                  line: topExpr.line,
                  column: topExpr.column,
                  length: 2,
                  kind: "fstring-empty-expression",
                  message: "Leerer Ausdruck „{}“ im F-String ist nicht zulässig (SyntaxError: f-string: empty expression not allowed).",
                  severity: "error",
                });
              }
            }
          } else if (topExpr.nestedDepth === 0 && !topExpr.inFormatOrConv) {
            if (ch === ":" || ch === "!") {
              topExpr.inFormatOrConv = true;
            } else if (!/\s/.test(ch)) {
              topExpr.hasExpr = true;
            }
          }
        }
      }

      if (ch === "\\" && next !== undefined) {
        advance(ch);
        advance(next);
        index += 1;
        continue;
      }

      if (ch === quoteChar && next === quoteChar && next2 === quoteChar && fstringBraceDepth === 0) {
        state = "code";
        isFString = false;
        advance(ch);
        advance(next);
        advance(next2);
        index += 2;
        continue;
      }

      advance(ch);
      continue;
    }

    // In code mode:
    if (ch === "#") {
      state = "comment";
      advance(ch);
      continue;
    }

    // Check for triple-quote openers
    if (ch === '"' && next === '"' && next2 === '"') {
      const prevPrefix = index > 0 ? text[index - 1] : "";
      isFString = prevPrefix === "f" || prevPrefix === "F";
      state = "triple-double";
      openedAtLine = line;
      openedAtColumn = column;
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }
    if (ch === "'" && next === "'" && next2 === "'") {
      const prevPrefix = index > 0 ? text[index - 1] : "";
      isFString = prevPrefix === "f" || prevPrefix === "F";
      state = "triple-single";
      openedAtLine = line;
      openedAtColumn = column;
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }

    // Check for single-quote openers
    if (ch === '"' || ch === "'") {
      const prevPrefix = index > 0 ? text[index - 1] : "";
      isFString = prevPrefix === "f" || prevPrefix === "F";
      state = ch === '"' ? "double-quote" : "single-quote";
      openedAtLine = line;
      openedAtColumn = column;
      advance(ch);
      continue;
    }

    // Bracket tracking
    if (bracketOpeners[ch]) {
      bracketStack.push({ char: ch, line, column });
      advance(ch);
      continue;
    }

    if (bracketClosers[ch]) {
      const open = bracketStack.pop();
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

    // Common polyglot / syntax mistakes in code:
    if (ch === "=" && next === "=" && next2 === "=") {
      problems.push({
        line,
        column,
        length: 3,
        kind: "invalid-syntax",
        message: "„===“ gibt es in Python nicht; verwende „==“ oder „is“.",
        severity: "error",
      });
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }
    if (ch === "!" && next === "=" && next2 === "=") {
      problems.push({
        line,
        column,
        length: 3,
        kind: "invalid-syntax",
        message: "„!==“ gibt es in Python nicht; verwende „!=“ oder „is not“.",
        severity: "error",
      });
      advance(ch);
      advance(next);
      advance(next2);
      index += 2;
      continue;
    }
    if (ch === "&" && next === "&") {
      problems.push({
        line,
        column,
        length: 2,
        kind: "polyglot-syntax",
        message: "Verwende das Schlüsselwort „and“ statt „&&“.",
        severity: "error",
      });
      advance(ch);
      advance(next);
      index += 1;
      continue;
    }
    if (ch === "|" && next === "|") {
      problems.push({
        line,
        column,
        length: 2,
        kind: "polyglot-syntax",
        message: "Verwende das Schlüsselwort „or“ statt „||“.",
        severity: "error",
      });
      advance(ch);
      advance(next);
      index += 1;
      continue;
    }
    if (ch === "+" && next === "+" && /[\w)\]]/.test(text[index - 1] || "") && /^\+\+[ \t]*(?:#.*)?(?:\r?\n|$)/.test(text.slice(index))) {
      problems.push({
        line,
        column,
        length: 2,
        kind: "polyglot-syntax",
        message: "In Python gibt es kein „++“; verwende „+= 1“.",
        severity: "error",
      });
      advance(ch);
      advance(next);
      index += 1;
      continue;
    }

    advance(ch);
  }

  // Check EOF states
  if (state === "triple-single" || state === "triple-double") {
    problems.push({
      line: openedAtLine,
      column: openedAtColumn,
      length: 3,
      kind: "unterminated-string",
      message: "Mehrzeilige Zeichenkette wird nicht geschlossen.",
      severity: "error",
    });
  } else if (state === "single-quote" || state === "double-quote") {
    problems.push({
      line: openedAtLine,
      column: openedAtColumn,
      length: 1,
      kind: isFString ? "unterminated-fstring" : "unterminated-string",
      message: "Zeichenkette wird nicht geschlossen.",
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

  // 2. Second pass: Line-by-line Indentation, Compound Statements, and Scope Checks
  // We strip string literals and comments on each line to analyze indentation and keywords cleanly.
  const indentStack: number[] = [0];
  let expectIndentAfter: { line: number; keyword: string; ownerIndent: number } | null = null;
  const blockStack: Array<{ type: "def" | "loop" | "class" | "other"; indent: number; ownerIndent: number; keyword: string; isAsync?: boolean }> = [];
  const lastClosedKeywordAtIndent = new Map<number, string>();

  for (const statement of pythonLogicalLines(text)) {
    const { line: lineNum, code: cleanCode, rawLine, indent: leadingWhitespace } = statement;
    const trimmed = cleanCode.trim();
    for (const bad of statement.badBackslashes) {
      problems.push({ ...bad, kind: "invalid-syntax", message: "Nach dem Zeilenfortsetzungszeichen „\\“ darf kein Leerzeichen stehen.", severity: "error" });
    }

    // Check Polyglot typo: `else if`
    if (/^else\s+if\b/.test(trimmed)) {
      const col = rawLine.indexOf("else");
      problems.push({
        line: lineNum,
        column: col + 1,
        length: 7,
        kind: "polyglot-syntax",
        message: "In Python heißt es „elif“, nicht „else if“.",
        severity: "error",
      });
    }

    // Check invalid assignment to literal: `1 = x`, `"str" = x`, `True = x`
    const badAssignMatch = trimmed.match(/^(?:(\d+|"[^"]*"|'[^']*'|True|False|None))\s*=(?!=)/);
    if (badAssignMatch) {
      const col = rawLine.indexOf(badAssignMatch[1]);
      problems.push({
        line: lineNum,
        column: col + 1,
        length: badAssignMatch[0].length,
        kind: "invalid-assignment",
        message: `Zuweisung an Literal „${badAssignMatch[1]}“ ist ungültig (SyntaxError: cannot assign to literal). Meintest du „==“?`,
        severity: "error",
      });
    }

    // Check for polyglot casing: standalone `true`, `false`, `null`
    const polyglotLiterals = [
      { regex: /\btrue\b/g, correct: "True", name: "True" },
      { regex: /\bfalse\b/g, correct: "False", name: "False" },
      { regex: /\bnull\b/g, correct: "None", name: "None" },
    ];
    for (const lit of polyglotLiterals) {
      let m: RegExpExecArray | null;
      while ((m = lit.regex.exec(cleanCode)) !== null) {
        // Ensure not preceded by dot (e.g. obj.true)
        if (m.index > 0 && cleanCode[m.index - 1] === ".") continue;
        problems.push({
          line: lineNum,
          column: m.index + 1,
          length: m[0].length,
          kind: "polyglot-syntax",
          message: lit.correct === "None"
            ? "In Python heißt der Wert „None“, nicht „null“."
            : `In Python wird „${lit.correct}“ großgeschrieben.`,
          severity: "warning",
        });
      }
    }

    // Indentation Validation
    const currentIndent = leadingWhitespace;

    if (expectIndentAfter) {
      if (currentIndent <= indentStack[indentStack.length - 1]) {
        problems.push({
          line: lineNum,
          column: 1,
          length: Math.max(1, currentIndent || 1),
          kind: "expected-indent",
          message: `Einrückung nach „${expectIndentAfter.keyword}“ in Zeile ${expectIndentAfter.line} erwartet (IndentationError: expected an indented block).`,
          severity: "error",
        });
        lastClosedKeywordAtIndent.set(expectIndentAfter.ownerIndent, expectIndentAfter.keyword);
      } else {
        indentStack.push(currentIndent);
        // Track the block in blockStack
        const kw = expectIndentAfter.keyword;
        let blockType: "def" | "loop" | "class" | "other" = "other";
        if (kw === "def" || kw.startsWith("async def")) blockType = "def";
        else if (kw === "for" || kw === "while" || kw.startsWith("async for")) blockType = "loop";
        else if (kw === "class") blockType = "class";
        blockStack.push({ type: blockType, indent: currentIndent, ownerIndent: expectIndentAfter.ownerIndent, keyword: kw, isAsync: kw.startsWith("async") });
      }
      expectIndentAfter = null;
    } else {
      if (currentIndent > indentStack[indentStack.length - 1]) {
        problems.push({
          line: lineNum,
          column: 1,
          length: currentIndent,
          kind: "unexpected-indent",
          message: "Unerwartete Einrückung (IndentationError: unexpected indent).",
          severity: "error",
        });
      } else if (currentIndent < indentStack[indentStack.length - 1]) {
        // Unindent: must match an outer indentation level
        const matchIdx = indentStack.lastIndexOf(currentIndent);
        if (matchIdx === -1) {
          problems.push({
            line: lineNum,
            column: 1,
            length: Math.max(1, currentIndent),
            kind: "unindent-mismatch",
            message: "Einrückung passt zu keiner übergeordneten Ebene (IndentationError: unindent does not match any outer indentation level).",
            severity: "error",
          });
        } else {
          indentStack.length = matchIdx + 1;
          for (const key of [...lastClosedKeywordAtIndent.keys()]) {
            if (key > currentIndent) lastClosedKeywordAtIndent.delete(key);
          }
          // Pop block stack entries that were at or deeper than the old indentation
          while (blockStack.length > 0 && blockStack[blockStack.length - 1].indent > currentIndent) {
            const popped = blockStack.pop()!;
            lastClosedKeywordAtIndent.set(popped.ownerIndent, popped.keyword);
          }
        }
      }
    }

    // Scope checking: `return` or `yield` outside function
    if (/^(?:return\b|yield\b)/.test(trimmed)) {
      const isInsideDef = blockStack.some((b) => b.type === "def");
      if (!isInsideDef) {
        const kw = trimmed.startsWith("return") ? "return" : "yield";
        const col = rawLine.indexOf(kw);
        problems.push({
          line: lineNum,
          column: col + 1,
          length: kw.length,
          kind: "scope-error",
          message: `„${kw}“ außerhalb einer Funktion ist unzulässig (SyntaxError: '${kw}' outside function).`,
          severity: "error",
        });
      }
    }

    // Scope checking: `await` outside async function
    if (/(?:^|[\s=(,\[{:+*/-])await\s+[A-Za-z_(\[{'"0-9]/.test(trimmed) && !/^(?:def|async\s+def|class)\b/.test(trimmed)) {
      const isInsideAsyncDef = blockStack.some((b) => b.type === "def" && b.isAsync);
      if (!isInsideAsyncDef) {
        const col = rawLine.indexOf("await");
        if (col >= 0) {
          problems.push({
            line: lineNum,
            column: col + 1,
            length: 5,
            kind: "scope-error",
            message: "„await“ außerhalb einer „async def“-Funktion ist unzulässig (SyntaxError: 'await' outside async function).",
            severity: "error",
          });
        }
      }
    }

    // Scope checking: `break` or `continue` outside loop
    if (/^(?:break\b|continue\b)/.test(trimmed)) {
      const isInsideLoop = blockStack.some((b) => b.type === "loop");
      if (!isInsideLoop) {
        const kw = trimmed.startsWith("break") ? "break" : "continue";
        const col = rawLine.indexOf(kw);
        problems.push({
          line: lineNum,
          column: col + 1,
          length: kw.length,
          kind: "scope-error",
          message: `„${kw}“ außerhalb einer Schleife ist unzulässig (SyntaxError: '${kw}' outside loop).`,
          severity: "error",
        });
      }
    }

    // A suite may follow the header on the same logical line. Colons in
    // annotations, slices and dictionaries are nested and are not delimiters.
    if (COMPOUND_HEADER_PATTERN.test(trimmed)) {
      const keyword = extractCompoundKeyword(trimmed);
      const colon = pythonHeaderColon(trimmed);
      const softName = /^(?:match|case)\b\s*(?:=|:)/.test(trimmed);
      if (softName || ((keyword === "match" || keyword === "case") && colon < 0)) {
        lastClosedKeywordAtIndent.set(currentIndent, "other");
        continue;
      }

      // Check dangling elif / else / except / finally
      const prevKeyword = lastClosedKeywordAtIndent.get(currentIndent);
      if (keyword === "elif" && prevKeyword !== "if" && prevKeyword !== "elif") {
        const col = rawLine.indexOf("elif");
        problems.push({
          line: lineNum,
          column: Math.max(1, col + 1),
          length: 4,
          kind: "invalid-syntax",
          message: "„elif“ ohne passendes vorheriges „if“ auf derselben Einrückungsebene.",
          severity: "error",
        });
      } else if (keyword === "else" && !["if", "elif", "for", "async for", "while", "try", "except"].includes(prevKeyword || "")) {
        const col = rawLine.indexOf("else");
        problems.push({
          line: lineNum,
          column: Math.max(1, col + 1),
          length: 4,
          kind: "invalid-syntax",
          message: "„else“ ohne passendes „if“, „for“, „while“ oder „try“ auf derselben Einrückungsebene.",
          severity: "error",
        });
      } else if (keyword === "except" && !["try", "except"].includes(prevKeyword || "")) {
        const col = rawLine.indexOf("except");
        problems.push({
          line: lineNum,
          column: Math.max(1, col + 1),
          length: 6,
          kind: "invalid-syntax",
          message: "„except“ ohne passendes „try“ auf derselben Einrückungsebene.",
          severity: "error",
        });
      } else if (keyword === "finally" && !["try", "except", "else"].includes(prevKeyword || "")) {
        const col = rawLine.indexOf("finally");
        problems.push({
          line: lineNum,
          column: Math.max(1, col + 1),
          length: 7,
          kind: "invalid-syntax",
          message: "„finally“ ohne passendes „try“ auf derselben Einrückungsebene.",
          severity: "error",
        });
      }

      if (colon >= 0) {
        if ((keyword === "if" || keyword === "elif" || keyword === "while") && colon > keyword.length) {
          const cond = trimmed.slice(keyword.length, colon);
          let condDepth = 0;
          for (let ci = 0; ci < cond.length; ci += 1) {
            const c = cond[ci];
            if ("([{".includes(c)) condDepth += 1;
            else if (")]}".includes(c)) condDepth = Math.max(0, condDepth - 1);
            else if (condDepth === 0 && c === "=") {
              const prevC = cond[ci - 1] || "";
              const nextC = cond[ci + 1] || "";
              if (nextC !== "=" && !":=!<>+-*/%&|^@".includes(prevC)) {
                const rawOffset = rawLine.indexOf("=");
                problems.push({
                  line: lineNum,
                  column: rawOffset >= 0 ? rawOffset + 1 : 1,
                  length: 1,
                  kind: "invalid-syntax",
                  message: "Zuweisung „=“ in Bedingung ist unzulässig; meintest du „==“ oder „:=“?",
                  severity: "error",
                });
                break;
              }
            }
          }
        }
        if (!trimmed.slice(colon + 1).trim()) {
          expectIndentAfter = { line: lineNum, keyword, ownerIndent: currentIndent };
        } else {
          lastClosedKeywordAtIndent.set(currentIndent, keyword);
        }
      } else {
        lastClosedKeywordAtIndent.set(currentIndent, keyword);
        problems.push({ line: lineNum, column: Math.max(1, rawLine.length), length: 1, kind: "missing-colon", message: `Doppelpunkt „:“ am Ende von „${keyword}“-Anweisung erwartet.`, severity: "error" });
      }
    } else {
      lastClosedKeywordAtIndent.set(currentIndent, "other");
    }
  }

  // If the file ended with an unfulfilled block expectation
  if (expectIndentAfter) {
    problems.push({
      line: expectIndentAfter.line,
      column: lines[expectIndentAfter.line - 1]?.length || 1,
      length: 1,
      kind: "expected-indent",
      message: `Einrückung nach „${expectIndentAfter.keyword}“ in Zeile ${expectIndentAfter.line} erwartet (IndentationError: expected an indented block).`,
      severity: "error",
    });
  }

  return problems.sort((left, right) => left.line - right.line || left.column - right.column);
}
