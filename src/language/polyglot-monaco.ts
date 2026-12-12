import type * as Monaco from "monaco-editor";
import type { CustomLanguageDefinition, KiwiApi } from "../types";
import { narrowCommitCharacters } from "./completion-controller";
import { monacoCompletionKind } from "./completion-kinds";
import { reportCompletionStatus } from "./completion-status";
import {
  allPolyglotLanguages,
  allSourceLanguages,
  editorLanguageFromPath,
  isPolyglotLanguage,
  languageDisplayName,
  setCustomLanguages,
  sourceLanguage,
  type SourceLanguage,
} from "./language-catalog";

type MonacoApi = typeof import("monaco-editor");
type PolyglotApi = KiwiApi["polyglot"];
type LspRange = { start: { line: number; character: number }; end: { line: number; character: number } };

export interface LocalSuggestion {
  label: string;
  insertText: string;
  kind: "Keyword" | "Function" | "Class" | "Variable" | "Snippet" | "Module" | "Property";
  detail: string;
  snippet?: boolean;
}

/** Standard-library namespaces that are useful before a server is installed. */
const members: Record<string, Record<string, string>> = {
  javascript: {
    console: "log error warn info debug table time timeEnd trace dir clear",
    Math: "abs acos asin atan atan2 ceil cos exp floor log max min pow random round sin sqrt tan trunc PI E",
    JSON: "parse stringify",
    Object: "assign create defineProperty entries freeze fromEntries getOwnPropertyNames getOwnPropertySymbols getPrototypeOf hasOwn is isExtensible isFrozen isSealed keys seal setPrototypeOf values",
    Array: "from isArray of",
    Promise: "all allSettled any race resolve reject",
    process: "argv env exit cwd nextTick platform stdout stderr stdin uptime version versions",
    fs: "readFile readFileSync writeFile writeFileSync mkdir mkdirSync readdir readdirSync stat statSync existsSync unlink unlinkSync createReadStream createWriteStream",
    path: "join resolve dirname basename extname normalize relative isAbsolute delimiter sep parse format",
    http: "createServer request get",
  },
  typescript: {
    console: "log error warn info debug table time timeEnd trace dir clear",
    Math: "abs acos asin atan atan2 ceil cos exp floor log max min pow random round sin sqrt tan trunc PI E",
    JSON: "parse stringify",
    Object: "assign create defineProperty entries freeze fromEntries getOwnPropertyNames getOwnPropertySymbols getPrototypeOf hasOwn is isExtensible isFrozen isSealed keys seal setPrototypeOf values",
    Array: "from isArray of",
    Promise: "all allSettled any race resolve reject",
    process: "argv env exit cwd nextTick platform stdout stderr stdin uptime version versions",
    fs: "readFile readFileSync writeFile writeFileSync mkdir mkdirSync readdir readdirSync stat statSync existsSync unlink unlinkSync createReadStream createWriteStream",
    path: "join resolve dirname basename extname normalize relative isAbsolute delimiter sep parse format",
    http: "createServer request get",
  },
  python: {
    str: "capitalize casefold center count encode endswith expandtabs find format index isalnum isalpha isdigit islower isspace isupper join ljust lower lstrip partition removeprefix removesuffix replace rfind rjust rpartition rsplit rstrip split splitlines startswith strip swapcase title upper zfill",
    list: "append clear copy count extend index insert pop remove reverse sort",
    dict: "clear copy fromkeys get items keys pop popitem setdefault update values",
    set: "add clear copy difference discard intersection isdisjoint issubset issuperset pop remove symmetric_difference union update",
    os: "chdir environ getcwd getenv listdir makedirs mkdir path remove rename replace rmdir stat walk",
    sys: "argv executable exit path platform stderr stdin stdout version",
    math: "ceil cos degrees e exp fabs factorial floor inf isclose isnan log log10 pi pow radians sin sqrt tan trunc",
    json: "dump dumps load loads JSONDecodeError",
    pathlib: "Path PurePath PurePosixPath PureWindowsPath",
  },
  go: {
    fmt: "Errorf Fprint Fprintf Fprintln Fscan Fscanf Print Printf Println Scan Scanf Sscan Sscanf Sprint Sprintf Sprintln",
    strings: "Builder Compare Contains Count Cut EqualFold Fields HasPrefix HasSuffix Index Join Replace ReplaceAll Split SplitN ToLower ToUpper Trim TrimPrefix TrimSpace TrimSuffix",
    os: "Args Chdir Create Environ Exit Getenv Getwd Mkdir MkdirAll Open OpenFile ReadDir ReadFile Remove RemoveAll Rename Setenv Stderr Stdin Stdout WriteFile",
    errors: "As Is Join New Unwrap",
    strconv: "Atoi FormatBool FormatFloat FormatInt Itoa ParseBool ParseFloat ParseInt ParseUint Quote Unquote",
    time: "After Date Duration Hour Millisecond Minute NewTicker NewTimer Now Parse Second Since Sleep Time Until",
  },
  lua: {
    math: "abs acos asin atan ceil cos deg exp floor fmod huge log max maxinteger min mininteger modf pi rad random randomseed sin sqrt tan tointeger type ult",
    string: "byte char dump find format gmatch gsub len lower match pack packsize rep reverse sub unpack upper",
    table: "concat insert move pack remove sort unpack",
    io: "close flush input lines open output popen read stderr stdin stdout tmpfile type write",
    os: "clock date difftime execute exit getenv remove rename setlocale time tmpname",
    coroutine: "close create isyieldable resume running status wrap yield",
    utf8: "char charpattern codepoint codes len offset",
  },
  rust: {
    String: "new from from_utf8 with_capacity",
    Vec: "new with_capacity from",
    Option: "Some None",
    Result: "Ok Err",
    std: "any borrow boxed cell cmp collections convert default env error ffi fmt fs future hash io iter marker mem net num ops option os panic path pin process ptr rc result slice str string sync task thread time vec",
    str: "as_bytes chars contains ends_with find is_empty len lines parse replace split split_whitespace starts_with to_lowercase to_owned to_string to_uppercase trim",
    vec: "append capacity clear contains drain extend first get insert is_empty iter iter_mut last len pop push remove reserve retain sort truncate",
  },
  kotlin: {
    string: "contains endsWith equals first format get indexOf isBlank isEmpty last length lines lowercase replace split startsWith substring toDouble toInt toLong trim uppercase",
    list: "add addAll all any asSequence clear contains count distinct filter find first firstOrNull forEach get groupBy isEmpty joinToString last map remove removeAt reversed size sorted take toList",
  },
  csharp: {
    Console: "BackgroundColor Clear Error ForegroundColor In KeyAvailable Out Read ReadKey ReadLine ResetColor SetCursorPosition Title Write WriteLine",
    Math: "Abs Acos Asin Atan Ceiling Clamp Cos E Exp Floor Log Log10 Max Min PI Pow Round Sign Sin Sqrt Tan Truncate",
    string: "Compare Concat Empty Equals Format IsNullOrEmpty IsNullOrWhiteSpace Join",
    String: "Compare Concat Empty Equals Format IsNullOrEmpty IsNullOrWhiteSpace Join",
    Task: "CompletedTask Delay FromResult Run WhenAll WhenAny Yield",
    Enumerable: "Empty Range Repeat",
    stringValue: "Contains EndsWith Equals IndexOf Insert Length PadLeft PadRight Remove Replace Split StartsWith Substring ToLower ToUpper Trim TrimEnd TrimStart",
    list: "Add AddRange Clear Contains Count Find FindAll ForEach GetEnumerator IndexOf Insert Remove RemoveAt Reverse Sort ToArray",
  },
  c: {
    FILE: "read write seek tell close eof error flush",
    string: "strlen strcmp strncmp strcpy strncpy strcat strncat strchr strrchr strstr strtok memcpy memmove memset memcmp",
  },
  cpp: {
    std: "array begin cerr cin copy cout deque endl end exception find forward function getline make_shared make_unique map max min move optional pair printf set shared_ptr sort span string string_view swap tuple unique_ptr unordered_map unordered_set variant vector weak_ptr",
    string: "size length empty c_str substr find rfind replace compare starts_with ends_with contains append push_back pop_back clear at front back",
    vector: "size empty push_back pop_back emplace_back clear at front back data begin end rbegin rend resize reserve capacity shrink_to_fit insert erase",
  },
  php: {
    DateTime: "createFromFormat getLastErrors diff format getOffset getTimestamp getTimezone modify setDate setISODate setTime setTimestamp setTimezone sub add",
    PDO: "beginTransaction commit rollBack inTransaction exec query prepare lastInsertId quote getAttribute setAttribute getAvailableDrivers",
    PDOStatement: "execute fetch fetchAll fetchColumn fetchObject rowCount closeCursor bindParam bindValue bindColumn getColumnMeta",
    Exception: "getMessage getCode getFile getLine getTrace getTraceAsString getPrevious",
    Response: "getStatusCode getHeaders getBody withStatus withHeader withBody",
    Request: "getMethod getUri getHeaders getQueryParams getParsedBody getBody withMethod withUri",
  },
  "objective-c": {
    NSString: "string stringWithFormat stringWithUTF8String length characterAtIndex substringFromIndex substringToIndex substringWithRange hasPrefix hasSuffix isEqualToString stringByAppendingString UTF8String",
    NSArray: "array arrayWithObject arrayWithObjects count objectAtIndex containsObject indexOfObject firstObject lastObject",
    NSDictionary: "dictionary dictionaryWithObject dictionaryWithObjects count objectForKey allKeys allValues",
  },
};

