import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
const { PathGuard } = require('../electron/services/path-guard.cjs');
const { ProjectEnvironmentService, normalizeEnvironment } = require('../electron/services/project-environment.cjs');
const { PolyglotProjectService } = require('../electron/services/polyglot-project-service.cjs');
const { PolyglotTestService, targetId, junitReports } = require('../electron/services/polyglot-test-service.cjs');
const roots: string[] = [];
const runners: any[] = [];
afterEach(async () => { await Promise.all(runners.splice(0).map(runner => runner.stop())); for (const root of roots.splice(0)) {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('kiwi-foundations-'))
        throw Error('Invalid fixture cleanup');
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
} });
function fixture(language = 'javascript') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kiwi-foundations-'));
    roots.push(root);
    const guard = new PathGuard();
    guard.register(root);
    const settings = { get: () => ({}) };
    const env = new ProjectEnvironmentService(guard, settings);
    const events: any[] = [];
    const runner = new PolyglotProjectService(guard, { settings, environments: env, send: (channel: string, payload: any) => events.push({ channel, payload }) });
    runners.push(runner);
    const files = (directory: string): string[] => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.name === '.kiwi' ? [] : entry.isDirectory() ? files(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
    const tests = new PolyglotTestService(guard, { collectFiles: async (_root: string, filter: (file: string) => boolean) => files(root).filter(filter) }, { detect: async () => ({ language, type: language }) }, runner, env, (channel: string, payload: any) => events.push({ channel, payload }));
    const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
    const configure = (value: any) => write('.kiwi/project.json', JSON.stringify({ version: 1, environment: value }));
    const run = async (target?: string | string[]) => { events.length = 0; await tests.run(root, target); await vi.waitFor(() => expect(events.some(event => event.channel === 'polyglot:exit')).toBe(true), { timeout: 30000 }); return tests.results(root); };
    return { root, guard, env, runner, tests, events, write, configure, run };
}
const python = (() => { for (const command of ['python', 'python3', 'py']) {
    const result = spawnSync(command, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    if (result.status === 0 && fs.existsSync(result.stdout.trim()))
        return result.stdout.trim();
} return ''; })();
describe('shared project environments', () => {
    it('uses the selected runtime and variables in run/build plans without leaking to another project', async () => {
        const h = fixture();
        h.write('main.js', 'console.log(1)');
        h.configure({ tools: { node: process.execPath }, variables: { KIWI_PROJECT_TEST: 'selected' }, versions: {} });
        const context = h.env.resolve(h.root), plan = await h.runner.plan({ root: h.root, language: 'javascript', action: 'run' });
        expect(plan.steps[0].command).toBe(process.execPath);
        expect(plan.steps[0].env.KIWI_PROJECT_TEST).toBe('selected');
        expect(context.tools.node).toBe(process.execPath);
        const other = fixture();
        expect(other.env.resolve(other.root).env.KIWI_PROJECT_TEST).toBeUndefined();
    });
    it('reports a missing explicit tool instead of silently choosing a different runtime', async () => {
        const h = fixture();
        h.write('main.js', '');
        h.configure({ tools: { node: path.join(h.root, 'missing.exe') } });
        expect(h.env.inspect(h.root).tools.find((tool: any) => tool.name === 'node')).toMatchObject({ available: false, selected: true });
        await expect(h.runner.plan({ root: h.root, language: 'javascript', action: 'run' })).rejects.toThrow('Configured node');
    });
    it('rejects malformed executable paths and environment values', () => {
        expect(() => normalizeEnvironment({ tools: { python: 'python --flag' } })).toThrow('absolute');
        expect(() => normalizeEnvironment({ variables: { 'INVALID-NAME': 'x' } })).toThrow();
        expect(() => normalizeEnvironment({ versions: { python: '3.12;bad' } })).toThrow();
    });
});
describe('multi-language test results', () => {
    it('preserves empty failure/skipped XML elements and individual details', () => {
        const result = junitReports('<testsuites><testsuite name="suite"><testcase name="good"/><testcase name="bad"><failure message="expected">stack</failure></testcase><testcase name="skip"><skipped/></testcase></testsuite></testsuites>', 'php', 'phpunit');
        expect(result[0]).toMatchObject({ tests: 3, failures: 1, skipped: 1 });
        expect(result[0].cases[1].details).toBe('stack');
    });
    it('runs real Node tests, records failures and can rerun a selected file', async () => {
        const h = fixture();
        h.configure({ tools: { node: process.execPath } });
        h.write('sample.test.cjs', "const {test}=require('node:test');const assert=require('node:assert/strict');test('works',()=>assert.equal(1,1));test('broken',()=>assert.equal(1,2));");
        const suites = await h.tests.discover(h.root);
        expect(suites[0].file).toBe(path.join(h.root, 'sample.test.cjs'));
        const reports = await h.run(suites[0].id);
        expect(reports.flatMap((r: any) => r.cases).filter((t: any) => t.status === 'failed')).toHaveLength(1);
        expect(reports.flatMap((r: any) => r.cases).find((t: any) => t.status === 'failed').name).toBe('broken');
        expect(h.events.find(e => e.channel === 'polyglot:exit').payload.code).not.toBe(0);
        h.write('sample.test.cjs', "const {test}=require('node:test');test('works',()=>{});");
        const passed = await h.run(suites[0].id);
        expect(passed.flatMap((r: any) => r.cases).every((t: any) => t.status === 'passed'), JSON.stringify(passed)).toBe(true);
    }, 30000);
    it('runs real Vitest results and reruns the exact failed case', async () => {
        const h = fixture();
        h.configure({ tools: { node: process.execPath } });
        h.write('package.json', JSON.stringify({ scripts: { test: 'vitest run --config custom.config.mjs' } }));
        h.write('custom.config.mjs', "export default {test:{include:['case.test.js']}};");
        fs.mkdirSync(path.join(h.root, 'node_modules'), { recursive: true });
        fs.symlinkSync(path.resolve('node_modules/vitest'), path.join(h.root, 'node_modules/vitest'), 'junction');
        h.write('case.test.js', "import {test,expect} from 'vitest';test('one',()=>expect(1).toBe(1));test('two',()=>expect(2).toBe(3));");
        const reports = await h.run();
        const failed = reports.flatMap((r: any) => r.cases).find((t: any) => t.status === 'failed');
        expect(failed.name).toBe('two');
        expect(failed.file).toBe(path.join(h.root, 'case.test.js'));
        const rerun = await h.run(failed.target);
        expect(rerun.flatMap((r: any) => r.cases).filter((t: any) => t.status !== 'skipped').map((t: any) => t.name)).toEqual(['two']);
    }, 30000);
    it.skipIf(!python)('uses the selected Python interpreter and reruns an individual unittest', async () => {
        const h = fixture('python');
        h.configure({ tools: { python }, variables: { KIWI_TEST_VALUE: 'shared' } });
        h.write('tests/test_example.py', "import os, unittest\nclass Example(unittest.TestCase):\n    def test_good(self): self.assertEqual(os.environ['KIWI_TEST_VALUE'], 'shared')\n    def test_bad(self): self.assertEqual(1, 2)\n");
        const suites = await h.tests.discover(h.root);
        expect(suites[0].methods).toHaveLength(2);
        const reports = await h.run();
        expect(reports[0]).toMatchObject({ tests: 2, failures: 1 });
        const failed = reports[0].cases.find((test: any) => test.status === 'failed');
        expect(failed.details).toContain('AssertionError');
        const selected = await h.run(failed.target);
        expect(selected[0]).toMatchObject({ tests: 1, failures: 1 });
        const good = await h.run(suites[0].methods[0].id);
        expect(good[0]).toMatchObject({ tests: 1, failures: 0 });
    }, 30000);
    it('rejects a selected test outside the project', async () => {
        const h = fixture();
        await expect(h.tests.run(h.root, targetId({ file: '../outside.test.js' }))).rejects.toThrow();
    });
    it.skipIf(!python)('reruns several selected tests without marking passing selections as runner errors', async () => {
        const h = fixture('python');
        h.configure({ tools: { python } });
        h.write('tests/test_pair.py', 'import unittest\nclass Pair(unittest.TestCase):\n    def test_good(self): pass\n    def test_bad(self): self.fail("bad")\n');
        const suite = (await h.tests.discover(h.root))[0];
        const reports = await h.run(suite.methods.map((test: any) => test.id));
        const cases = reports.flatMap((report: any) => report.cases);
        expect(cases).toHaveLength(2);
        expect(cases.filter((test: any) => test.status === 'passed')).toHaveLength(1);
        expect(cases.filter((test: any) => test.status === 'failed')).toHaveLength(1);
    });
    it('integrates a custom JUnit test runner for another language', async () => {
        const h = fixture('sql');
        h.write('custom.cjs', `require('fs').writeFileSync(process.argv[2],'<testsuite name="SQL checks"><testcase name="schema"><failure message="missing table">schema.sql:7</failure></testcase></testsuite>');process.exitCode=1;`);
        h.write('.kiwi/project.json', JSON.stringify({ testRunner: { command: process.execPath, args: [path.join(h.root, 'custom.cjs'), '{report}'], format: 'junit' } }));
        expect(await h.tests.supports(h.root)).toBe(true);
        const reports = await h.run();
        expect(reports[0]).toMatchObject({ framework: 'custom', tests: 1, failures: 1 });
        expect(reports[0].cases[0].details).toContain('schema.sql:7');
    });
    it('does not execute a regular script when no test framework is configured', async () => {
        const h = fixture('shell');
        h.write('main.sh', 'exit 0');
        await expect(h.tests.run(h.root)).rejects.toThrow('No test framework');
        expect(h.runner.running.size).toBe(0);
    });
    it('parses structured Go events and Rust test output without assuming every line is a test', async () => {
        const h = fixture('go');
        const plan = { output: path.join(h.root, 'unused'), selection: {} };
        const go = await h.tests.parse(h.root, 'go', 'go', { ...plan, format: 'go' }, ['log', '{"Action":"output","Package":"demo","Test":"TestGood","Output":"trace\\n"}', '{"Action":"pass","Package":"demo","Test":"TestGood","Elapsed":0.1}', '{"Action":"fail","Package":"demo","Test":"TestBad"}'].join('\n'), 1);
        expect(go[0]).toMatchObject({ tests: 2, failures: 1 });
        const rust = await h.tests.parse(h.root, 'rust', 'cargo', { ...plan, format: 'cargo' }, 'test foo::good ... ok\ntest foo::bad ... FAILED\n', 1);
        expect(rust[0]).toMatchObject({ tests: 2, failures: 1 });
        expect(rust[0].cases[1].target).toBeTruthy();
    });
    it('reruns nested Node tests by their complete runtime name', async () => {
        const h = fixture();
        h.configure({ tools: { node: process.execPath } });
        h.write('nested.test.cjs', "const {test,describe}=require('node:test');const assert=require('node:assert/strict');describe('outer',()=>{test('good',()=>{});test('bad',()=>assert.fail('nested failure'));});");
        const first = await h.run();
        const failed = first.flatMap((report: any) => report.cases).find((test: any) => test.status === 'failed');
        expect(failed.details).toContain('nested failure');
        const selected = await h.run(failed.target);
        expect(selected.flatMap((report: any) => report.cases).filter((test: any) => test.status !== 'skipped').map((test: any) => test.name)).toEqual(['bad']);
    });
    it('keeps custom npm test scripts intact as explicitly aggregate results', async () => {
        const h = fixture();
        h.write('package.json', JSON.stringify({ scripts: { test: 'cross-env MY_FLAG=yes vitest run' } }));
        expect(await h.tests.framework(h.root, 'javascript')).toBe('project');
    });
    it('uses TRX definitions for .NET reruns and preserves duration', async () => {
        const h=fixture('csharp'),output=path.join(h.root,'result.report');
        h.write('result.trx','<TestRun><TestDefinitions><UnitTest id="id"><TestMethod className="Demo.Tests, Assembly" name="Check"/></UnitTest></TestDefinitions><Results><UnitTestResult testId="id" testName="Check(value: 1)" outcome="Failed" duration="00:00:01.250"><Output><ErrorInfo><Message>failed</Message></ErrorInfo></Output></UnitTestResult></Results></TestRun>');
        const reports=await h.tests.parse(h.root,'csharp','dotnet',{output,format:'trx',selection:{}},'',1);
        expect(reports[0].cases[0]).toMatchObject({time:1.25,className:'Demo.Tests',status:'failed'});
        expect(require('../electron/services/polyglot-test-service.cjs').readTarget(reports[0].cases[0].target).name).toBe('Demo.Tests.Check');
    });
});
