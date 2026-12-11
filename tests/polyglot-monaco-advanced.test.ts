import { afterEach, describe, expect, it, vi } from "vitest";
import { registerPolyglotLanguageProviders } from "../src/language/polyglot-monaco";
const { serverForLanguage } = require("../electron/services/polyglot-server-catalog.cjs");

const controllers: Array<{ dispose: () => void }> = [];

afterEach(() => {
  controllers.splice(0).forEach((c) => c.dispose());
});

describe("polyglot Monaco CodeActions, SemanticTokens, and Vue/Svelte LSP catalog", () => {
  it("registers Vue and Svelte language servers in the catalog", () => {
    const vue = serverForLanguage("vue");
    const svelte = serverForLanguage("svelte");
    expect(vue).toMatchObject({ id: "vue", npmPackage: "@vue/language-server" });
    expect(svelte).toMatchObject({ id: "svelte", npmPackage: "svelte-language-server" });
  });

  it("resolves deferred LSP CodeActions and updates SemanticTokens legends dynamically", async () => {
    const codeActionProviders = new Map<string, any>();
    const semanticProviders = new Map<string, any>();
    const statusListeners: Array<(payload: any) => void> = [];
    const disposable = () => ({ dispose: () => undefined });

    const model = {
      uri: { scheme: "file", fsPath: "C:\\proj\\main.py", toString: () => "file:///C:/proj/main.py" },
      getLanguageId: () => "python",
      getValue: () => "import unused\nx = 1\n",
      getVersionId: () => 1,
      onDidChangeContent: disposable,
      onWillDispose: disposable,
      isDisposed: () => false,
    } as any;

    const monaco = {
      languages: {
        getLanguages: () => [{ id: "python" }, { id: "vue" }, { id: "svelte" }],
        CompletionItemKind: { Text: 0, Function: 1, Class: 5, Variable: 4, Keyword: 17, Snippet: 27, Module: 8, Property: 9 },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider: disposable,
        registerHoverProvider: disposable,
        registerDefinitionProvider: disposable,
        registerReferenceProvider: disposable,
        registerDocumentFormattingEditProvider: disposable,
        registerDocumentRangeFormattingEditProvider: disposable,
        registerDocumentSymbolProvider: disposable,
        registerSignatureHelpProvider: disposable,
        registerCodeActionProvider: (id: string, provider: any) => {
          codeActionProviders.set(id, provider);
          return disposable();
        },
        registerDocumentSemanticTokensProvider: (id: string, provider: any) => {
          semanticProviders.set(id, provider);
          return disposable();
        },
      },
      editor: {
        getModels: () => [model],
        onDidCreateModel: disposable,
        onDidChangeModelLanguage: disposable,
        setModelMarkers: vi.fn(),
      },
      MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
      Uri: { parse: (uri: string) => ({ fsPath: decodeURIComponent(uri.replace(/^file:\/\/\//, "")).replace(/\//g, "\\"), toString: () => uri }) },
    } as any;

    const requests: any[] = [];
    const api = {
      polyglot: {
        open: vi.fn(async () => ({
          available: true,
          status: "ready",
          capabilities: {
            semanticTokensProvider: {
              legend: { tokenTypes: ["variable", "function"], tokenModifiers: ["declaration"] },
            },
          },
        })),
        change: vi.fn(async () => true),
        close: vi.fn(async () => true),
        cancel: vi.fn(async () => true),
        request: vi.fn(async (payload: any) => {
          requests.push(payload);
          if (payload.method === "textDocument/codeAction") {
            return [{
              title: "Remove unused import",
              kind: "quickfix",
              isPreferred: true,
              data: { id: 99 },
            }];
          }
          if (payload.method === "codeAction/resolve") {
            return {
              title: "Remove unused import",
              edit: {
                changes: {
                  "file:///C:/proj/main.py": [{
                    range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } },
                    newText: "",
                  }],
                },
              },
            };
          }
          if (payload.method === "textDocument/semanticTokens/full") {
            return { resultId: "v1", data: [0, 0, 6, 0, 1] };
          }
          return null;
        }),
        onDiagnostics: vi.fn(() => () => undefined),
        onStatus: vi.fn((cb: any) => {
          statusListeners.push(cb);
          return () => undefined;
        }),
      },
    } as any;

    const controller = registerPolyglotLanguageProviders(monaco, api, () => "C:\\proj");
    controllers.push(controller);

    const token = { isCancellationRequested: false, onCancellationRequested: disposable } as any;
    const caProvider = codeActionProviders.get("python");
    expect(caProvider).toBeDefined();

    const list = await caProvider.provideCodeActions(
      model,
      { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 10 },
      { markers: [{ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 10, severity: 4, message: "Unused" }], trigger: 1 },
      token,
    );
    expect(list.actions).toHaveLength(1);
    expect(list.actions[0]).toMatchObject({ title: "Remove unused import", kind: "quickfix", isPreferred: true });

    const resolved = await caProvider.resolveCodeAction(list.actions[0], token);
    expect(resolved.edit.edits).toHaveLength(1);
    expect(resolved.edit.edits[0].textEdit.text).toBe("");

    // Also verify status-driven semantic legend registration + token retrieval
    statusListeners[0]({
      root: "C:\\proj",
      languageId: "python",
      available: true,
      status: "ready",
      capabilities: {
        semanticTokensProvider: {
          legend: { tokenTypes: ["variable", "function"], tokenModifiers: ["declaration"] },
        },
      },
    });
    const semProvider = semanticProviders.get("python");
    expect(semProvider).toBeDefined();
    expect(semProvider.getLegend()).toEqual({ tokenTypes: ["variable", "function"], tokenModifiers: ["declaration"] });
    const tokens = await semProvider.provideDocumentSemanticTokens(model, undefined, token);
    expect(Array.from(tokens.data)).toEqual([0, 0, 6, 0, 1]);
  });
});