/** Comments and literals do not declare completion candidates. Keep line breaks. */
export function declarationSource(languageId: string, source: string): string {
  const preserveLines = (value: string) => value.replace(/[^\r\n]/g, " ");
  let text = source;
  if (languageId === "python") {
    text = text.replace(/(?:'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|#[^\r\n]*)/g, preserveLines);
  } else if (languageId === "lua") {
    text = text.replace(/--\[\[[\s\S]*?\]\]|\[\[[\s\S]*?\]\]|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|--[^\r\n]*/g, preserveLines);
  } else {
    text = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"/g, preserveLines);
    if (languageId === "php") text = text.replace(/#[^\r\n]*/g, preserveLines);
  }
  return text;
}

export function localSymbols(languageId: string, source: string): LocalSuggestion[] {
  const text = declarationSource(languageId, source.slice(0, 500_000));
  const result = new Map<string, LocalSuggestion>();
  const add = (label: string, kind: LocalSuggestion["kind"]) => {
    if (!label || sourceLanguage(languageId)?.keywords.includes(label)) return;
    result.set(label, { label, insertText: label, kind, detail: "Symbol in this file" });
  };
  const collect = (pattern: RegExp, kind: LocalSuggestion["kind"], group = 1) => {
    for (const match of text.matchAll(pattern)) add(match[group], kind);
  };
  if (languageId === "python") {
    collect(/\b(?:async\s+)?def\s+([A-Za-z_]\w*)/g, "Function");
    collect(/\bclass\s+([A-Za-z_]\w*)/g, "Class");
    collect(/^\s*([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/gm, "Variable");
    collect(/\bfor\s+([A-Za-z_]\w*)\s+in\b/g, "Variable");
    for (const match of text.matchAll(/\bdef\s+\w+\s*\(([^)]*)\)/g)) {
      for (const parameter of match[1].split(",")) add(parameter.trim().replace(/^\*+/, "").match(/^([A-Za-z_]\w*)/)?.[1] || "", "Variable");
    }
  } else if (languageId === "kotlin") {
    collect(/\bfun\s+(?:<[^>]+>\s*)?(?:[\w<>?.]+\.)?([A-Za-z_]\w*)\s*\(/g, "Function");
    collect(/\b(?:class|interface|object|typealias)\s+([A-Za-z_]\w*)/g, "Class");
    collect(/\b(?:val|var)\s+([A-Za-z_]\w*)/g, "Variable");
    collect(/\b([A-Za-z_]\w*)\s*:\s*[A-Za-z_]/g, "Variable");
  } else if (languageId === "rust") {
    collect(/\bfn\s+([A-Za-z_]\w*)/g, "Function");
    collect(/\b(?:struct|enum|trait|type)\s+([A-Za-z_]\w*)/g, "Class");
    collect(/\b(?:let\s+(?:mut\s+)?|const\s+|static\s+(?:mut\s+)?)([A-Za-z_]\w*)/g, "Variable");
    collect(/\b([A-Za-z_]\w*)\s*:\s*(?:&\s*)?[A-Za-z_]/g, "Variable");
    collect(/\bmod\s+([A-Za-z_]\w*)/g, "Module");
  } else if (languageId === "php") {
    collect(/\bfunction\s+&?\s*([A-Za-z_]\w*)/g, "Function");
    collect(/\b(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/g, "Class");
    collect(/(\$[A-Za-z_]\w*)/g, "Variable");
  } else if (languageId === "lua") {
    collect(/\bfunction\s+([A-Za-z_]\w*)\s*\(/g, "Function");
    collect(/\b(?:local\s+|for\s+)([A-Za-z_]\w*)/g, "Variable");
    collect(/^\s*([A-Za-z_]\w*)\s*=/gm, "Variable");
    for (const match of text.matchAll(/\bfunction\s*[\w.:]*\s*\(([^)]*)\)/g)) {
      for (const parameter of match[1].split(",")) if (/^[A-Za-z_]\w*$/.test(parameter.trim())) add(parameter.trim(), "Variable");
    }
  } else if (languageId === "go") {
    collect(/\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/g, "Function");
    collect(/\btype\s+([A-Za-z_]\w*)/g, "Class");
    collect(/\b(?:var|const)\s+([A-Za-z_]\w*)/g, "Variable");
    collect(/\b([A-Za-z_]\w*)\s*:=/g, "Variable");
    collect(/^\s*([A-Za-z_]\w*)\s+(?:\[\])?\*?[A-Za-z_][\w.]*/gm, "Variable");
  } else {
    collect(/\b(?:class|struct|enum|interface|record|namespace|trait|type|contract)\s+([A-Za-z_]\w*)/g, "Class");
    collect(/\b(?:fn|proc|def|function|sub)\s+([A-Za-z_]\w*)/g, "Function");
    collect(/\b(?:[A-Za-z_]\w*(?:::\w+)*(?:<[^;{}\n]+>)?[\s*&]+)+([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:\{|=>)/g, "Function");
    collect(/\b(?:var|int|char|long|short|float|double|bool|string|auto|size_t|NSInteger|NSUInteger|NSString|id)\s*[*&]?\s+([A-Za-z_]\w*)/g, "Variable");
    collect(/\b(?:[A-Za-z_]\w*(?:::\w+)*(?:<[^;{}\n]+>)?[\s*&]+)+([A-Za-z_]\w*)\s*(?:=|;|,|\))/g, "Variable");
    collect(/@(?:interface|implementation|protocol)\s+([A-Za-z_]\w*)/g, "Class");
  }
  return [...result.values()].slice(0, 600);
}

function receiverKind(languageId: string, receiver: string, source: string): string {
  const escaped = receiver.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (languageId === "python") {
    if (new RegExp(`\\b${escaped}\\s*(?::[^=\\n]+)?=\\s*[rubf]*["']`, "i").test(source)) return "str";
    if (new RegExp(`\\b${escaped}\\s*(?::[^=\\n]+)?=\\s*(?:\\[|list\\()`).test(source)) return "list";
    if (new RegExp(`\\b${escaped}\\s*(?::[^=\\n]+)?=\\s*(?:\\{|dict\\()`).test(source)) return "dict";
  }
  if (languageId === "rust") {
    if (new RegExp(`\\b${escaped}\\s*=\\s*(?:Vec::|vec!)`).test(source)) return "vec";
    if (new RegExp(`\\b${escaped}\\s*=\\s*(?:String::|["'])`).test(source)) return "str";
  }
  if (languageId === "kotlin") {
    if (new RegExp(`\\b${escaped}\\s*(?::[^=\\n]+)?=\\s*"`).test(source)) return "string";
    if (new RegExp(`\\b${escaped}\\s*(?::[^=\\n]+)?=\\s*(?:mutableListOf|listOf)\\(`).test(source)) return "list";
  }
  if (languageId === "csharp") {
    if (new RegExp(`\\b(?:string\\s+${escaped}|${escaped}\\s*=\\s*")`).test(source)) return "stringValue";
    if (new RegExp(`\\b${escaped}\\s*=\\s*new\\s+List\\b`).test(source)) return "list";
  }
  if (languageId === "cpp") {
    if (new RegExp(`\\b(?:std::)?string\\s+${escaped}\\b`).test(source)) return "string";
    if (new RegExp(`\\b(?:std::)?vector\\s*<[^>]+>\\s+${escaped}\\b`).test(source)) return "vector";
  }
  if (languageId === "php") {
    if (new RegExp(`\\b${escaped}\\s*=\\s*new\\s+DateTime\\b`, "i").test(source)) return "DateTime";
    if (new RegExp(`\\b${escaped}\\s*=\\s*new\\s+PDO\\b`, "i").test(source)) return "PDO";
  }
  return receiver;
}

/** Local completions remain usable while a server starts or is unavailable. */
export function fallbackSuggestions(languageId: string, source: string, beforeCursor: string): LocalSuggestion[] {
  const language = sourceLanguage(languageId);
  if (!language || (!language.externalServer && !language.custom)) return [];
  const member = beforeCursor.match(/(\$?[A-Za-z_]\w*)\s*(?:\.|::|->|:)\s*[A-Za-z_\d]*$/);
  if (member) {
    const receiver = member[1];
    const family = languageId === "objective-cpp" ? "cpp" : languageId;
    const known = members[family]?.[receiverKind(family, receiver, source)] || "";
    const suggestions = known.split(" ").filter(Boolean).map((label): LocalSuggestion => ({ label, insertText: label, kind: "Property", detail: `${receiver} · standard library` }));
    if (["self", "this", "$this"].includes(receiver)) {
      suggestions.push(...localSymbols(languageId, source).filter((item) => item.kind === "Function"));
    }
    return suggestions;
  }
  return [
    ...localSymbols(languageId, source),
    ...language.snippets.map((item): LocalSuggestion => ({ ...item, kind: "Snippet", snippet: true })),
    ...language.builtins.map((label): LocalSuggestion => ({ label, insertText: label, kind: /^[A-Z]/.test(label) ? "Class" : "Function", detail: `${language.name} · standard library` })),
    ...language.keywords.map((label): LocalSuggestion => ({ label, insertText: label, kind: "Keyword", detail: `${language.name} · keyword` })),
  ];
}

export function lspRange(range: LspRange): Monaco.IRange {
  return { startLineNumber: range.start.line + 1, startColumn: range.start.character + 1, endLineNumber: range.end.line + 1, endColumn: range.end.character + 1 };
}

/** Windows file URIs may encode the drive colon and use another drive casing. */
export function languageModelPathKey(path: string): string {
  const normalized = String(path || "").replace(/\\/g, "/").replace(/\/$/, "");
  return /^(?:[A-Za-z]:|\/\/)/.test(normalized) ? normalized.toLowerCase() : normalized;
}

const lspPosition = (cursor: Monaco.IPosition) => ({ line: cursor.lineNumber - 1, character: cursor.column - 1 });
const lspRangeFromMonaco = (range: Monaco.IRange): LspRange => ({
  start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
  end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
});
const textEdit = (edit: { range: LspRange; newText: string }): Monaco.languages.TextEdit => ({ range: lspRange(edit.range), text: edit.newText });
function lspWorkspaceEditToMonaco(monaco: MonacoApi, edit: any): Monaco.languages.WorkspaceEdit | undefined {
  if (!edit || typeof edit !== "object") return undefined;
  const edits: Monaco.languages.IWorkspaceTextEdit[] = [];
  for (const [uri, changes] of Object.entries(edit.changes || {})) {
    if (!Array.isArray(changes)) continue;
    const resource = monaco.Uri.parse(uri);
    for (const change of changes) {
      if (change?.range && typeof change.newText === "string") {
        edits.push({ resource, textEdit: textEdit(change), versionId: undefined });
      }
    }
  }
  if (Array.isArray(edit.documentChanges)) {
    for (const item of edit.documentChanges) {
      if (item?.textDocument?.uri && Array.isArray(item.edits)) {
        const resource = monaco.Uri.parse(item.textDocument.uri);
        for (const change of item.edits) {
          if (change?.range && typeof change.newText === "string") {
            edits.push({ resource, textEdit: textEdit(change), versionId: undefined });
          }
        }
      }
    }
  }
  return edits.length ? { edits } : undefined;
}
const documentation = (value: any): Monaco.IMarkdownString[] => {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(documentation);
  const text = typeof value === "string" ? value : value.value;
  if (typeof text !== "string") return [];
  return [{ value: value.language ? `\`\`\`${value.language}\n${text}\n\`\`\`` : text, isTrusted: false, supportHtml: false }];
};

/** LSP InsertReplaceEdit uses Monaco's matching insert/replace range shape. */
export function completionFromLsp(
  monaco: MonacoApi,
  item: any,
  defaults: any,
  fallbackRange: Monaco.IRange,
  allowedCommitCharacters?: string,
): Monaco.languages.CompletionItem | null {
  if (typeof item?.label !== "string") return null;
  const edit = item.textEdit;
  const editRange = edit?.range || defaults?.editRange;
  const replaceRange = edit?.replace || editRange?.replace;
  const insertRange = edit?.insert || editRange?.insert;
  const range = insertRange && replaceRange
    ? { insert: lspRange(insertRange), replace: lspRange(replaceRange) }
    : editRange?.start ? lspRange(editRange) : fallbackRange;
  const rawCommit = item.commitCharacters ?? defaults?.commitCharacters;
  return {
    label: item.labelDetails ? { label: item.label, ...item.labelDetails } : item.label,
    kind: monacoCompletionKind(item.kind, monaco.languages.CompletionItemKind) as Monaco.languages.CompletionItemKind,
    insertText: edit?.newText ?? item.textEditText ?? item.insertText ?? item.label,
    insertTextRules: (item.insertTextFormat ?? defaults?.insertTextFormat) === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    range,
    detail: item.detail,
    documentation: documentation(item.documentation)[0],
    sortText: item.sortText,
    filterText: item.filterText,
    preselect: item.preselect,
    commitCharacters: allowedCommitCharacters !== undefined ? narrowCommitCharacters(rawCommit, allowedCommitCharacters) : rawCommit,
    tags: item.tags,
    additionalTextEdits: item.additionalTextEdits?.map(textEdit),
  };
}

type CachedCompletion = {
  version: number;
  line: number;
  column: number;
  triggerCharacter?: string;
  result: any;
};

type TrackedModel = {
  model: Monaco.editor.ITextModel;
  root: string;
  languageId: string;
  available: boolean;
  warmed: boolean;
  syncedVersion: number;
  lastAttempt: number;
  queue: Promise<boolean>;
  listeners: Monaco.IDisposable[];
  timer?: ReturnType<typeof setTimeout>;
  completionCache?: CachedCompletion;
  released: boolean;
  closing?: Promise<boolean>;
};

export interface PolyglotLanguageController extends Monaco.IDisposable {
  /** Force reopening also picks up changed server settings or a new install. */
  refreshModels(force?: boolean): void;
  /** Synchronizes custom user/workspace language definitions and reclassifies open models. */
  syncCustomLanguages(definitions: readonly CustomLanguageDefinition[]): void;
}

const DEFAULT_COMMENT_SYNTAX: Record<string, { line?: string; block?: [string, string]; nested?: boolean; singleQuoteString?: boolean; backtickString?: boolean }> = {
  "objective-cpp": { line: "//", block: ["/*", "*/"], singleQuoteString: true },
  zig: { line: "//", singleQuoteString: true },
  odin: { line: "//", block: ["/*", "*/"], nested: true, singleQuoteString: true },
  v: { line: "//", block: ["/*", "*/"], singleQuoteString: true },
  gleam: { line: "//", singleQuoteString: false },
  solidity: { line: "//", block: ["/*", "*/"], singleQuoteString: true },
  groovy: { line: "//", block: ["/*", "*/"], singleQuoteString: true },
  nim: { line: "#", block: ["#[", "]#"], nested: true, singleQuoteString: true, backtickString: true },
  julia: { line: "#", block: ["#=", "=#"], nested: true, singleQuoteString: true, backtickString: true },
  nix: { line: "#", block: ["/*", "*/"], singleQuoteString: false },
  haskell: { line: "--", block: ["{-", "-}"], nested: true, singleQuoteString: false },
  ocaml: { block: ["(*", "*)"], nested: true, singleQuoteString: false },
  fsharp: { line: "//", block: ["(*", "*)"], nested: true, singleQuoteString: true },
  clojure: { line: ";", singleQuoteString: false },
  erlang: { line: "%", singleQuoteString: false },
  gdscript: { line: "#", singleQuoteString: true },
  terraform: { line: "#", block: ["/*", "*/"], singleQuoteString: false },
  toml: { line: "#", singleQuoteString: true },
  cmake: { line: "#", singleQuoteString: false },
  makefile: { line: "#", singleQuoteString: true },
  assembly: { line: ";", singleQuoteString: true },
  autohotkey: { line: ";", block: ["/*", "*/"], singleQuoteString: true },
  vue: { line: "//", block: ["<!--", "-->"], singleQuoteString: true, backtickString: true },
  svelte: { line: "//", block: ["<!--", "-->"], singleQuoteString: true, backtickString: true },
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function commentSyntaxFor(language: SourceLanguage) {
  const preset = DEFAULT_COMMENT_SYNTAX[language.id] || {};
  const line = language.lineComment !== undefined ? (language.lineComment || undefined) : preset.line ?? (language.syntaxProfile === "hash-script" || language.syntaxProfile === "python-like" || language.syntaxProfile === "toml" || language.syntaxProfile === "yaml" || language.syntaxProfile === "shell" || language.syntaxProfile === "hcl" ? "#" : "//");
  const block = language.blockComment !== undefined ? language.blockComment : preset.block ?? (language.syntaxProfile === "html" || language.syntaxProfile === "markup" ? ["<!--", "-->"] : language.syntaxProfile === "c-like" || language.syntaxProfile === "css" ? ["/*", "*/"] : language.syntaxProfile === "ml" ? ["(*", "*)"] : undefined);
  const nested = language.nestedBlockComments ?? preset.nested ?? false;
  const singleQuoteString = preset.singleQuoteString ?? !["haskell", "ocaml", "clojure", "erlang", "nix", "gleam", "rust"].includes(language.id);
  const backtickString = preset.backtickString ?? ["javascript", "typescript", "go", "nim", "julia", "kotlin", "groovy", "vue", "svelte"].includes(language.id);
  return { line, block, nested, singleQuoteString, backtickString };
}

function buildLanguageConfiguration(language: SourceLanguage): Monaco.languages.LanguageConfiguration {
  const syntax = commentSyntaxFor(language);
  const isMarkup = language.id === "vue" || language.id === "svelte" || language.syntaxProfile === "html" || language.syntaxProfile === "markup";
  const autoClosingPairs: Monaco.languages.IAutoClosingPairConditional[] = [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"', notIn: ["string"] },
  ];
  if (syntax.singleQuoteString) autoClosingPairs.push({ open: "'", close: "'", notIn: ["string", "comment"] });
  if (isMarkup) autoClosingPairs.push({ open: "<!--", close: "-->", notIn: ["comment", "string"] });
  return {
    comments: {
      ...(syntax.line ? { lineComment: syntax.line } : {}),
      ...(syntax.block ? { blockComment: syntax.block } : {}),
    },
    brackets: isMarkup ? [["<!--", "-->"], ["<", ">"], ["{", "}"], ["[", "]"], ["(", ")"]] : [["{", "}"], ["[", "]"], ["(", ")"]],
    autoClosingPairs,
    surroundingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"' },
    ],
  };
}

function buildMonarchTokensProvider(language: SourceLanguage): Monaco.languages.IMonarchLanguage {
  if (language.id === "objective-cpp") {
    return {
      keywords: [...language.keywords],
      tokenizer: {
        root: [
          [/\/\*/, "comment", "@comment"], [/\/\/.*$/, "comment"], [/^\s*#.*/, "keyword"],
          [/@?"/, "string", "@string"], [/'(?:\\.|[^'\\])*'/, "string"],
          [/@?[A-Za-z_]\w*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
          [/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[uUlLfF]*/, "number"], [/[{}()[\]]/, "@brackets"],
        ],
        comment: [[/[^/*]+/, "comment"], [/\*\//, "comment", "@pop"], [/[/*]/, "comment"]],
        string: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
      },
    };
  }

  const syntax = commentSyntaxFor(language);
  const root: Monaco.languages.IMonarchLanguageRule[] = [
    [/[ \t\r\n]+/, "white"],
  ];
  const tokenizer: Record<string, Monaco.languages.IMonarchLanguageRule[]> = {
    root,
    stringDouble: [[/[^\\"]+/, "string"], [/\\./, "string.escape"], [/"/, "string", "@pop"]],
    stringSingle: [[/[^\\']+/, "string"], [/\\./, "string.escape"], [/'/, "string", "@pop"]],
    stringBacktick: [[/[^\\`]+/, "string"], [/\\./, "string.escape"], [/`/, "string", "@pop"]],
  };

  if (syntax.block) {
    const [open, close] = syntax.block;
    const escapedOpen = escapeRegExp(open);
    const escapedClose = escapeRegExp(close);
    root.push([new RegExp(escapedOpen), "comment", "@comment"]);
    const firstChars = escapeRegExp([...new Set([...open, ...close])].join(""));
    const commentRules: Monaco.languages.IMonarchLanguageRule[] = [
      [new RegExp(`[^${firstChars}]+`), "comment"],
    ];
    if (syntax.nested) commentRules.push([new RegExp(escapedOpen), "comment", "@push"]);
    commentRules.push([new RegExp(escapedClose), "comment", "@pop"]);
    commentRules.push([new RegExp(`[${firstChars}]`), "comment"]);
    tokenizer.comment = commentRules;
  }

  if (syntax.line) {
    if (language.id === "nim") root.push([/#(?!\[).*$/, "comment"]);
    else if (language.id === "julia") root.push([/#(?!=).*$/, "comment"]);
    else root.push([new RegExp(`${escapeRegExp(syntax.line)}.*$`), "comment"]);
  }

  if (["c", "cpp", "csharp", "zig"].includes(language.id)) {
    root.push([/^\s*#\s*[A-Za-z_]\w*/, "keyword.directive"]);
  }
  if (language.id === "toml") {
    root.push([/^\s*\[\[?[^\]\n]+\]\]?/, "type.identifier"]);
  }
  if (language.id === "dockerfile") {
    root.push([/^\s*[A-Z]{2,}\b/, { cases: { "@keywords": "keyword", "@default": "identifier" } }]);
  }
  if (language.id === "vue" || language.id === "svelte" || language.syntaxProfile === "html" || language.syntaxProfile === "markup") {
    root.push([/<\/?[A-Za-z_][\w.:-]*/, "tag"]);
    root.push([/\/?>/, "tag"]);
  }

  root.push([/"/, "string", "@stringDouble"]);
  if (syntax.singleQuoteString) root.push([/'/, "string", "@stringSingle"]);
  if (syntax.backtickString) root.push([/`/, "string", "@stringBacktick"]);
  root.push([/0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"]);
  root.push([/[A-Za-z_][\w-]*/, { cases: { "@keywords": "keyword", "@builtins": "type.identifier", "@default": "identifier" } }]);
  root.push([/[{}()[\]]/, "@brackets"]);

  return {
    keywords: [...language.keywords],
    builtins: [...language.builtins],
    tokenizer,
  };
}

function registerLanguageGrammarInMonaco(monaco: MonacoApi, language: SourceLanguage, registeredCustomIds: Set<string>): void {
  if (typeof monaco.languages.register !== "function") return;
  const existing = new Set((monaco.languages.getLanguages?.() || []).map((item) => item.id));
  const shouldRegister = !existing.has(language.id) || (Boolean(language.custom) && !registeredCustomIds.has(language.id));
  if (!shouldRegister) return;
  if (!existing.has(language.id)) {
    monaco.languages.register({
      id: language.id,
      aliases: [language.name, language.id],
      extensions: language.extensions.map((ext) => `.${ext}`),
      ...(language.filenames?.length ? { filenames: [...language.filenames] } : {}),
    });
  }
  if (typeof monaco.languages.setLanguageConfiguration === "function") {
    monaco.languages.setLanguageConfiguration(language.id, buildLanguageConfiguration(language));
  }
  if (typeof monaco.languages.setMonarchTokensProvider === "function") {
    monaco.languages.setMonarchTokensProvider(language.id, buildMonarchTokensProvider(language));
  }
  if (language.custom) registeredCustomIds.add(language.id);
}

/** Installs providers and owns the complete lifecycle of non-Java documents. */
export function registerPolyglotLanguageProviders(
  monaco: MonacoApi,
  api: KiwiApi,
  getRootForModel: (model: Monaco.editor.ITextModel) => string,
  getCommitCharacters: () => string = () => "(.;",
): PolyglotLanguageController {
  const bridge: PolyglotApi | undefined = api.polyglot;
  const disposables: Monaco.IDisposable[] = [];
  const tracked = new Map<string, TrackedModel>();
  const resolvedItems = new WeakMap<Monaco.languages.CompletionItem, { model: Monaco.editor.ITextModel; item: any }>();
  const resolvedCodeActions = new WeakMap<Monaco.languages.CodeAction, { model: Monaco.editor.ITextModel; action: any }>();
  const semanticLegends = new Map<string, Monaco.languages.SemanticTokensLegend>();
  const semanticRegistrations = new Map<string, Monaco.IDisposable>();
  const registeredProviderIds = new Set<string>();
  const registeredCustomGrammars = new Set<string>();
  let disposed = false;
  let requestSequence = 0;
  const owner = "kiwi-polyglot";
  const clearBundledDiagnostics = (state:TrackedModel) => {
    if(!state.available || !['javascript','typescript'].includes(state.languageId))return;
    for(const bundled of ['javascript','typescript'])if(monaco.editor.getModelMarkers?.({owner:bundled,resource:state.model.uri}).length)monaco.editor.setModelMarkers(state.model,bundled,[]);
  };
  if(monaco.editor.onDidChangeMarkers)disposables.push(monaco.editor.onDidChangeMarkers(uris=>{for(const uri of uris){const state=tracked.get(uri.toString());if(state)clearBundledDiagnostics(state);}}));

  const syncAllMonacoGrammars = () => {
    for (const lang of allSourceLanguages()) {
      if (lang.id === "java") continue;
      registerLanguageGrammarInMonaco(monaco, lang, registeredCustomGrammars);
    }
  };
  syncAllMonacoGrammars();

  const release = (state: TrackedModel) => {
    if (state.released) return state.closing || Promise.resolve(true);
    state.released = true;
    clearTimeout(state.timer);
    state.listeners.forEach((listener) => listener.dispose());
    if (tracked.get(state.model.uri.toString()) === state) tracked.delete(state.model.uri.toString());
    monaco.editor.setModelMarkers(state.model, owner, []);
    // A model can close while initialize is still in flight. Close after the
    // final synchronization, so a late open cannot leave a ghost document.
    state.closing = state.queue.catch(() => false).then(async () => {
      await bridge?.close({ root: state.root, file: state.model.uri.fsPath });
      return true;
    }).catch(() => false);
    return state.closing;
  };

  const sync = (state: TrackedModel): Promise<boolean> => {
    clearTimeout(state.timer);
    state.timer = undefined;
    state.queue = state.queue.catch(() => false).then(async () => {
      if (state.released || disposed || !bridge || state.model.isDisposed()) return false;
      const version = state.model.getVersionId();
      const text = state.model.getValue();
      if (!state.available) {
        if (state.lastAttempt && Date.now() - state.lastAttempt < 3_000) return false;
        state.lastAttempt = Date.now();
        reportCompletionStatus(state.model.uri.fsPath, "server-starting", "", "server");
        const result = await bridge.open({ root: state.root, file: state.model.uri.fsPath, text, languageId: state.languageId, modelVersion:version });
        state.available = Boolean(result.available);
        const legend = (result as any)?.capabilities?.semanticTokensProvider?.legend;
        if (legend?.tokenTypes?.length) updateSemanticLegend(state.languageId, legend);
        reportCompletionStatus(state.model.uri.fsPath, result.available ? "ready" : result.status === "missing" || result.status === "disabled" ? "server-missing" : "server-error", result.reason || "", "server");
        if (state.available) state.syncedVersion = version;
      } else if (version !== state.syncedVersion) {
        const changed = await bridge.change({ root: state.root, file: state.model.uri.fsPath, text, modelVersion:version });
        if (changed) state.syncedVersion = version;
        else { state.available = false; state.lastAttempt = 0; }
      }
      clearBundledDiagnostics(state);
      return state.available;
    }).catch(() => { state.available = false; reportCompletionStatus(state.model.uri.fsPath, "server-error", "", "server"); return false; });
    return state.queue;
  };

  const track = (model: Monaco.editor.ITextModel, force = false): TrackedModel | undefined => {
    const key = model.uri.toString();
    const languageId = model.getLanguageId();
    const root = getRootForModel(model);
    const previous = tracked.get(key);
    if (!root || model.uri.scheme !== "file" || !isPolyglotLanguage(languageId)) {
      if (previous) release(previous);
      return undefined;
    }
    if (previous && previous.root === root && previous.languageId === languageId && !force) return previous;
    const closing = previous ? release(previous) : null;
    const state: TrackedModel = { model, root, languageId, available: false, warmed: false, syncedVersion: 0, lastAttempt: 0, queue: Promise.resolve(false), listeners: [], released: false };
    tracked.set(key, state);
    state.listeners.push(model.onDidChangeContent(() => {
      clearTimeout(state.timer);
      state.completionCache = undefined;
      monaco.editor.setModelMarkers(state.model, owner, []);
      state.timer = setTimeout(() => { void sync(state); }, 80);
    }), model.onWillDispose(() => release(state)));
    // Preserve close-before-reopen order when settings/root association change.
    if (closing) state.queue = closing.then(() => false);
    void sync(state);
    return state;
  };

  const retriggerSuggest = (
    model: Monaco.editor.ITextModel,
    cursor: Monaco.IPosition,
    version: number,
  ) => {
    if (disposed || model.isDisposed() || model.getVersionId() !== version) return;
    const editor = monaco.editor.getEditors?.().find((candidate) => candidate.getModel() === model);
    const at = editor?.getPosition();
    if (!editor || !at || at.lineNumber !== cursor.lineNumber || at.column !== cursor.column) return;
    if (!editor.hasTextFocus?.()) return;
    editor.trigger("kiwi.polyglot", "editor.action.triggerSuggest", {});
  };

  const requestCompletion = async (
    model: Monaco.editor.ITextModel,
    cursor: Monaco.IPosition,
    context: Monaco.languages.CompletionContext,
    hasLocal: boolean,
    token?: Monaco.CancellationToken,
  ): Promise<{ result: any; timedOut: boolean }> => {
    const state = track(model);
    if (!state || !bridge || token?.isCancellationRequested) return { result: null, timedOut: false };
    const version = model.getVersionId();
    const cached = state.completionCache;
    if (cached && cached.version === version && cached.line === cursor.lineNumber
      && cached.column === cursor.column && cached.triggerCharacter === context.triggerCharacter) {
      return { result: cached.result, timedOut: false };
    }
    const requestId = `polyglot-${Date.now()}-${++requestSequence}`;
    let cancelled = false;
    let totalTimer: ReturnType<typeof setTimeout> | undefined;
    let paintTimer: ReturnType<typeof setTimeout> | undefined;
    let resolveCancelled: (outcome: { result: any; timedOut: boolean }) => void = () => undefined;
    const cancellation = new Promise<{ result: any; timedOut: boolean }>((resolve) => { resolveCancelled = resolve; });
    const cancel = (timedOut = false) => {
      if (cancelled) return;
      cancelled = true;
      resolveCancelled({ result: null, timedOut });
      void bridge.cancel(requestId).catch(() => undefined);
    };
    const subscription = token?.onCancellationRequested(() => cancel(false));
    const maxBudget = state.available ? 4_000 : 6_000;
    const isAutoPrefixWithLocal = hasLocal && !context.triggerCharacter && context.triggerKind !== 0 && state.warmed;
    const paintBudget = isAutoPrefixWithLocal ? 800 : maxBudget;
    const isStillValid = () =>
      !disposed && !cancelled && !model.isDisposed()
      && model.getVersionId() === version && tracked.get(model.uri.toString()) === state;
    const task = (async () => {
      if (!await sync(state) || !isStillValid()) return { result: null, timedOut: false };
      const result = await bridge.request({
        root: state.root,
        file: model.uri.fsPath,
        languageId: state.languageId,
        method: "textDocument/completion",
        params: {
          textDocument: { uri: model.uri.toString() },
          position: lspPosition(cursor),
          context: { triggerKind: context.triggerKind + 1, triggerCharacter: context.triggerCharacter },
        },
        requestId,
      });
      if (!isStillValid()) return { result: null, timedOut: false };
      state.warmed = true;
      state.completionCache = {
        version,
        line: cursor.lineNumber,
        column: cursor.column,
        triggerCharacter: context.triggerCharacter,
        result,
      };
      return { result, timedOut: false };
    })().catch(() => ({ result: null, timedOut: false })).finally(() => {
      clearTimeout(totalTimer);
      subscription?.dispose();
    });
    const hardTimeout = new Promise<{ result: any; timedOut: boolean }>((resolve) => {
      totalTimer = setTimeout(() => { cancel(true); resolve({ result: null, timedOut: true }); }, maxBudget);
    });
    if (paintBudget >= maxBudget) {
      return Promise.race([task, cancellation, hardTimeout]);
    }
    let fastPainted = false;
    const fastPaint = new Promise<{ result: any; timedOut: boolean }>((resolve) => {
      paintTimer = setTimeout(() => {
        fastPainted = true;
        resolve({ result: null, timedOut: true });
      }, paintBudget);
    });
    void task.then((outcome) => {
      if (fastPainted && outcome.result && isStillValid()) {
        retriggerSuggest(model, cursor, version);
      }
    });
    try {
      return await Promise.race([task, cancellation, fastPaint, hardTimeout]);
    } finally {
      clearTimeout(paintTimer);
    }
  };

  const request = async (model: Monaco.editor.ITextModel, method: string, params: Record<string, unknown>, token?: Monaco.CancellationToken, budget = 5_000): Promise<any> => {
    const state = track(model);
    if (!state || !bridge || token?.isCancellationRequested) return null;
    const version = model.getVersionId();
    const requestId = `polyglot-${Date.now()}-${++requestSequence}`;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveCancelled: (value: null) => void = () => undefined;
    const cancellation = new Promise<null>((resolve) => { resolveCancelled = resolve; });
    const cancel = () => { cancelled = true; resolveCancelled(null); void bridge.cancel(requestId).catch(() => undefined); };
    const subscription = token?.onCancellationRequested(cancel);
    try {
      const task = (async () => {
        if (!await sync(state) || cancelled || state.released) return null;
        return bridge.request({ root: state.root, file: model.uri.fsPath, languageId: state.languageId, method, params: ["completionItem/resolve", "codeAction/resolve"].includes(method) ? params : { textDocument: { uri: model.uri.toString() }, ...params }, requestId });
      })();
      const result = await Promise.race([task, cancellation, new Promise<null>((resolve) => {
        timer = setTimeout(() => { cancel(); resolve(null); }, budget);
      })]);
      return !cancelled && !model.isDisposed() && model.getVersionId() === version && tracked.get(model.uri.toString()) === state ? result : null;
    } catch { return null; }
    finally { clearTimeout(timer); subscription?.dispose(); }
  };

  const isEntryLine = (languageId: string, text: string, lineNum: number): boolean => {
    if (languageId === "python") return /^\s*def\s+main\s*\(/.test(text) || /^\s*if\s+__name__\s*==\s*['"]__main__['"]/.test(text);
    if (languageId === "kotlin" || languageId === "swift") return /^\s*fun\s+main\s*\(/.test(text) || /^\s*@main\b/.test(text);
    if (["rust", "zig", "v", "gleam"].includes(languageId)) return /^\s*(?:pub\s+)?fn\s+main\s*\(/.test(text);
    if (languageId === "odin") return /^\s*main\s*::\s*proc\s*\(/.test(text);
    if (languageId === "go") return /^\s*func\s+main\s*\(/.test(text);
    if (languageId === "c" || languageId === "cpp" || languageId === "dart") return /^\s*(?:int|void|Future<void>)\s+main\s*\(/.test(text);
    if (languageId === "csharp") return /^\s*(?:static\s+)?(?:void|int|async\s+Task(?:<int>)?)\s+Main\s*\(/.test(text) || /^\s*Console\.(?:WriteLine|Write)\s*\(/.test(text);
    if (languageId === "lua") return /^\s*(?:local\s+)?function\s+main\s*\(/.test(text) || /^\s*main\s*\(\s*\)/.test(text);
    if (languageId === "php") return /^\s*function\s+main\s*\(/.test(text) || (lineNum === 1 && /^\s*<\?php/.test(text));
    if (languageId === "haskell") return /^main\s*=/.test(text);
    if (languageId === "nim") return /^\s*when\s+isMainModule\s*:/.test(text);
    if (languageId === "fsharp") return /^\s*\[<EntryPoint>\]/.test(text);
    if (languageId === "groovy") return /^\s*(?:static\s+void\s+main|def\s+main)\s*\(/.test(text);
    return false;
  };

  const updateSemanticLegend = (languageId: string, legend: any) => {
    if (disposed || typeof monaco.languages.registerDocumentSemanticTokensProvider !== "function") return;
    if (!Array.isArray(legend?.tokenTypes) || !legend.tokenTypes.length) return;
    const normalized: Monaco.languages.SemanticTokensLegend = {
      tokenTypes: [...legend.tokenTypes],
      tokenModifiers: Array.isArray(legend.tokenModifiers) ? [...legend.tokenModifiers] : [],
    };
    const previous = semanticLegends.get(languageId);
    if (previous && JSON.stringify(previous) === JSON.stringify(normalized)) return;
    semanticLegends.set(languageId, normalized);
    semanticRegistrations.get(languageId)?.dispose();
    semanticRegistrations.set(languageId, monaco.languages.registerDocumentSemanticTokensProvider(languageId, {
      getLegend: () => semanticLegends.get(languageId) || { tokenTypes: [], tokenModifiers: [] },
      provideDocumentSemanticTokens: async (model, _lastResultId, token) => {
        if (!semanticLegends.get(languageId)?.tokenTypes?.length) return null;
        const result = await request(model, "textDocument/semanticTokens/full", {}, token, 5_000);
        if (!result?.data?.length) return null;
        return { resultId: result.resultId, data: Uint32Array.from(result.data) };
      },
      releaseDocumentSemanticTokens: () => undefined,
    }));
  };

  const registerProvidersForLanguage = (languageId: string) => {
    if (registeredProviderIds.has(languageId)) return;
    registeredProviderIds.add(languageId);
    disposables.push(monaco.languages.registerCompletionItemProvider(languageId, {
      triggerCharacters: [".", ":", ">", "$", "@"],
      provideCompletionItems: async (model, cursor, context, token) => {
        const version = model.getVersionId();
        const word = model.getWordUntilPosition(cursor);
        const lineContent = model.getLineContent(cursor.lineNumber);
        const range = { startLineNumber: cursor.lineNumber, startColumn: word.startColumn, endLineNumber: cursor.lineNumber, endColumn: word.endColumn };
        // Monaco's default PHP word boundaries exclude leading `$`, which caused `$user` completions to insert `$$user`.
        const phpDollarRange = languageId === "php" && word.startColumn > 1 && lineContent[word.startColumn - 2] === "$"
          ? { startLineNumber: cursor.lineNumber, startColumn: word.startColumn - 1, endLineNumber: cursor.lineNumber, endColumn: word.endColumn }
          : range;
        const before = lineContent.slice(0, cursor.column - 1);
        const local = fallbackSuggestions(languageId, model.getValue(), before);
        const { result, timedOut } = await requestCompletion(model, cursor, context, local.length > 0, token);
        if (model.isDisposed() || model.getVersionId() !== version || token.isCancellationRequested) return { suggestions: [] };
        const items = Array.isArray(result) ? result : result?.items || [];
        const allowedCommitChars = getCommitCharacters();
        const suggestions: Monaco.languages.CompletionItem[] = [];
        const remoteNames = new Set<string>();
        for (const item of items) {
          const itemInsert = String(item?.textEdit?.newText ?? item?.textEditText ?? item?.insertText ?? item?.label ?? "");
          const fallbackForItem = !item?.textEdit && languageId === "php" && itemInsert.startsWith("$") ? phpDollarRange : range;
          const mapped = completionFromLsp(monaco, item, result?.itemDefaults, fallbackForItem, allowedCommitChars);
          if (!mapped) continue;
          remoteNames.add(item.label);
          resolvedItems.set(mapped, { model, item: { ...item, data: item.data ?? result?.itemDefaults?.data } });
          suggestions.push(mapped);
        }
        const localKeys = new Set<string>();
        for (const item of local) {
          const key = `${item.label}:${item.kind}`;
          if (remoteNames.has(item.label) || localKeys.has(key)) continue;
          localKeys.add(key);
          const itemRange = languageId === "php" && item.insertText.startsWith("$") ? phpDollarRange : range;
          suggestions.push({ label: item.label, insertText: item.insertText, kind: monaco.languages.CompletionItemKind[item.kind], range: itemRange, detail: item.detail, insertTextRules: item.snippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined, sortText: `z-${item.kind === "Variable" ? "0" : item.kind === "Snippet" ? "1" : "2"}-${item.label}` });
        }
        return { suggestions, incomplete: timedOut || Boolean(result?.isIncomplete) || !tracked.get(model.uri.toString())?.available };
      },
      resolveCompletionItem: async (item, token) => {
        const original = resolvedItems.get(item);
        if (!original) return item;
        const state = track(original.model);
        if (!state || !bridge || token.isCancellationRequested) return item;
        const resolved = await request(original.model, "completionItem/resolve", original.item, token, 2_000);
        if (!resolved) return item;
        return completionFromLsp(monaco, { ...original.item, ...resolved }, {}, item.range as Monaco.IRange, getCommitCharacters()) || item;
      },
    }));
    disposables.push(monaco.languages.registerHoverProvider(languageId, {
      provideHover: async (model, cursor, token) => {
        const result = await request(model, "textDocument/hover", { position: lspPosition(cursor) }, token);
        const contents = documentation(result?.contents);
        return contents.length ? { contents, range: result.range ? lspRange(result.range) : undefined } : null;
      },
    }));
    disposables.push(monaco.languages.registerDefinitionProvider(languageId, {
      provideDefinition: async (model, cursor, token) => {
        const result = await request(model, "textDocument/definition", { position: lspPosition(cursor) }, token);
        if (!result) return null;
        return (Array.isArray(result) ? result : [result]).flatMap((item) => {
          const uri = item.targetUri || item.uri;
          const range = item.targetSelectionRange || item.targetRange || item.range;
          return typeof uri === "string" && range ? [{ uri: monaco.Uri.parse(uri), range: lspRange(range) }] : [];
        });
      },
    }));
    disposables.push(monaco.languages.registerReferenceProvider(languageId, {
      provideReferences: async (model, cursor, context, token) => {
        const result = await request(model, "textDocument/references", { position: lspPosition(cursor), context: { includeDeclaration: context.includeDeclaration } }, token);
        return (Array.isArray(result) ? result : []).filter((item) => item.uri && item.range).map((item) => ({ uri: monaco.Uri.parse(item.uri), range: lspRange(item.range) }));
      },
    }));
    disposables.push(monaco.languages.registerDocumentFormattingEditProvider(languageId, {
      provideDocumentFormattingEdits: async (model, options, token) => {
        const result = await request(model, "textDocument/formatting", { options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } }, token, 10_000);
        return Array.isArray(result) ? result.map(textEdit) : [];
      },
    }));
    if (typeof monaco.languages.registerDocumentRangeFormattingEditProvider === "function") {
      disposables.push(monaco.languages.registerDocumentRangeFormattingEditProvider(languageId, {
        provideDocumentRangeFormattingEdits: async (model, range, options, token) => {
          const result = await request(model, "textDocument/rangeFormatting", { range: lspRangeFromMonaco(range), options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } }, token, 10_000);
          return Array.isArray(result) ? result.map(textEdit) : [];
        },
      }));
    }
    if (typeof monaco.languages.registerCodeActionProvider === "function") {
      disposables.push(monaco.languages.registerCodeActionProvider(languageId, {
        provideCodeActions: async (model, range, context, token) => {
          const lspDiagnostics = (context.markers || []).map((marker) => ({
            range: lspRangeFromMonaco(marker),
            severity: marker.severity === monaco.MarkerSeverity.Error ? 1 : marker.severity === monaco.MarkerSeverity.Warning ? 2 : marker.severity === monaco.MarkerSeverity.Hint ? 4 : 3,
            code: marker.code,
            source: marker.source,
            message: marker.message,
          }));
          const result = await request(model, "textDocument/codeAction", {
            range: lspRangeFromMonaco(range),
            context: {
              diagnostics: lspDiagnostics,
              ...(context.only ? { only: [context.only] } : {}),
              triggerKind: context.trigger,
            },
          }, token, 5_000);
          const items = Array.isArray(result) ? result : [];
          const actions: Monaco.languages.CodeAction[] = [];
          for (const item of items) {
            if (!item || typeof item.title !== "string" || item.disabled) continue;
            const edit = lspWorkspaceEditToMonaco(monaco, item.edit);
            if (!edit && !item.data) continue;
            const action: Monaco.languages.CodeAction = {
              title: item.title,
              kind: item.kind,
              diagnostics: context.markers,
              isPreferred: Boolean(item.isPreferred),
              ...(edit ? { edit } : {}),
            };
            resolvedCodeActions.set(action, { model, action: item });
            actions.push(action);
          }
          return { actions, dispose: () => undefined };
        },
        resolveCodeAction: async (action, token) => {
          if (action.edit) return action;
          const original = resolvedCodeActions.get(action);
          if (!original) return action;
          const resolved = await request(original.model, "codeAction/resolve", original.action, token, 3_000);
          const edit = resolved?.edit ? lspWorkspaceEditToMonaco(monaco, resolved.edit) : undefined;
          return edit ? { ...action, edit } : action;
        },
      }));
    }
    disposables.push(monaco.languages.registerDocumentSymbolProvider(languageId, {
      provideDocumentSymbols: async (model, token) => {
        const result = await request(model, "textDocument/documentSymbol", {}, token);
        const mapSymbol = (item: any): Monaco.languages.DocumentSymbol => ({ name: item.name, detail: item.detail || "", kind: Math.max(0, (item.kind || 1) - 1), tags: item.tags || [], range: lspRange(item.range || item.location.range), selectionRange: lspRange(item.selectionRange || item.range || item.location.range), children: item.children?.map(mapSymbol) });
        return Array.isArray(result) ? result.map(mapSymbol) : [];
      },
    }));
    disposables.push(monaco.languages.registerSignatureHelpProvider(languageId, {
      signatureHelpTriggerCharacters: ["(", ","],
      provideSignatureHelp: async (model, cursor, token) => {
        const result = await request(model, "textDocument/signatureHelp", { position: lspPosition(cursor) }, token);
        if (!result?.signatures?.length) return null;
        return { value: { activeSignature: result.activeSignature || 0, activeParameter: result.activeParameter || 0, signatures: result.signatures.map((signature: any) => ({ label: signature.label, documentation: documentation(signature.documentation)[0], parameters: (signature.parameters || []).map((parameter: any) => ({ label: parameter.label, documentation: documentation(parameter.documentation)[0] })) })) }, dispose: () => undefined };
      },
    }));
    if (typeof monaco.languages.registerCodeLensProvider === "function") {
      disposables.push(monaco.languages.registerCodeLensProvider(languageId, {
        provideCodeLenses: (model) => {
          const lenses: Monaco.languages.CodeLens[] = [];
          const lines = model.getLinesContent();
          for (let i = 0; i < lines.length; i++) {
            const text = lines[i];
            const lineNum = i + 1;
            if (isEntryLine(languageId, text, lineNum)) {
              lenses.push({
                range: new monaco.Range(lineNum, 1, lineNum, 1),
                command: {
                  id: "kiwi.runPolyglotLens",
                  title: "▶ Run",
                  arguments: [model.uri.fsPath, languageId],
                },
              });
            }
          }
          return { lenses, dispose: () => {} };
        },
      }));
    }
  };

  for (const language of allPolyglotLanguages()) {
    registerProvidersForLanguage(language.id);
  }
  for (const language of allSourceLanguages()) {
    if (language.custom) registerProvidersForLanguage(language.id);
  }

  if (bridge) disposables.push({ dispose: bridge.onDiagnostics((payload) => {
    let state = tracked.get(payload.uri);
    if (!state) {
      try {
        const fileKey = languageModelPathKey(monaco.Uri.parse(payload.uri).fsPath);
        state = [...tracked.values()].find((entry) => languageModelPathKey(entry.model.uri.fsPath) === fileKey);
      } catch { return; }
    }
    if (!state || state.released || languageModelPathKey(state.root) !== languageModelPathKey(payload.root) || state.languageId !== payload.languageId) return;
    // A didChange is queued after a keystroke. Avoid reattaching old diagnostics
    // to text that the server has not seen yet.
    if (state.model.getVersionId() !== state.syncedVersion || (payload.modelVersion !== undefined && payload.modelVersion !== state.model.getVersionId())) return;
    monaco.editor.setModelMarkers(state.model, owner, (payload.diagnostics || []).map((item: any): Monaco.editor.IMarkerData => ({
      ...lspRange(item.range), message: String(item.message || ""),
      severity: item.severity === 1 ? monaco.MarkerSeverity.Error : item.severity === 2 ? monaco.MarkerSeverity.Warning : item.severity === 4 ? monaco.MarkerSeverity.Hint : monaco.MarkerSeverity.Info,
      source: item.source || languageDisplayName(payload.languageId), code: item.code === undefined ? undefined : String(item.code),
      tags: item.tags,
    })));
  }) });
  if (bridge) disposables.push({ dispose: bridge.onStatus((payload) => {
    const legend = (payload as any)?.capabilities?.semanticTokensProvider?.legend;
    if (legend?.tokenTypes?.length) updateSemanticLegend(payload.languageId, legend);
    if (payload.available || !["stopped", "error", "missing", "disabled"].includes(payload.status)) return;
    for (const state of tracked.values()) {
      if (state.root !== payload.root || state.languageId !== payload.languageId) continue;
      state.available = false;
      state.lastAttempt = payload.status === "stopped" ? 0 : Date.now();
      monaco.editor.setModelMarkers(state.model, owner, []);
    }
  }) });
  disposables.push(monaco.editor.onDidCreateModel((model) => { track(model); }));
  disposables.push(monaco.editor.onDidChangeModelLanguage(({ model }) => { track(model); }));
  monaco.editor.getModels().forEach((model) => { track(model); });

  return {
    refreshModels(force = true) { if (!disposed) monaco.editor.getModels().forEach((model) => { track(model, force); }); },
    syncCustomLanguages(definitions) {
      if (disposed) return;
      setCustomLanguages(definitions);
      syncAllMonacoGrammars();
      for (const lang of allSourceLanguages()) {
        if (lang.externalServer || lang.custom) registerProvidersForLanguage(lang.id);
      }
      for (const model of monaco.editor.getModels()) {
        if (model.uri.scheme === "file" && typeof monaco.editor.setModelLanguage === "function") {
          const nextId = editorLanguageFromPath(model.uri.fsPath);
          if (nextId && nextId !== model.getLanguageId()) {
            monaco.editor.setModelLanguage(model, nextId);
          }
        }
        track(model, true);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      [...tracked.values()].forEach(release);
      semanticRegistrations.forEach((item) => item.dispose());
      semanticRegistrations.clear();
      disposables.forEach((item) => item.dispose());
    },
  };
}
