const fs = require('node:fs/promises');
const sync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { XMLParser } = require('fast-xml-parser');
const { languageForFile } = require('./polyglot-project-service.cjs');
const { normalizeTestRunner } = require('./project-environment.cjs');
const { splitArgs } = require('./build-service.cjs');
const array = value => Array.isArray(value) ? value : value ? [value] : [];
const escapeRegex = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const targetId = selection => 'kiwi-test:' + Buffer.from(JSON.stringify(selection)).toString('base64url');
function readTarget(id) {
    if (!id)
        return {};
    if (typeof id === 'object' && !Array.isArray(id)) {
        return id;
    }
    if (typeof id !== 'string' || !id.startsWith('kiwi-test:') || id.length > 12000)
        throw new Error('Invalid test selection. Refresh the test explorer.');
    const value = JSON.parse(Buffer.from(id.slice(10), 'base64url').toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid test selection.');
    return value;
}
function report(name, cases, language, framework) {
    return { name, language, framework, tests: cases.length, failures: cases.filter(test => test.status === 'failed').length, errors: 0, skipped: cases.filter(test => test.status === 'skipped').length, time: cases.reduce((sum, test) => sum + (Number(test.time) || 0), 0), cases };
}
function junitReports(xml, language, framework) {
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseAttributeValue: false });
    const data = parser.parse(xml);
    const suites = [];
    const visit = (value, parents = []) => { for (const suite of array(value)) {
        if (suite.testcase)
            suites.push({ ...suite, _parents: parents });
        if (suite.testsuite)
            visit(suite.testsuite, [...parents, ...(suite['@_name'] ? [suite['@_name']] : [])]);
    } };
    visit(data.testsuites || data.testsuite);
    return suites.map(suite => report(String(suite['@_name'] || framework), array(suite.testcase).map(test => ({ name: String(test['@_name']), ...(framework === 'node' ? { selectorName: [...suite._parents, ...(suite['@_name'] ? [suite['@_name']] : []), test['@_name']].join(' ') } : {}), className: String(test['@_classname'] || suite['@_name'] || ''), time: Number(test['@_time']) || 0, status: test.failure !== undefined || test.error !== undefined || test['@_failure'] !== undefined ? 'failed' : test.skipped !== undefined ? 'skipped' : 'passed', message: String(test.failure?.['@_message'] || test.error?.['@_message'] || test['@_failure'] || ''), details: String(test.failure?.['#text'] || test.error?.['#text'] || ''), ...(test['@_file'] ? { file: String(test['@_file']), line: Number(test['@_line']) || 1 } : {}) })), language, framework));
}
class PolyglotTestService {
    constructor(guard, workspace, projects, runner, environments, send) { Object.assign(this, { guard, workspace, projects, runner, environments, send }); }
    custom(root) { try {
        return normalizeTestRunner(JSON.parse(sync.readFileSync(path.join(root, '.kiwi/project.json'), 'utf8')).testRunner);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return normalizeTestRunner();
        throw error;
    } }
    async supports(root) { const project = await this.projects.detect(root); return Boolean(this.custom(root).command || project.language && project.language !== 'java' && !['Maven', 'Gradle'].includes(project.type)); }
    async framework(root, language) {
        if (this.custom(root).command)
            return 'custom';
        const read = async (file) => fs.readFile(path.join(root, file), 'utf8').catch(() => '');
        if (language === 'python')
            return /pytest/.test(await read('pyproject.toml') + await read('requirements.txt')) || sync.existsSync(path.join(root, 'pytest.ini')) ? 'pytest' : 'unittest';
        if (language === 'rust')
            return sync.existsSync(path.join(root, 'Cargo.toml')) ? 'cargo' : 'rustc';
        if (['javascript', 'typescript', 'node'].includes(language)) {
            let pkg = {};
            try {
                pkg = JSON.parse(await read('package.json'));
            }
            catch { }
            const script = pkg.scripts?.test || '';
            if (!/[;&|<>`$]/.test(script)) {
                if (/^\s*vitest(?:\s|$)/.test(script))
                    return 'vitest';
                if (/^\s*jest(?:\s|$)/.test(script))
                    return 'jest';
            }
            return !script || /^\s*node\s+--test\s*$/.test(script) ? 'node' : 'project';
        }
        return ({ go: 'go', rust: 'cargo', php: 'phpunit', csharp: 'dotnet', c: 'ctest', cpp: 'ctest', 'objective-c': 'ctest', 'objective-cpp': 'ctest', dart: 'dart' })[language] || 'project';
    }
    async discover(root) {
        root = this.guard.assertWorkspace(root);
        const project = await this.projects.detect(root), language = project.language, framework = await this.framework(root, language);
        const files = (await this.workspace.collectFiles(root, file => languageForFile(file) === language || ['node', 'typescript', 'javascript'].includes(language) && ['typescript', 'javascript'].includes(languageForFile(file)))).slice(0, 3000);
        const suites = [];
        for (const file of files) {
            const base = path.basename(file), relative = path.relative(root, file);
            const candidate = language === 'python' ? /^test_.*\.py$|_test\.py$/.test(base) : language === 'go' ? /_test\.go$/.test(base) : ['javascript', 'typescript', 'node'].includes(language) ? /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(base) : language === 'php' ? /Test\.php$/.test(base) : false;
            if (!candidate)
                continue;
            if ((await fs.stat(file)).size > 1024 * 1024)
                continue;
            const text = await fs.readFile(file, 'utf8'), methods = [];
            if (language === 'python') {
                let owner = '', ownerIndent = -1;
                for (const [index, line] of text.split('\n').entries()) {
                    if (!line.trim() || /^\s*#/.test(line))
                        continue;
                    const indent = line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
                    if (owner && indent <= ownerIndent)
                        owner = '';
                    const cls = line.match(/^\s*class\s+(\w+).*:/);
                    if (cls) {
                        owner = cls[1];
                        ownerIndent = indent;
                        continue;
                    }
                    const method = line.match(/^\s*(?:async\s+)?def\s+(test\w*)\s*\(/);
                    if (method)
                        methods.push({ id: targetId({ file: relative, name: method[1], classType: owner }), name: owner ? `${owner}.${method[1]}` : method[1], line: index + 1, status: 'not-run' });
                }
            }
            else if (language === 'go') {
                for (const match of text.matchAll(/^func\s+(Test\w+)\s*\(/gm))
                    methods.push({ id: targetId({ file: relative, name: match[1] }), name: match[1], line: text.slice(0, match.index).split('\n').length, status: 'not-run' });
            }
            // JavaScript's actual runtime suite names can differ from the source
            // string (nested describes, parameterization); select files until reports
            // supply exact names rather than inventing runnable identities.
            if (['unittest', 'pytest', 'go', 'node', 'vitest', 'jest', 'phpunit'].includes(framework))
                suites.push({ id: targetId({ file: relative }), name: base, packageName: path.dirname(relative), language, framework, file, methods, status: 'not-run' });
        }
        const previous = await this.results(root);
        for (const result of previous)
            for (const test of result.cases) {
                if (!test.target)
                    continue;
                let suite = suites.find(suite => suite.file === test.file && test.file);
                if (!suite) {
                    suite = suites.find(suite => suite.id === targetId({ group: test.className }));
                    if (!suite) {
                        suite = { id: targetId({ group: test.className }), name: test.className || framework, packageName: language, language, framework, file: '', methods: [], status: 'not-run' };
                        suites.push(suite);
                    }
                }
                if (suite) {
                    const existing = suite.methods.find(method => method.id === test.target);
                    if (existing)
                        existing.status = test.status;
                    else
                        suite.methods.push({ id: test.target, name: test.name, status: test.status, line: test.line });
                }
            }
        if (!suites.length)
            suites.push({ id: targetId({}), name: `${framework} · project tests`, packageName: language, language, framework, file: '', methods: [], status: 'not-run' });
        return suites;
    }
    async run(root, target) {
        root = this.guard.assertWorkspace(root);
        if (this.runner.running.has(root))
            throw new Error('A process is already running for this project.');
        const directory = this.guard.assertAllowed(path.join(root, '.kiwi', 'tests'), root);
        await fs.mkdir(directory, { recursive: true });
        const runId = crypto.randomUUID(), selections = (Array.isArray(target) ? target : [target]).slice(0, 200).map(readTarget), plans = [];
        const fileLanguage = selections[0]?.file ? languageForFile(selections[0].file) : '';
        const language = fileLanguage || (await this.projects.detect(root)).language, framework = await this.framework(root, language), context = this.environments.resolve(root);
        for (const [index, selection] of selections.entries()) {
            if (selection.file) {
                if (typeof selection.file !== 'string')
                    throw new Error('Invalid test file.');
                this.guard.assertAllowed(path.resolve(root, selection.file), root);
                if (path.isAbsolute(selection.file) || selection.file.startsWith('..'))
                    throw new Error('Test files must belong to this project.');
            }
            const output = path.join(directory, `${runId}-${index}.report`), tool = names => this.environments.command(context, names);
            let steps = [], format = 'aggregate';
            const add = (command, args) => steps.push({ command, args, cwd: root, env: context.env, continueOnFailure: true });
            if (framework === 'custom') {
                const custom = this.custom(root);
                if (selection.name && !custom.args.some(arg => arg.includes('{name}')))
                    throw new Error('This custom runner does not support selecting individual tests.');
                if (selection.file && !custom.args.some(arg => arg.includes('{file}')))
                    throw new Error('This custom runner does not support selecting a file.');
                add(custom.command, custom.args.map(arg => arg.replaceAll('{report}', output).replaceAll('{file}', selection.file || '').replaceAll('{name}', selection.name || '')));
                format = custom.format;
            }
            else if (framework === 'unittest') {
                const source = this.unittestRunner || path.join(__dirname, '../../resources/test-runner/unittest_runner.py');
                const script = path.join(directory, 'unittest_runner.py');
                await fs.copyFile(source, script);
                add(tool(['python', 'python3', 'py']), [script, root, output, JSON.stringify(selection)]);
                format = 'unittest';
            }
            else if (framework === 'pytest') {
                const selected = selection.file ? `${selection.file}${selection.classType ? '::' + selection.classType : ''}${selection.name ? '::' + selection.name : ''}` : '';
                add(tool(['python', 'python3', 'py']), ['-m', 'pytest', '--color=no', `--junitxml=${output}`, ...(selected ? [selected] : [])]);
                format = 'junit';
            }
            else if (framework === 'node') {
                add(tool(['node']), ['--test', '--test-reporter=junit', `--test-reporter-destination=${output}`, ...(selection.name ? [`--test-name-pattern=^${escapeRegex(selection.name)}$`] : []), ...(selection.file ? [selection.file] : [])]);
                format = 'junit';
            }
            else if (framework === 'vitest' || framework === 'jest') {
                const script = path.join(root, 'node_modules', framework, framework === 'vitest' ? 'vitest.mjs' : 'bin/jest.js');
                if (!sync.existsSync(script))
                    throw new Error(`${framework} is not installed in this project. Install its test dependencies first.`);
                const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
                const configured = splitArgs(pkg.scripts?.test || '').slice(1).filter(arg => !['run', 'watch'].includes(arg));
                add(tool(['node']), [script, ...configured, ...(framework === 'vitest' ? ['run', '--reporter=json', `--outputFile=${output}`] : ['--runInBand', '--json', `--outputFile=${output}`]), ...(selection.file ? [selection.file] : []), ...(selection.name ? ['-t', `^${escapeRegex(selection.name)}$`] : [])]);
                format = 'jest';
            }
            else if (framework === 'go') {
                let packages = selection.file ? ['./' + path.dirname(selection.file).split(path.sep).join('/')] : ['./...'];
                const module = await fs.readFile(path.join(root, 'go.mod'), 'utf8').then(text => text.match(/^module\s+(\S+)/m)?.[1]).catch(() => null);
                if (selection.package && module) {
                    if (selection.package !== module && !selection.package.startsWith(module + '/'))
                        throw new Error('The selected Go package does not belong to this module.');
                    packages = ['.' + selection.package.slice(module.length)];
                }
                if (!module && !sync.existsSync(path.join(root, 'go.work'))) {
                    const folder = selection.file ? path.dirname(path.resolve(root, selection.file)) : root;
                    packages = (await fs.readdir(folder)).filter(name => name.endsWith('.go')).map(name => this.guard.assertAllowed(path.join(folder, name), root));
                }
                add(tool(['go']), ['test', '-json', ...(selection.name ? ['-run', selection.name.split('/').map(name => `^${escapeRegex(name)}$`).join('/')] : []), ...packages]);
                format = 'go';
            }
            else if (framework === 'cargo') {
                add(tool(['cargo']), ['test', '--color', 'never', ...(selection.name ? [selection.name, '--', '--exact'] : [])]);
                format = 'cargo';
            }
            else if (framework === 'rustc') {
                const source = selection.file || (await this.runner.plan({ root, language, action: 'build' })).steps[0].args[0];
                const executable = path.join(directory, `${runId}-${index}${process.platform === 'win32' ? '.exe' : ''}`);
                add(tool(['rustc']), ['--test', source, '-o', executable]);
                steps[0].continueOnFailure = false;
                add(executable, ['--color', 'never', ...(selection.name ? [selection.name, '--exact'] : [])]);
                format = 'cargo';
            }
            else if (framework === 'phpunit') {
                add(tool(['php']), [path.join(root, 'vendor/bin/phpunit'), '--log-junit', output, ...(selection.file ? [selection.file] : []), ...(selection.name ? ['--filter', `(?:^|::)${escapeRegex(selection.name)}$`] : [])]);
                format = 'junit';
            }
            else if (framework === 'dotnet') {
                add(tool(['dotnet']), ['test', '--logger', `trx;LogFileName=${runId}-${index}.trx`, '--results-directory', directory, ...(selection.name ? ['--filter', `FullyQualifiedName=${selection.name}`] : [])]);
                format = 'trx';
            }
            else {
                if (framework === 'project' && !['javascript', 'typescript', 'node', 'lua', 'kotlin', 'zig', 'swift', 'ruby', 'scala', 'odin', 'terraform'].includes(language) && !(language === 'elixir' && sync.existsSync(path.join(root, 'mix.exs'))) && !(language === 'perl' && sync.existsSync(path.join(root, 't'))))
                    throw new Error('No test framework was detected. Configure a custom test runner under Settings → Languages → Project environment.');
                const plan = await this.runner.plan({ root, action: 'test', language });
                steps = plan.steps.map(step => ({ ...step, env: { ...context.env, ...(step.env || {}) } }));
                if (framework === 'ctest') {
                    const step = steps.find(step => /ctest(?:\.exe)?$/i.test(step.command));
                    if (step) {
                        step.args.push('--output-junit', output);
                        format = 'junit';
                    }
                }
            }
            plans.push({ steps, output, format, selection, text: '' });
        }
        await fs.writeFile(path.join(directory, 'latest.json'), JSON.stringify({ runId, running: true, reports: [] }));
        let text = '';
        const owners = plans.flatMap(plan => plan.steps.map(() => plan));
        let activePlan;
        return this.runner.executePrepared({ root, language, action: 'test', steps: plans.flatMap(plan => plan.steps) }, {
            onStepStart: index => { activePlan = owners[index]; },
            onStep: (index, code) => { owners[index].code ||= code; },
            onOutput: (chunk) => { if (text.length < 16 * 1024 * 1024) {
                text += chunk;
                if (activePlan)
                    activePlan.text += chunk;
            } },
            onFinished: async (code, stopped) => {
                let reports = [];
                for (const plan of plans) {
                    try {
                        reports.push(...await this.parse(root, language, framework, plan, plan.text, plan.code ?? code));
                    }
                    catch (error) {
                        reports.push(report('Invalid test report', [{ name: 'Test report could not be read', className: framework, status: 'failed', time: 0, message: error.message, details: text.slice(-16000) }], language, framework));
                    }
                }
                if (stopped)
                    reports = [report('Cancelled test run', [{ name: 'Test run cancelled', className: framework, status: 'skipped', time: 0, message: 'Cancelled', details: '' }], language, framework)];
                if (!reports.length)
                    reports = [report(framework, [{ name: 'Test runner produced no individual results', className: framework, status: 'failed', time: 0, message: 'No test results were reported.', details: text.slice(-16000) }], language, framework)];
                for (const result of reports)
                    result.runId = runId;
                const temporary = path.join(directory, `${runId}.json`);
                await fs.writeFile(temporary, JSON.stringify({ runId, running: false, code, reports }));
                await fs.rename(temporary, path.join(directory, 'latest.json'));
                this.send('tests:changed', { root, runId, code });
            },
        });
    }
    async parse(root, language, framework, plan, text, code) {
        const contents = await fs.readFile(plan.output, 'utf8').catch(() => '');
        let reports = [];
        if (plan.format === 'junit' && contents)
            reports = junitReports(contents, language, framework);
        if (plan.format === 'unittest' && contents)
            reports = [report('unittest', JSON.parse(contents).map(test => ({ ...test, message: test.status === 'failed' ? 'Test failed' : '', details: test.details || '', target: test.file ? targetId({ file: path.relative(root, test.file), name: test.testName, classType: test.classType }) : undefined })), language, framework)];
        if (plan.format === 'jest' && contents)
            reports = (JSON.parse(contents).testResults || []).map(result => report(path.basename(result.name), array(result.assertionResults).map(test => ({ name: test.fullName || test.title, className: result.name, time: Number(test.duration || 0) / 1000, status: ['pending', 'todo', 'skipped', 'disabled'].includes(test.status) ? 'skipped' : test.status === 'passed' ? 'passed' : 'failed', message: (test.failureMessages || []).join('\n'), details: (test.failureMessages || []).join('\n'), file: result.name, line: test.location?.line || 1, target: targetId({ file: path.relative(root, result.name), name: test.fullName || test.title }) })), language, framework));
        if (plan.format === 'go') {
            const cases = new Map();
            for (const line of text.split('\n')) {
                let event;
                try {
                    event = JSON.parse(line);
                }
                catch {
                    continue;
                }
                if (!event.Test)
                    continue;
                const key = `${event.Package}#${event.Test}`, test = cases.get(key) || { name: event.Test, className: event.Package, time: 0, status: 'skipped', message: '', details: '', target: targetId({ name: event.Test, file: plan.selection.file, package: event.Package }) };
                if (event.Output)
                    test.details += event.Output;
                if (['pass', 'fail', 'skip'].includes(event.Action)) {
                    test.status = ({ pass: 'passed', fail: 'failed', skip: 'skipped' })[event.Action];
                    test.time = Number(event.Elapsed) || 0;
                }
                cases.set(key, test);
            }
            if (cases.size)
                reports = [report('Go tests', [...cases.values()], language, framework)];
        }
        if (plan.format === 'cargo') {
            const cases = [...text.matchAll(/^test (.+?) \.{3} (ok|FAILED|ignored)/gm)].map(match => ({ name: match[1], className: 'cargo', status: ({ ok: 'passed', FAILED: 'failed', ignored: 'skipped' })[match[2]], time: 0, message: match[2] === 'FAILED' ? 'Test failed' : '', details: match[2] === 'FAILED' ? text.slice(-16000) : '', ...(!match[1].includes(' - ') ? { target: targetId({ name: match[1] }) } : {}) }));
            if (cases.length)
                reports = [report('Rust tests', cases, language, framework)];
        }
        if (plan.format === 'trx') {
            const xml = await fs.readFile(plan.output.replace(/\.report$/, '.trx'), 'utf8').catch(() => '');
            if (xml) {
                const data = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(xml);
                const definitions=new Map(array(data.TestRun?.TestDefinitions?.UnitTest).map(test=>[test.id,test.TestMethod]));
                reports = [report('.NET tests', array(data.TestRun?.Results?.UnitTestResult).map(test => {
                    const method=definitions.get(test.testId),className=String(method?.className || 'dotnet').split(',')[0];
                    const duration=String(test.duration || '').match(/^(\d+):(\d+):([\d.]+)$/);
                    return { name: test.testName, className, time:duration?Number(duration[1])*3600+Number(duration[2])*60+Number(duration[3]):0, status: test.outcome === 'Passed' ? 'passed' : test.outcome === 'NotExecuted' ? 'skipped' : 'failed', message: test.Output?.ErrorInfo?.Message || '', details: test.Output?.ErrorInfo?.StackTrace || '', ...(method?.name?{target:targetId({name:className+'.'+method.name})}:{}) };
                }), language, framework)];
            }
        }
        if (plan.format === 'aggregate')
            reports = [report(`${framework} · aggregate result`, [{ name: 'Project test command (aggregate)', className: framework, time: 0, status: code === 0 ? 'passed' : 'failed', message: code === 0 ? 'Individual test results are not available for this runner.' : 'Test command failed.', details: text.slice(-16000) }], language, framework)];
        for (const result of reports) {
            result.target = targetId(plan.selection.file ? { file: plan.selection.file } : {});
            for (const test of result.cases) {
                if (framework === 'pytest' && !test.file) {
                    const parts = test.className.split('.');
                    while (parts.length) {
                        const file = path.join(root, ...parts) + '.py';
                        if (sync.existsSync(file)) {
                            test.file = file;
                            test.target = targetId({ file: path.relative(root, file), classType: test.className.split('.').slice(parts.length).join('::'), name: test.name });
                            break;
                        }
                        parts.pop();
                    }
                }
                if (!test.file && plan.selection.file)
                    test.file = path.resolve(root, plan.selection.file);
                if (test.file) {
                    try {
                        test.file = this.guard.assertAllowed(path.resolve(root, test.file), root);
                    }
                    catch {
                        delete test.file;
                        delete test.target;
                    }
                }
                if (!test.target && ['pytest', 'node', 'phpunit'].includes(framework) && test.file)
                    test.target = targetId({ file: path.relative(root, test.file), name: test.selectorName || test.name });
                if (framework === 'custom' && this.custom(root).args.some(arg => arg.includes('{name}')))
                    test.target = targetId({ name: test.name, ...(test.file ? { file: path.relative(root, test.file) } : {}) });
            }
        }
        if (code !== 0 && reports.length && !reports.some(report => report.failures || report.errors))
            reports.push(report('Test runner error', [{ name: 'Runner failed outside a test', className: framework, status: 'failed', time: 0, message: 'Test command failed.', details: text.slice(-16000) }], language, framework));
        return reports;
    }
    async results(root) { root = this.guard.assertWorkspace(root); try {
        return JSON.parse(await fs.readFile(path.join(root, '.kiwi/tests/latest.json'), 'utf8')).reports || [];
    }
    catch {
        return [];
    } }
}
module.exports = { PolyglotTestService, targetId, readTarget, junitReports };
