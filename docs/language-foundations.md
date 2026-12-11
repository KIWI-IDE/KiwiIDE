# Project environments, diagnostics and tests

## One environment per project

Open **Settings → Languages & language servers → Project environment**.
Choose a tool and enter its complete executable path, or leave the field empty
for automatic detection. Apply the changes and use **Check saved environment**
to inspect the resolved paths.

Run/build actions, test adapters, language servers and newly opened terminals
receive the same project environment. Python also detects `.venv` and `venv`.
An explicit Python selection takes priority over automatic environment detection.
Select Java SDKs in the existing **Java & SDKs** settings; Java builds and
terminals use that project SDK. JDT LS may need a newer Java runtime to run the
server itself while analyzing a project that targets an older Java release.

Existing terminals keep their original environment. Open a new terminal after
applying changes. Language servers restart when the project environment changes.
Python analysis follows the selected interpreter and the project's Pyright
configuration. PHP has an optional analysis-version override. Other language
targets remain controlled by their build and language-server configuration.

Project variables and executable selections are stored in `.kiwi/project.json`.
Environment values are plain text; keep credentials in your system's secret
storage. A missing explicitly selected executable produces an error instead of
silently switching to another compiler or interpreter.

## Diagnostic sources

Problems show the actual language-server source. The active file's Problems
toolbar indicates whether checking is in progress, a language server is being
used, or only basic syntax checking is available.

Versioned diagnostics for an older document are discarded. Editor markers are
cleared while edits are synchronized and when their server stops. An available
language server takes priority over Kiwi's basic syntax heuristics. For
JavaScript and TypeScript, project-aware server diagnostics take priority over
the bundled editor worker's diagnostics for the same model.

Basic syntax checking remains available when a language server is missing. It
is a fallback and does not replace a compiler or language-server analysis.

## Shared test explorer

Open the **Tests** activity. Refresh to discover tests without importing or
executing project code. Select a suite, file or supported individual test to
run it. Expand a result to inspect failure details, open its source location
when available, or run it again. **Rerun failed tests** selects failed cases;
Java/Gradle/Maven reruns the affected test classes.
**Copy error and stack trace** copies the test name and full failure text, with
success or failure feedback, in both the workbench and detached test window.

| Project/framework | Results |
| --- | --- |
| Java/Kotlin with Maven or Gradle | Existing JUnit discovery and XML reports; Kotlin test source discovery is included. |
| Python unittest | Individual outcomes, traceback, file and source line through the selected interpreter. |
| Python pytest | JUnit XML outcomes, parameterized test names and selected test execution. |
| Node's test runner | JUnit XML outcomes and file/test selection. |
| Vitest/Jest | Project-local runner, JSON results and exact-name selection. |
| Go | JSON test events and selected test/package execution. |
| Rust Cargo or plain rustc | Stable text outcomes and exact reported test-name selection. |
| PHP PHPUnit | JUnit XML results from the project's vendor installation. |
| .NET | TRX results. |
| CMake/CTest | JUnit XML results after configuring and building. |
| Other existing test commands | An explicitly labeled aggregate command result when individual results are unavailable. |

Missing tools, malformed reports and runners that produce no individual results
for a structured adapter are shown as failures. Unsupported script languages
require a configured test runner instead of executing the regular application
and presenting that as a successful test.

The existing test history works across these adapters. Coverage currently remains
limited to the existing Maven/Gradle JaCoCo integration.

## Other frameworks and languages

Use **Custom test runner** in the project environment settings. Select an
executable, provide arguments one per line, and choose either **JUnit XML report**
or **Command exit status (aggregate)**. No shell command concatenation is used.

- `{report}` is replaced with a fresh report-file path for that run.
- `{file}` enables selected-file execution.
- `{name}` enables selected-test execution.

The runner must implement the selected filters and write its report to the given
path. Leave the custom executable empty to restore automatic framework detection.

## Verification

Run `npm run test:language-foundations` after `npm run build:compile` for the
Electron/terminal/UI smoke. The service tests also run real Node, Vitest and
available Python interpreters, test report parsing, environment isolation,
multiple selected reruns, custom JUnit runners and stale LSP diagnostics.

Adapter references: [Node test reporters](https://nodejs.org/api/test.html#test-reporters),
[Vitest reporters](https://vitest.dev/guide/reporters),
[Go test event format](https://go.dev/src/cmd/test2json/main.go),
[Pyright settings](https://github.com/microsoft/pyright/blob/main/docs/settings.md),
[Intelephense configuration](https://intelephense.net/docs).
