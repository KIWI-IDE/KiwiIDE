import { findJavaSyntaxProblems, type SyntaxProblem } from "./java-syntax";
import { findPythonSyntaxProblems } from "./python-syntax";
import { findJsonSyntaxProblems } from "./json-syntax";
import { findJavaScriptSyntaxProblems } from "./javascript-syntax";
import { findPolyglotSyntaxProblems, type CustomSyntaxSpec } from "./polyglot-syntax";
import { sourceLanguage } from "./language-catalog";

export {
  findJavaSyntaxProblems,
  findPythonSyntaxProblems,
  findJsonSyntaxProblems,
  findJavaScriptSyntaxProblems,
  findPolyglotSyntaxProblems,
};
export type { SyntaxProblem, CustomSyntaxSpec };

/**
 * Dispatches instant in-editor syntax and error analysis based on the file language.
 */
export function findCodeSyntaxProblems(language: string, source: string): SyntaxProblem[] {
  const lang = String(language || "").toLowerCase();
  if (!lang || lang === "plaintext" || lang === "markdown" || lang === "kiwi-http") return [];

  if (lang === "python" || lang === "py") {
    return findPythonSyntaxProblems(source) as SyntaxProblem[];
  }

  if (lang === "java") {
    return findJavaSyntaxProblems(source);
  }

  if (lang === "json") {
    return findJsonSyntaxProblems(source) as SyntaxProblem[];
  }

  if (
    lang === "javascript" ||
    lang === "typescript" ||
    lang === "javascriptreact" ||
    lang === "typescriptreact" ||
    lang === "js" ||
    lang === "jsx" ||
    lang === "ts" ||
    lang === "tsx" ||
    lang === "mjs" ||
    lang === "cjs" ||
    lang === "mts" ||
    lang === "cts" ||
    lang === "node"
  ) {
    return findJavaScriptSyntaxProblems(source, lang);
  }

  const registered = sourceLanguage(lang);
  const customSpec: CustomSyntaxSpec | undefined = registered?.custom || registered?.syntaxProfile
    ? {
        profile: registered.syntaxProfile,
        lineComment: registered.lineComment,
        blockComment: registered.blockComment,
        nestedBlockComments: registered.nestedBlockComments,
      }
    : undefined;

  return findPolyglotSyntaxProblems(lang, source, customSpec);
}
