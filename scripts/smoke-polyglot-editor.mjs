import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** Real editor smoke: language detection and visible completion for every family. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electron = require(path.join(root, "node_modules", "electron"));
const temporaryRoot = path.resolve(os.tmpdir());
const fixture = await fs.mkdtemp(path.join(temporaryRoot, "kiwi-polyglot-editor-"));
const project = path.join(fixture, "hybrid");
const userData = path.join(fixture, "userdata");
const screenshotsOnly = process.argv.includes("--screenshots-only");
const capture = screenshotsOnly || process.argv.includes("--capture");
const gradleModelOnly = process.argv.includes("--gradle-model-only");
const pythonSyntaxOnly = process.argv.includes("--python-syntax-only");
const toolsOnly = process.argv.includes("--workbench-tools-only");
const foundationsOnly = process.argv.includes('--language-foundations-only');
const gradleOnly = process.argv.includes("--gradle-only") || gradleModelOnly;
const gradleScript = gradleOnly ? await fs.readFile(path.join(root, "tests", "fixtures", "catalog-build.gradle.kts"), "utf8") : "";
const cases = foundationsOnly ? [] : toolsOnly ? [["macro.txt", "plaintext", "first\nmuch longer second", null]] : pythonSyntaxOnly ? [
  ["main.py", "python", await fs.readFile(path.join(root, "tests", "fixtures", "python-game-ui.py"), "utf8"), null],
] : gradleModelOnly ? [
  ["model.gradle.kts", "kotlin", "extensions.configure<DemoExtension> {\n    gre", "greeting"],
] : gradleOnly ? [
  ["build.gradle.kts", "kotlin", `${gradleScript}\ndependencies {\n    compileOnly(libs.pa`, "libs.paperSpigot"],
  ["aliases.gradle.kts", "kotlin", `${gradleScript}\ndependencies {\n    compileOnly(libs.fastAsyncWorldEdit`, "libs.fastAsyncWorldEditBukkit"],
] : [
  ["Main.kt", "kotlin", "fun helper() {}\npri", "println"],
  ["main.py", "python", "def helper():\n    pass\npri", "print"],
  ["main.rs", "rust", "fn helper() {}\npri", "println!"],
  ["index.php", "php", "<?php\nstrl", "strlen"],
  ["main.lua", "lua", "local value = 1\npri", "print"],
  ["main.go", "go", "package main\nfunc main() {}\nappe", "append"],
  ["main.c", "c", "#include <stdio.h>\npri", "printf"],
  ["main.cpp", "cpp", "#include <vector>\nstd::vec", "vector"],
  ["Program.cs", "csharp", "using System;\nConsole.Wri", "WriteLine"],
  ["App.m", "objective-c", "#import <Foundation/Foundation.h>\nNSL", "NSLog"],
  ["Bridge.mm", "objective-cpp", "#include <vector>\nstd::vec", "vector"],
  ["main.ts", "typescript", 'const greeting = "hello";\ngreeting.toU', "toUpperCase"],
  ["main.js", "javascript", 'const greeting = "hello";\ngreeting.toU', "toUpperCase"],
  ["index.html", "html", "<!doctype html>\n<htm", "html"],
  ["style.css", "css", "body {\n  backg", "background"],
  ["style.scss", "scss", "body {\n  backg", "background"],
  ["style.less", "less", "body {\n  backg", "background"],
  ["settings.json", "json", '{"enabled":true}', null],
];

