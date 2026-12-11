import { useEffect, useState } from 'react';
import type { ProjectEnvironment, ProjectSettings } from '../types';
const empty: ProjectEnvironment = { tools: {}, variables: {}, versions: {} };
export function ProjectEnvironmentSettings({ root, value, onChange, testRunner, onTestRunnerChange }: {
    root: string;
    value?: ProjectEnvironment;
    onChange: (value: ProjectEnvironment) => void;
    testRunner: ProjectSettings['testRunner'];
    onTestRunnerChange: (value: NonNullable<ProjectSettings['testRunner']>) => void;
}) {
    const configuration = value || empty;
    const [status, setStatus] = useState<Awaited<ReturnType<NonNullable<Window['kiwi']>['project']['environment']>>>();
    const [problem, setProblem] = useState('');
    const [tool, setTool] = useState(() => Object.keys(value?.tools || {})[0] || 'python');
    const [variable, setVariable] = useState('');
    const runner = testRunner || { command: '', args: [], format: 'aggregate' as const };
    const refresh = () => { if (root)
        void window.kiwi?.project.environment(root).then(setStatus).catch(error => setProblem(String(error))); };
    useEffect(refresh, [root]);
    const update = (section: keyof ProjectEnvironment, key: string, content: string) => onChange({ ...configuration, [section]: { ...configuration[section], [key]: content } });
    return <section className="project-environment-settings">
    <h2>Project environment</h2>
    {!root ? <p>Open a project to select its compilers and runtimes.</p> : <>
      <p>Run, tests, language servers and newly opened terminals use this project's environment. Empty paths use automatic detection. Apply changes before checking the resolved paths.</p>
      <p>Select Java SDKs under Java &amp; SDKs. Python's analysis version follows the selected interpreter and the project's Pyright configuration.</p>
      <div className="setting-row"><label>Tool<select value={tool} onChange={event => setTool(event.target.value)}>{(status?.tools || [{ name: 'python' }, { name: 'node' }, { name: 'go' }, { name: 'cargo' }, { name: 'php' }]).filter(entry => !['java', 'javac'].includes(entry.name)).map(entry => <option key={entry.name}>{entry.name}</option>)}</select></label>
        <label>Executable path<input aria-label="Project executable path" value={configuration.tools[tool] || ''} placeholder={status?.tools.find(entry => entry.name === tool)?.path || 'Automatic'} onChange={event => update('tools', tool, event.target.value)} spellCheck={false}/></label>
        <small>{status?.tools.find(entry => entry.name === tool)?.available ? 'Available' : 'Not found'} · {status?.tools.find(entry => entry.name === tool)?.selected ? 'Project selection' : 'Automatic detection'}</small>
      </div>
      {['php'].map(language => <div className="setting-row" key={language}><label>{language} analysis version<input value={configuration.versions[language] || ''} placeholder="Follow project / runtime" onChange={event => update('versions', language, event.target.value)}/></label></div>)}
      <p>Other language versions follow the project's build and language-server configuration. Existing terminals keep their environment; open a new terminal after applying changes.</p>
      <div className="setting-row"><label>Environment variable name<input value={variable} placeholder="MY_PROJECT_OPTION" onChange={event => setVariable(event.target.value)}/></label><button type="button" disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)} onClick={() => { update('variables', variable, ''); setVariable(''); }}>Add variable</button></div>
      {Object.entries(configuration.variables).map(([key, content]) => <div className="setting-row" key={key}><label>{key}<input value={content} onChange={event => update('variables', key, event.target.value)}/></label><button type="button" onClick={() => { const variables = { ...configuration.variables }; delete variables[key]; onChange({ ...configuration, variables }); }}>Remove</button></div>)}
      <p>These values are saved in .kiwi/project.json. Use your system's secret storage for credentials.</p>
      <button type="button" onClick={refresh}>Check saved environment</button>
      <h3>Custom test runner (optional)</h3>
      <p>Leave empty to detect the framework. For other languages or frameworks, select an executable and pass arguments individually. Use {'{report}'} for the JUnit report path; {'{file}'} and {'{name}'} enable selection.</p>
      <label>Test executable<input value={runner.command} placeholder="Automatic framework detection" onChange={event => onTestRunnerChange({ ...runner, command: event.target.value })}/></label>
      <label>Arguments, one per line<textarea rows={3} value={runner.args.join('\n')} onChange={event => onTestRunnerChange({ ...runner, args: event.target.value.split('\n') })}/></label>
      <label>Result format<select value={runner.format} onChange={event => onTestRunnerChange({ ...runner, format: event.target.value as 'aggregate' | 'junit' })}><option value="aggregate">Command exit status (aggregate)</option><option value="junit">JUnit XML report</option></select></label>
      {status?.virtualEnvironment && <p>Python environment: <code>{status.virtualEnvironment}</code></p>}
      {Object.entries(configuration.tools).filter(([, file]) => file).map(([name, file]) => <p key={name}><strong>{name}</strong> <code>{file}</code> {status?.tools.find(entry => entry.name === name)?.available ? '✓' : '— not found'}</p>)}
      {problem && <p role="alert">{problem}</p>}
    </>}
  </section>;
}
