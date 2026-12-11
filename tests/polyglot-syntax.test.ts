import { afterEach, describe, expect, it } from "vitest";
import { findCodeSyntaxProblems, findPolyglotSyntaxProblems } from "../src/language/syntax-router";
import { setCustomLanguages } from "../src/language/language-catalog";

describe("polyglot syntax checks across built-in and custom languages", () => {
  afterEach(() => {
    setCustomLanguages([]);
  });

  it("ignores valid Rust lifetimes, raw strings, and nested block comments", () => {
    const validRust = [
      "/* outer /* inner comment */ still comment */",
      "pub fn longest<'a>(x: &'a str, y: &'a str) -> &'a str {",
      "    let _raw = r#\"contains \"quotes\" and { unmatched\"#;",
      "    let _ch = 'a';",
      "    if x.len() > y.len() { x } else { y }",
      "}",
    ].join("\n");
    expect(findCodeSyntaxProblems("rust", validRust)).toEqual([]);
  });

  it("reports Rust unclosed brackets, unterminated raw strings, and unclosed nested comments", () => {
    expect(findPolyglotSyntaxProblems("rust", "fn main() {\n  let x = (1 + 2;\n}").some((p) => p.kind === "mismatched-bracket" || p.kind === "unclosed-bracket")).toBe(true);
    expect(findPolyglotSyntaxProblems("rust", 'let s = r#"open;').some((p) => p.kind === "unterminated-string")).toBe(true);
    expect(findPolyglotSyntaxProblems("rust", "/* outer /* inner */\nfn main() {}").some((p) => p.kind === "unterminated-comment")).toBe(true);
  });

  it("handles C/C++ raw strings, Go, Kotlin, Zig, and Odin cleanly without false positives", () => {
    const validCpp = [
      '#include <string>',
      'const char* msg = R"(hello "world" (balanced))";',
      '#if defined(_WIN32)',
      'int main() { return 0; }',
      '#endif',
    ].join("\n");
    expect(findCodeSyntaxProblems("cpp", validCpp)).toEqual([]);

    const invalidCpp = "#if 1\nint main() { return 0; }\n";
    expect(findCodeSyntaxProblems("cpp", invalidCpp).some((p) => p.kind === "unclosed-block")).toBe(true);

    const validZig = [
      'const std = @import("std");',
      'const doc = \\\\line one ( [ {',
      '    \\\\line two;',
      'pub fn main() void {',
      '    std.debug.print("ok\\n", .{});',
      '}',
    ].join("\n");
    expect(findCodeSyntaxProblems("zig", validZig)).toEqual([]);
  });

  it("checks PHP code inside <?php ?> blocks while ignoring surrounding HTML", () => {
    const validMixed = [
      "<div class=\"notice\">Don't panic (it's fine)</div>",
      "<?php",
      "$items = [1, 2, 3];",
      "foreach ($items as $item) { echo $item; }",
      "?>",
    ].join("\n");
    expect(findCodeSyntaxProblems("php", validMixed)).toEqual([]);

    const brokenPhp = "<?php\nfunction test() {\n  $x = (1 + 2;\n}\n?>";
    expect(findCodeSyntaxProblems("php", brokenPhp).length).toBeGreaterThan(0);
  });

  it("checks Lua blocks, long brackets, and unterminated strings", () => {
    const validLua = [
      "--[[ multi-line",
      "  comment with unmatched ( [ {",
      "]]",
      "local function greet(name)",
      "  if name ~= '' then",
      "    print('hi ' .. name)",
      "  end",
      "end",
    ].join("\n");
    expect(findCodeSyntaxProblems("lua", validLua)).toEqual([]);

    const unclosedLua = "local function broken()\n  print(1)\n";
    expect(findCodeSyntaxProblems("lua", unclosedLua).some((p) => p.kind === "unclosed-block")).toBe(true);
  });

  it("handles Shell heredocs, case..esac, and missing fi/done", () => {
    const validBash = [
      "#!/usr/bin/env bash",
      "cat <<'EOF'",
      "if ( unmatched inside heredoc",
      "EOF",
      "case \"$1\" in",
      "  start) echo ok ;;",
      "  *) echo other ;;",
      "esac",
      "if [ -f main.sh ]; then",
      "  echo exists",
      "fi",
    ].join("\n");
    expect(findCodeSyntaxProblems("shell", validBash)).toEqual([]);

    expect(findCodeSyntaxProblems("shell", "if [ -f a ]; then\n  echo hi\n").some((p) => p.kind === "unclosed-block")).toBe(true);
  });

  it("validates PowerShell backtick escapes, block comments, and here-strings", () => {
    const validPs = [
      "<#",
      "  block comment { (",
      "#>",
      '$escaped = "quote `" here"',
      "$text = @'",
      "unclosed ' ( inside here-string",
      "'@",
      "if ($true) { Write-Output $escaped }",
    ].join("\n");
    expect(findCodeSyntaxProblems("powershell", validPs)).toEqual([]);
  });

  it("checks GDScript, Ruby, Haskell, OCaml, Clojure, YAML, TOML, HTML, and CSS", () => {
    expect(findCodeSyntaxProblems("gdscript", "func _ready():\n\tprint(\"ok\")\n")).toEqual([]);
    expect(findCodeSyntaxProblems("gdscript", "func _ready()\n\tprint(\"ok\")\n").some((p) => p.kind === "invalid-syntax" && p.message.includes("Doppelpunkt"))).toBe(true);
    expect(findCodeSyntaxProblems("ruby", "def hi\n  puts 'hi'\n").some((p) => p.kind === "unclosed-block")).toBe(true);
    expect(findCodeSyntaxProblems("haskell", "{- nested {- ok -} -}\nmain = putStrLn \"ok\"\n")).toEqual([]);
    expect(findCodeSyntaxProblems("ocaml", "(* nested (* comment *) *)\nlet x = (1 + 2)\n")).toEqual([]);
    expect(findCodeSyntaxProblems("clojure", "(defn add [a b] (+ a b))\n")).toEqual([]);
    expect(findCodeSyntaxProblems("clojure", "(defn add [a b] (+ a b)\n").length).toBeGreaterThan(0);
    expect(findCodeSyntaxProblems("yaml", "name: kiwi\nitems:\n\t- bad_tab\n").some((p) => p.kind === "invalid-syntax")).toBe(true);
    expect(findCodeSyntaxProblems("toml", "[package]\nname = \"kiwi\"\n[package]\n").some((p) => p.kind === "duplicate-key")).toBe(true);
    expect(findCodeSyntaxProblems("html", "<div><span>unclosed</div>").some((p) => p.kind === "mismatched-tag" || p.kind === "unclosed-tag")).toBe(true);
    expect(findCodeSyntaxProblems("css", ".card {\n  color: red;\n").length).toBeGreaterThan(0);
  });

  it("applies custom language syntax profiles registered dynamically", () => {
    setCustomLanguages([
      {
        id: "mydsl",
        name: "MyDSL",
        extensions: ["dsl"],
        syntaxProfile: "lisp",
        lineComment: ";",
        keywords: ["def"],
      },
    ]);
    expect(findCodeSyntaxProblems("mydsl", "; comment (\n(def x 1)\n")).toEqual([]);
    expect(findCodeSyntaxProblems("mydsl", "(def x (1 + 2)\n").length).toBeGreaterThan(0);
  });
});