async function until(read, budget, label) {
  const deadline = Date.now() + budget;
  let lastError;
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value; } catch (error) { lastError = error; }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ""}`);
}

async function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let sequence = 0;
    socket.addEventListener("open", () => resolve({
      send(method, params = {}) {
        return new Promise((resolveCommand, rejectCommand) => {
          const id = ++sequence;
          const timer = setTimeout(() => {
            pending.delete(id);
            rejectCommand(new Error(`${method} did not answer`));
          }, 30_000);
          pending.set(id, {
            resolve: (value) => { clearTimeout(timer); resolveCommand(value); },
            reject: (error) => { clearTimeout(timer); rejectCommand(error); },
          });
          socket.send(JSON.stringify({ id, method, params }));
        });
      },
      close: () => socket.close(),
    }));
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      const command = pending.get(message.id);
      if (!command) return;
      pending.delete(message.id);
      if (message.error) command.reject(new Error(message.error.message));
      else command.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const command of pending.values()) command.reject(new Error("Electron window closed"));
      pending.clear();
    });
    socket.addEventListener("error", () => reject(new Error("DevTools connection failed")));
  });
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function press(cdp, key, code, windowsVirtualKeyCode, modifiers = 0) {
  for (const type of ["rawKeyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
}

await fs.mkdir(path.join(project, ".kiwi"), { recursive: true });
await fs.mkdir(userData, { recursive: true });
if (!gradleOnly) await fs.writeFile(path.join(project, ".kiwi", "language.json"), JSON.stringify({ version: 1, language: toolsOnly || foundationsOnly ? "javascript" : "python" }));
if(foundationsOnly){
  await fs.writeFile(path.join(project,'.kiwi/project.json'),JSON.stringify({environment:{tools:{node:process.execPath},variables:{KIWI_FOUNDATION:'KIWI_ENVIRONMENT_OK'}}}));
  await fs.writeFile(path.join(project,'example.test.cjs'),"const {test}=require('node:test');const assert=require('node:assert/strict');test('environment is shared',()=>assert.equal(process.env.KIWI_FOUNDATION,'KIWI_ENVIRONMENT_OK'));test('intentional failure',()=>assert.fail('fixture failure details'));\n");
}
if (toolsOnly) {
  await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ name: "kiwi-tools-fixture", private: true }));
  await fs.writeFile(path.join(project, "search.ts"), '// console.log(fake)\nconst text = "console.log(fake)";\nconsole . log(first);\nconsole.log(second);\n');
}
if (gradleOnly) {
  await fs.writeFile(path.join(project, ".kiwi", "project.json"), JSON.stringify({ autoSyncBuild: false, gradleOffline: true }));
  await fs.mkdir(path.join(project, "gradle"), { recursive: true });
  await fs.writeFile(path.join(project, "gradle.properties"), "org.gradle.daemon=false\norg.gradle.java.installations.auto-download=false\n");
  if (gradleModelOnly) {
    await fs.writeFile(path.join(project, "settings.gradle.kts"), 'rootProject.name = "gradle-editor-model"\n');
    await fs.writeFile(path.join(project, "build.gradle.kts"), 'plugins { java }\nopen class DemoExtension { var greeting: String = "hello"; fun greet(name: String) {} }\nextensions.create<DemoExtension>("demoFeature")\n');
  }
  await fs.writeFile(path.join(project, "gradle", "libs.versions.toml"), '[versions]\npaper = "test-version"\n[libraries]\npaperSpigot = { module = "io.papermc.paper:paper-api", version.ref = "paper" }\nfastAsyncWorldEditBukkit = "com.example:worldedit-bukkit:test-version"\nfastAsyncWorldEditCore = "com.example:worldedit-core:test-version"\n');
}
await Promise.all(cases.map(([file, _language, content]) => fs.writeFile(path.join(project, file), content)));
// This gate must prove that the fallback is useful without downloaded servers.
// The server service has a separate real-protocol integration suite.
await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({
  schemaVersion: 6,
  explorerOpenMode: "single",
  languageServers: Object.fromEntries(cases.filter((item) => !["typescript", "javascript", "html", "css", "scss", "less", "json"].includes(item[1])).map((item) => [item[1], { enabled: false, command: "", args: [] }])),
}));
const port = await availablePort();
const child = spawn(electron, [root, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, KIWI_LOAD_DIST: "1", KIWI_STARTUP_PRELOAD: "0", KIWI_SPLASH_MINIMUM_MS: "200", ELECTRON_DISABLE_SECURITY_WARNINGS: "true" },
});
let logs = "";
child.stdout.on("data", (chunk) => { logs += chunk; });
child.stderr.on("data", (chunk) => { logs += chunk; });
const sockets = [];
const targets = () => fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());

async function windowFor(kind) {
  const target = await until(async () => (await targets()).find((item) => item.type === "page" && item.url.includes(`window=${kind}`)), 45_000, `${kind} window`);
  const cdp = await connect(target.webSocketDebuggerUrl);
  sockets.push(cdp);
  await cdp.send("Runtime.enable");
  await until(() => evaluate(cdp, "document.readyState === 'complete' && Boolean(window.kiwi)"), 20_000, `${kind} preload`);
  return cdp;
}

try {
  const welcome = await windowFor("welcome");
  await evaluate(welcome, `(async () => { await window.kiwi.workspace.add([${JSON.stringify(project)}]); await window.kiwi.app.openEditor(${JSON.stringify(project)}); return true; })()`, true);
  const cdp = await windowFor("editor");
  await cdp.send("Page.bringToFront");
  await until(() => evaluate(cdp, "Boolean(document.querySelector('.workspace-project-tree.active'))"), 30_000, "project tree");
  if(foundationsOnly){
    const environment=await evaluate(cdp,`window.kiwi.project.environment(${JSON.stringify(project)})`,true);
    assert(environment.tools.some(tool=>tool.name==='node'&&tool.selected&&tool.available));
    await evaluate(cdp,`window.kiwi.terminal.start(${JSON.stringify(project)},'foundations')`,true);
    await evaluate(cdp,`window.kiwi.terminal.execute({root:${JSON.stringify(project)},sessionId:'foundations',command:'node -e "console.log(process.env.KIWI_FOUNDATION)"'})`,true);
    await until(()=>evaluate(cdp,`window.kiwi.terminal.snapshot(${JSON.stringify(project)},'foundations').then(snapshot=>snapshot.output.includes('KIWI_ENVIRONMENT_OK'))`,true),15000,'shared terminal environment');
    await evaluate(cdp,`document.querySelector('.activity-top button[aria-label="Tests"]').click()`);
    await until(()=>evaluate(cdp,`Boolean(document.querySelector('.test-suite'))`),15000,'multi-language test discovery');
    await evaluate(cdp,`document.querySelector('button[title="Alle Tests ausführen"]').click()`);
    await until(()=>evaluate(cdp,`document.querySelectorAll('.test-case-details').length===2`),20000,'test results in the workbench');
    const reports=await evaluate(cdp,`window.kiwi.tests.results(${JSON.stringify(project)})`,true);
    assert.equal(reports.flatMap(report=>report.cases).filter(test=>test.status==='failed').length,1);
    await evaluate(cdp,`document.querySelector('.test-case-details.failed summary').click()`);
    await until(()=>evaluate(cdp,`document.querySelector('.test-case-details.failed pre')?.textContent.includes('fixture failure details')`),5000,'expanded test failure details');
    // Capture this renderer's clipboard write without touching the user's clipboard.
    await evaluate(cdp,`Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copiedTestFailure=text;}});document.querySelector('.copy-test-failure').click()`);
    await until(()=>evaluate(cdp,`window.__copiedTestFailure?.includes('intentional failure') && window.__copiedTestFailure.includes('fixture failure details') && document.querySelector('.copy-test-failure').textContent.includes('Copied')`),5000,'copy test failure and stack trace');
    await evaluate(cdp,`Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async()=>{throw new Error('clipboard unavailable');}});document.querySelector('.copy-test-failure').click()`);
    await until(()=>evaluate(cdp,`document.querySelector('.copy-test-failure').textContent.includes('Copy failed')`),5000,'clipboard error feedback');
    const historyBefore=await evaluate(cdp,`window.kiwi.tests.history(${JSON.stringify(project)})`,true);
    await evaluate(cdp,`document.querySelector('.rerun-failed').click()`);
    await until(()=>evaluate(cdp,`window.kiwi.tests.history(${JSON.stringify(project)}).then(history=>history.runs.length>${historyBefore.runs.length})`,true),20000,'rerun failed tests');
    await evaluate(cdp,`window.kiwi.panel.openWindow(${JSON.stringify(project)})`,true);
    const panel=await windowFor('panel');
    await until(()=>evaluate(panel,`Boolean(document.querySelector('.copy-test-failure'))`),10000,'copy control in detached test window');
    const panelHistory=await evaluate(cdp,`window.kiwi.tests.history(${JSON.stringify(project)})`,true);
    await evaluate(panel,`Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copiedTestFailure=text;}});document.querySelector('.copy-test-failure').click()`);
    await until(()=>evaluate(panel,`window.__copiedTestFailure?.includes('fixture failure details') && document.querySelector('.copy-test-failure').textContent.includes('Copied')`),5000,'copy from detached test window');
    assert.equal((await evaluate(cdp,`window.kiwi.tests.history(${JSON.stringify(project)})`,true)).runs.length,panelHistory.runs.length,'Copy must not rerun the test');
    await evaluate(panel,'setTimeout(()=>window.kiwi.panel.closeWindow(),50);true');
    const screenshot=await cdp.send('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(root,'.kiwi/language-foundations-tests.png'),Buffer.from(screenshot.data,'base64'));
    await evaluate(cdp,`window.kiwi.app.openSettings(${JSON.stringify(project)})`,true);const settings=await windowFor('settings');
    await until(()=>evaluate(settings,`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent?.trim()==='Sprachen & Sprachserver');button?.click();return Boolean(button);})()`),10000,'language settings');
    await until(()=>evaluate(settings,`Boolean(document.querySelector('[aria-label="Project executable path"]'))`),10000,'project runtime controls');
    assert(await evaluate(settings,`document.body.textContent.includes('Custom test runner')`));
    const settingsShot=await settings.send('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(root,'.kiwi/language-foundations-settings.png'),Buffer.from(settingsShot.data,'base64'));
    await evaluate(settings,'setTimeout(()=>window.kiwi.app.close(),50);true');
    console.log('Language foundations passed: shared runtime and real PTY environment, discovered tests, structured failures, rerun failed tests and settings controls.');
  }
  if (gradleModelOnly) {
    await until(async () => {
      const state = await evaluate(cdp, `window.kiwi.project.gradleEditorModel(${JSON.stringify(project)})`, true);
      if (state.state === 'error') throw new Error(state.reason);
      return state.state === 'ready';
    }, 120_000, 'imported Gradle plugin model');
  }

  for (const [name, language, _content, expected] of cases.filter((item) => !screenshotsOnly || item[1] === "python")) {
    const file = path.join(project, name);
    console.log(`  ... ${name}: ${language}${expected ? ` → ${expected}` : ""}`);
    await until(() => evaluate(cdp, `(() => {
      const row = [...document.querySelectorAll('.workspace-project-tree.active .tree-row')].find(item => item.getAttribute('title') === ${JSON.stringify(file)});
      if (!row) return false;
      row.click(); return true;
    })()`), 12_000, `Explorer row ${name}`);
    await until(() => evaluate(cdp, `Boolean(document.querySelector('.tab.active[data-file-path="' + CSS.escape(${JSON.stringify(file)}) + '"]'))`), 12_000, `active tab ${name}`);
    await until(() => evaluate(cdp, `Boolean(document.querySelector('[data-mode-id="${language}"] .monaco-editor textarea'))`), 20_000, `Monaco language ${language}`);
    if (toolsOnly) {
      const focus = () => evaluate(cdp, 'document.querySelector("[data-mode-id=plaintext] .monaco-editor textarea").focus()');
      await focus(); await press(cdp, 'Home', 'Home', 36, 2);
      await press(cdp, 'R', 'KeyR', 82, 11);
      await until(() => evaluate(cdp, 'Boolean(document.querySelector(".macro-recording"))'), 10_000, 'macro recording indicator');
      await press(cdp, 'End', 'End', 35);
      await cdp.send('Input.insertText', {text:'!'});
      await press(cdp, 'R', 'KeyR', 82, 11);
      await until(() => evaluate(cdp, 'Boolean(document.querySelector(".macro-manager"))'), 10_000, 'macro manager after recording');
      const fill = async (selector, value) => { await evaluate(cdp, `document.querySelector(${JSON.stringify(selector)}).focus()`); await press(cdp, 'a', 'KeyA', 65, 2); await cdp.send('Input.insertText', {text:value}); };
      await fill('.macro-details label:first-child input', 'Append marker');
      await evaluate(cdp, 'document.querySelector(".macro-details .keybinding-capture").focus()');
      await press(cdp, 'Y', 'KeyY', 89, 11);
      await evaluate(cdp, '[...document.querySelectorAll(".macro-manager button")].find(button=>button.textContent === "Save macro").click()');
      await until(() => evaluate(cdp, 'window.kiwi.macros.list().then(values=>values.some(macro=>macro.name === "Append marker" && macro.shortcut === "Ctrl+Alt+Shift+Y"))', true), 10_000, 'saved macro and shortcut');
      await evaluate(cdp, 'document.querySelector(".macro-manager > header button").click()');
      await focus(); await press(cdp, 'End', 'End', 35, 2); await press(cdp, 'Home', 'Home', 36);
      await press(cdp, 'Y', 'KeyY', 89, 11); await press(cdp, 's', 'KeyS', 83, 2);
      await until(async () => (await fs.readFile(file, 'utf8')) === 'first!\nmuch longer second!', 10_000, 'macro replay at another line length');
      await press(cdp, 'z', 'KeyZ', 90, 2); await press(cdp, 's', 'KeyS', 83, 2);
      await until(async () => (await fs.readFile(file, 'utf8')) === 'first!\nmuch longer second', 10_000, 'single-step macro undo');
      await press(cdp, 'F', 'KeyF', 70, 11);
      await until(() => evaluate(cdp, 'Boolean(document.querySelector(".structural-form"))'), 10_000, 'structural search entry');
      await evaluate(cdp, '(() => {const select=document.querySelector(".structural-form select"); select.value="javascript";select.dispatchEvent(new Event("change",{bubbles:true}));})()');
      await fill('.structural-form label:nth-child(2) textarea', 'console.log($x$)');
      await fill('.structural-form label:nth-child(3) textarea', 'logger.info($x$)');
      await evaluate(cdp, 'document.querySelector(".structural-form button[type=submit]").click()');
      await until(() => evaluate(cdp, 'document.querySelectorAll(".structural-match").length === 2'), 10_000, 'structural code matches excluding comments and strings');
      await evaluate(cdp, 'document.querySelectorAll(".structural-match input")[1].click()');
      if (capture) { const shot=await cdp.send('Page.captureScreenshot',{format:'png'}); await fs.writeFile(path.join(root,'.kiwi','structural-search.png'),Buffer.from(shot.data,'base64')); }
      await evaluate(cdp, '[...document.querySelectorAll(".structural-form button")].find(button=>button.textContent.includes("Apply 1 selected")).click()');
      await until(async () => (await fs.readFile(path.join(project, 'search.ts'), 'utf8')).includes('logger.info(first);\nconsole.log(second);'), 10_000, 'selected structural replacement');
      const text = await fs.readFile(path.join(project, 'search.ts'), 'utf8');
      assert(text.startsWith('// console.log(fake)\nconst text = "console.log(fake)";'));
      assert((JSON.parse(await fs.readFile(path.join(userData, 'editor-macros.json'), 'utf8'))).some(macro=>macro.name==='Append marker'));
      await evaluate(cdp, 'window.kiwi.workspace.undo(' + JSON.stringify(project) + ')', true);
      assert((await fs.readFile(path.join(project, 'search.ts'), 'utf8')).includes('console . log(first)'));
    }
    if (pythonSyntaxOnly) {
      const errorCount = () => evaluate(cdp, 'Number(document.querySelector(".statusbar > div:first-child > button:last-child").textContent.trim())');
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await errorCount(), 0, "Valid multiline Python calls produced errors");
      assert.equal(await evaluate(cdp, 'document.querySelectorAll(".monaco-editor .squiggly-error").length'), 0);
      const replace = async (content) => {
        await evaluate(cdp, 'document.querySelector("[data-mode-id=python] .monaco-editor textarea").focus()');
        await press(cdp, "a", "KeyA", 65, 2);
        await evaluate(cdp, `(() => {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', ${JSON.stringify(content)});
          document.querySelector('[data-mode-id=python] .monaco-editor textarea').dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles:true, cancelable:true}));
        })()`);
      };
      await replace('if True\n    pass\n');
      await until(async () => (await errorCount()) > 0, 10_000, 'genuine Python error markers');
      await replace(_content);
      await press(cdp, "s", "KeyS", 83, 2);
      await until(async () => (await fs.readFile(file, "utf8")) === _content, 10_000, 'restored Python buffer');
      await until(async () => (await errorCount()) === 0, 10_000, 'cleared Python error markers');
      await until(() => evaluate(cdp, 'Boolean(document.querySelector(".completion-status-control > button"))'), 10_000, 'completion help');
      await evaluate(cdp, 'document.querySelector(".completion-status-control > button").click()');
      const help = await evaluate(cdp, `(() => {
        const popup = document.querySelector('.completion-status-popover');
        const rect = popup.getBoundingClientRect();
        return {text:popup.textContent, fits:rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight};
      })()`);
      assert(help.fits, 'Completion help did not fit inside the window');
      assert.match(help.text, /Sprachserver|language server/i);
      if (capture) {
        const shot = await cdp.send('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
        await fs.writeFile(path.join(root, '.kiwi', 'python-diagnostics.png'), Buffer.from(shot.data, 'base64'));
      }
    }
    if (!expected) continue;
    await evaluate(cdp, `document.querySelector('[data-mode-id="${language}"] .monaco-editor textarea')?.focus()`);
    await press(cdp, "End", "End", 35, 2);
    await press(cdp, " ", "Space", 32, 2);
    await until(async () => {
      const found = await evaluate(cdp, `(() => {
        const rows = [...document.querySelectorAll('.suggest-widget.visible .monaco-list-row')];
        return rows.some(row => row.textContent?.includes(${JSON.stringify(expected)}));
      })()`);
      if (found) return true;
      await press(cdp, " ", "Space", 32, 2);
      return false;
    }, 20_000, `${name} visible completion ${expected}`);
    if (gradleOnly) {
      await press(cdp, "Enter", "Enter", 13);
      await press(cdp, "s", "KeyS", 83, 2);
      await until(async () => (await fs.readFile(file, "utf8")).trimEnd().endsWith(expected), 10_000, `accepted completion ${expected}`);
    }
    if (capture && language === "python") {
      const screenshot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await fs.writeFile(path.join(root, ".kiwi", "polyglot-editor.png"), Buffer.from(screenshot.data, "base64"));
    }
    await press(cdp, "Escape", "Escape", 27);
  }
  if (capture && !pythonSyntaxOnly && !toolsOnly) {
    await evaluate(cdp, `window.kiwi.app.openSettings(${JSON.stringify(project)})`, true);
    const settings = await windowFor("settings");
    await settings.send("Page.bringToFront");
    await until(() => evaluate(settings, `(() => {
      const button = [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === 'Sprachen & Sprachserver');
      button?.click(); return Boolean(button);
    })()`), 15_000, "language-server settings navigation");
    await until(() => evaluate(settings, "document.querySelectorAll('.language-server-card').length >= 11"), 15_000, "language-server overview");
    const screenshot = await settings.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await fs.writeFile(path.join(root, ".kiwi", "polyglot-settings.png"), Buffer.from(screenshot.data, "base64"));
    await evaluate(settings, "setTimeout(() => window.kiwi.app.close(), 50); true");
  }
  const health = await evaluate(cdp, "window.kiwi.app.health()", true);
  if (!gradleOnly) assert.equal(health.language.sessions, 0, "A non-Java project must not start JDT LS.");
  if (!foundationsOnly) console.log(toolsOnly ? "Workbench tools passed: recorded macro, persistent shortcut, replay across line lengths, one-step undo, structural preview, selected replacement and project undo." : pythonSyntaxOnly ? "Python diagnostics passed: multiline calls accepted, real syntax errors marked, repaired markers cleared, completion help visible." : gradleOnly ? "Gradle Kotlin completion passed: reported script, live catalog aliases, visible suggestions and accepted edits." : screenshotsOnly ? "Hybrid editor screenshots saved: .kiwi/polyglot-editor.png and .kiwi/polyglot-settings.png." : `Hybrid editor smoke passed: ${cases.length} file languages, all 11 native families, local completions and web workers.`);
} catch (error) {
  if (pythonSyntaxOnly) {
    console.error('Python buffer at failure:', await fs.readFile(path.join(project, 'main.py'), 'utf8').catch(() => 'unavailable'));
    try {
      const target = (await targets()).find(item => item.type === 'page' && item.url.includes('window=editor'));
      const debug = await connect(target.webSocketDebuggerUrl);
      console.error('Editor at failure:', await evaluate(debug, 'JSON.stringify({status:document.querySelector(".statusbar")?.textContent,lines:[...document.querySelectorAll(".view-lines .view-line")].map(line=>line.textContent)})'));
      const screenshot = await debug.send('Page.captureScreenshot', {format:'png'});
      await fs.writeFile(path.join(root, '.kiwi', 'python-diagnostics-failure.png'), Buffer.from(screenshot.data,'base64'));
      debug.close();
    } catch { /* Report the original failure. */ }
  }
  throw new Error(`${error.message}\n--- Kiwi output ---\n${logs.slice(-4_000)}`);
} finally {
  try {
    const pages = await targets();
    const target = pages.find((item) => item.type === "page" && item.url.includes("window=editor"));
    if (target) {
      const cdp = await connect(target.webSocketDebuggerUrl);
      await evaluate(cdp, "setTimeout(() => window.kiwi.app.close(), 50); true");
      cdp.close();
    }
  } catch { /* A failed launch may already have exited. */ }
  sockets.forEach((socket) => socket.close());
  await Promise.race([new Promise((resolve) => child.exitCode !== null ? resolve() : child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 8_000))]);
  if (child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
  }
  // Delete only the exact temporary directory this run created.
  if (path.dirname(path.resolve(fixture)) === temporaryRoot && path.basename(fixture).startsWith("kiwi-polyglot-editor-")) {
    await fs.rm(fixture, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 });
  }
}
