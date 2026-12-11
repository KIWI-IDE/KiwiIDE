const fs = require('node:fs');
const path = require('node:path');
const TOOL_NAMES = [
  'python', 'node', 'npm', 'npx', 'java', 'javac', 'cargo', 'rustc', 'go', 'dotnet',
  'php', 'composer', 'lua', 'luac', 'clang', 'clang++', 'gcc', 'g++', 'cmake', 'ctest',
  'kotlinc', 'dart', 'zig', 'swift', 'swiftc', 'ruby', 'bundle', 'elixir', 'mix', 'Rscript',
  'scala', 'scala-cli', 'sbt', 'bash', 'sh', 'pwsh', 'powershell', 'perl', 'prove',
  'godot', 'terraform', 'nasm', 'odin', 'sqlite3', 'AutoHotkey64', 'AutoHotkey', 'AutoHotkey32',
  'ghc', 'cabal', 'stack', 'runghc', 'ocaml', 'dune', 'clojure', 'clj', 'erl', 'erlc',
  'escript', 'rebar3', 'nim', 'nimble', 'julia', 'v', 'gleam', 'solc', 'forge',
  'nix', 'nix-instantiate', 'groovy', 'taplo',
];
function normalizeEnvironment(value = {}) {
    value = value || {};
    const tools = {}, variables = {}, versions = {};
    for (const [name, file] of Object.entries(value.tools || {})) {
        if (TOOL_NAMES.includes(name) && typeof file === 'string' && file.trim()) {
            if (!path.isAbsolute(file.trim()) || /[\r\n\0]/.test(file))
                throw new Error(`Use an absolute executable path for ${name}.`);
            tools[name] = file.trim();
        }
    }
    for (const [name, content] of Object.entries(value.variables || {})) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || typeof content !== 'string' || /\0/.test(content))
            throw new Error('Invalid environment variable.');
        variables[name] = content;
    }
    for (const [language, version] of Object.entries(value.versions || {})) {
        if (typeof version === 'string' && version.trim()) {
            if (!/^[A-Za-z][\w-]*$/.test(language) || !/^\d+(?:\.\d+){0,2}$/.test(version.trim()))
                throw new Error('Use a language version such as 3.12 or 8.3.');
            versions[language] = version.trim();
        }
    }
    return { tools, variables, versions };
}
function executable(file) { try {
    return fs.statSync(file).isFile() && (process.platform === 'win32' || Boolean(fs.statSync(file).mode & 0o111));
}
catch {
    return false;
} }
function toolKey(command) { return path.basename(command).replace(/\.(exe|cmd|bat)$/i, '').replace(/^python3$/, 'python'); }
class ProjectEnvironmentService {
    constructor(guard, settings, options = {}) { this.guard = guard; this.settings = settings; this.base = options.env || process.env; this.defaultJdk = options.defaultJdk || ''; this.resolveJdk = options.resolveJdk; this.jdks = new Map(); }
    async prepare(root) { root = this.guard.assertWorkspace(root); const jdk = await this.resolveJdk?.(root); if (jdk?.available)
        this.jdks.set(root, jdk.path); return this.resolve(root); }
    resolve(root) {
        root = this.guard.assertWorkspace(root);
        let stored = {};
        try {
            stored = JSON.parse(fs.readFileSync(path.join(root, '.kiwi', 'project.json'), 'utf8'));
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw new Error(`Project environment could not be read: ${error.message}`);
        }
        const configuration = normalizeEnvironment(stored.environment);
        const tools = { ...configuration.tools };
        if (!tools.python)
            for (const folder of ['.venv', 'venv']) {
                const candidate = path.join(root, folder, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
                if (executable(candidate)) {
                    tools.python = candidate;
                    break;
                }
            }
        const env = { ...this.base };
        for (const [name, value] of Object.entries(configuration.variables)) {
            if (process.platform === 'win32')
                for (const old of Object.keys(env))
                    if (old.toLowerCase() === name.toLowerCase())
                        delete env[old];
            env[name] = value;
        }
        const jdk = stored.jdkPath || this.settings?.get?.().jdkPath || this.jdks.get(root) || (executable(path.join(this.defaultJdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')) ? this.defaultJdk : '');
        if (jdk) {
            env.JAVA_HOME = jdk;
            tools.java ||= path.join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
            tools.javac ||= path.join(jdk, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
        }
        const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
        env[pathKey] = [...new Set([...Object.values(tools).map(file => path.dirname(file)), env[pathKey] || ''].filter(Boolean))].join(path.delimiter);
        if (process.platform === 'win32') {
            const selectedPath = env[pathKey];
            for (const key of Object.keys(env))
                if (key.toLowerCase() === 'path')
                    delete env[key];
            env.PATH = selectedPath;
        }
        if (tools.python) {
            const venv = path.dirname(path.dirname(tools.python));
            if (fs.existsSync(path.join(venv, 'pyvenv.cfg')))
                env.VIRTUAL_ENV = venv;
        }
        if (tools.clang || tools.gcc)
            env.CC ||= tools.clang || tools.gcc;
        if (tools['clang++'] || tools['g++'])
            env.CXX ||= tools['clang++'] || tools['g++'];
        if (tools.rustc)
            env.RUSTC ||= tools.rustc;
        return { root, env, tools, versions: configuration.versions };
    }
    command(context, names) {
        for (const name of names) {
            const selected = context.tools[toolKey(name)];
            if (selected) {
                if (!executable(selected))
                    throw new Error(`Configured ${toolKey(name)} executable is missing: ${selected}`);
                return selected;
            }
        }
        const directories = String(context.env.PATH || context.env.Path || '').split(path.delimiter);
        for (const name of names) {
            if (path.isAbsolute(name) && executable(name))
                return name;
            const candidates = process.platform === 'win32' && !path.extname(name) ? [name, ...String(context.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map(ext => name + ext.toLowerCase())] : [name];
            for (const directory of directories)
                for (const candidate of candidates) {
                    const file = path.join(directory.replace(/^"|"$/g, ''), candidate);
                    if (executable(file))
                        return file;
                }
        }
        return names[0];
    }
    inspect(root) {
        const context = this.resolve(root);
        return { root: context.root, tools: TOOL_NAMES.map(name => { const file = this.commandForInspection(context, name); return { name, path: file, available: executable(file), selected: Boolean(context.tools[name]) }; }), versions: context.versions, virtualEnvironment: context.env.VIRTUAL_ENV || '', variableNames: Object.keys(normalizeEnvironment(this.readConfiguration(root)).variables) };
    }
    readConfiguration(root) { try {
        return JSON.parse(fs.readFileSync(path.join(root, '.kiwi', 'project.json'), 'utf8')).environment || {};
    }
    catch {
        return {};
    } }
    commandForInspection(context, name) { try {
        return this.command(context, [name]);
    }
    catch {
        return context.tools[name] || name;
    } }
}
function normalizeTestRunner(value = {}) {
    const command = String(value?.command || '').trim();
    if (command && (!path.isAbsolute(command) || /[\0\r\n]/.test(command)))
        throw new Error('Use an absolute path for the custom test runner.');
    const args = Array.isArray(value?.args) ? value.args : [];
    if (args.length > 100 || args.some(arg => typeof arg !== 'string' || arg.length > 12000 || arg.includes('\0')))
        throw new Error('Invalid test runner arguments.');
    return { command, args, format: value?.format === 'junit' ? 'junit' : 'aggregate' };
}
module.exports = { ProjectEnvironmentService, normalizeEnvironment, normalizeTestRunner, TOOL_NAMES };
