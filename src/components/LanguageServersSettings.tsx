import { ExternalLink, RefreshCw, Download, Sparkles, Plus, Trash2, Pencil, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SyntaxProfileKind } from "../language/polyglot-syntax";
import type { CustomLanguageDefinition, LanguageServerConfiguration, LanguageServerStatus } from "../types";
import { t } from "../i18n";
import "./LanguageServersSettings.css";

const PROFILE_OPTIONS: Array<{ value: SyntaxProfileKind; label: string }> = [
  { value: "c-like", label: "C / Java / Brace ({ })" },
  { value: "python-like", label: "Python / Indentation" },
  { value: "hash-script", label: "Hash Script / # Comments" },
  { value: "ruby-like", label: "Ruby / Elixir (do..end)" },
  { value: "lua-like", label: "Lua (function..end)" },
  { value: "shell", label: "Shell / Bash" },
  { value: "ml", label: "Haskell / OCaml / F#" },
  { value: "lisp", label: "Clojure / Lisp (( ))" },
  { value: "yaml", label: "YAML" },
  { value: "toml", label: "TOML" },
  { value: "hcl", label: "HCL / Terraform / INI" },
  { value: "html", label: "HTML / Tags" },
  { value: "markup", label: "XML / Markup" },
  { value: "css", label: "CSS / SCSS / Less" },
  { value: "sql", label: "SQL" },
  { value: "none", label: "Keine Syntaxregeln" },
];

export function LanguageServersSettings({ root, configuration, customLanguages = [], onChange, onCustomLanguagesChange }: {
  root: string;
  configuration: Record<string, LanguageServerConfiguration>;
  customLanguages?: CustomLanguageDefinition[];
  onChange: (configuration: Record<string, LanguageServerConfiguration>) => void;
  onCustomLanguagesChange?: (customLanguages: CustomLanguageDefinition[]) => void;
}) {
  const [servers, setServers] = useState<LanguageServerStatus[]>([]);
  const [filterQuery, setFilterQuery] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);
  const [editingCustomId, setEditingCustomId] = useState("");
  const [draftName, setDraftName] = useState("");
  const [draftId, setDraftId] = useState("");
  const [draftExtensions, setDraftExtensions] = useState("");
  const [draftProfile, setDraftProfile] = useState<SyntaxProfileKind>("c-like");
  const [draftLineComment, setDraftLineComment] = useState("//");
  const [draftBlockStart, setDraftBlockStart] = useState("");
  const [draftBlockEnd, setDraftBlockEnd] = useState("");
  const [draftKeywords, setDraftKeywords] = useState("");
  const [draftRunCommand, setDraftRunCommand] = useState("");
  const [draftBuildCommand, setDraftBuildCommand] = useState("");
  const [draftTestCommand, setDraftTestCommand] = useState("");
  const [draftLspCommand, setDraftLspCommand] = useState("");
  const [draftSampleCode, setDraftSampleCode] = useState("");
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState("");
  const [installingAll, setInstallingAll] = useState(false);
  const [installStatus, setInstallStatus] = useState("");
  const [problem, setProblem] = useState("");
  const refresh = async () => {
    try { setServers(await window.kiwi!.polyglot.status(root || undefined)); }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  useEffect(() => { void refresh(); }, [root, customLanguages.length]);
  useEffect(() => window.kiwi?.polyglot.onStatus(() => { void refresh(); }), [root]);
  const change = (server: LanguageServerStatus, patch: Partial<LanguageServerConfiguration>) => {
    const current = configuration[server.languageId] || { enabled: true, command: "", args: server.args };
    onChange({ ...configuration, [server.languageId]: {
      ...current, ...patch,
    } });
  };
  const install = async (languageId: string) => {
    setBusy(languageId);
    setProblem("");
    try {
      const result = await window.kiwi!.polyglot.install(languageId);
      if (!result.installed) setProblem(result.reason || t("Installation fehlgeschlagen."));
      await refresh();
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(""); }
  };
  const installAll = async () => {
    setInstallingAll(true);
    setProblem("");
    setInstallStatus(t("Installiere alle Sprachserver (TypeScript, Python, PHP, Rust, Go, C#, Shell, SQL…) …"));
    try {
      const res = await window.kiwi?.polyglot?.installAll?.();
      if (res) {
        setInstallStatus(t(`${res.installed} von ${res.total} Sprachservern erfolgreich eingerichtet.`));
      }
      await refresh();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setInstallStatus("");
    } finally {
      setInstallingAll(false);
    }
  };
  const filteredServers = useMemo(() => {
    const needle = filterQuery.trim().toLowerCase();
    if (!needle) return servers;
    return servers.filter((server) =>
      server.name.toLowerCase().includes(needle)
      || server.languageId.toLowerCase().includes(needle)
      || server.serverName.toLowerCase().includes(needle));
  }, [filterQuery, servers]);

  const resetCustomDraft = () => {
    setAddingCustom(false);
    setEditingCustomId("");
    setDraftName("");
    setDraftId("");
    setDraftExtensions("");
    setDraftProfile("c-like");
    setDraftLineComment("//");
    setDraftBlockStart("");
    setDraftBlockEnd("");
    setDraftKeywords("");
    setDraftRunCommand("");
    setDraftBuildCommand("");
    setDraftTestCommand("");
    setDraftLspCommand("");
    setDraftSampleCode("");
  };

  const editCustomLanguage = (lang: CustomLanguageDefinition) => {
    setEditingCustomId(lang.id);
    setDraftName(lang.name);
    setDraftId(lang.id);
    setDraftExtensions(lang.extensions.join(", "));
    setDraftProfile((lang.syntaxProfile as SyntaxProfileKind) || "c-like");
    setDraftLineComment(lang.lineComment ?? "//");
    setDraftBlockStart(lang.blockComment?.[0] || "");
    setDraftBlockEnd(lang.blockComment?.[1] || "");
    setDraftKeywords((lang.keywords || []).join(" "));
    setDraftRunCommand(lang.runCommand || "");
    setDraftBuildCommand(lang.buildCommand || "");
    setDraftTestCommand(lang.testCommand || "");
    setDraftLspCommand(lang.languageServer?.command || lang.lspCommand || "");
    setDraftSampleCode(lang.sampleCode || "");
    setAddingCustom(true);
    setProblem("");
  };

  const saveCustomLanguage = () => {
    const cleanName = draftName.trim();
    const id = (draftId.trim() || cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, "")).toLowerCase();
    if (!cleanName || !/^[a-z][a-z0-9_-]{0,31}$/.test(id)) {
      setProblem(t("Bitte gib einen gültigen Namen und eine Sprach-ID ein."));
      return;
    }
    const extensions = draftExtensions
      .split(/[\s,;]+/)
      .map((item) => item.trim().replace(/^\./, "").toLowerCase())
      .filter(Boolean);
    if (extensions.length === 0) {
      setProblem(t("Bitte gib mindestens eine Dateiendung an."));
      return;
    }
    const blockStart = draftBlockStart.trim();
    const blockEnd = draftBlockEnd.trim();
    const nextDef: CustomLanguageDefinition = {
      id,
      name: cleanName,
      extensions,
      syntaxProfile: draftProfile,
      lineComment: draftLineComment.trim(),
      ...(blockStart && blockEnd ? { blockComment: [blockStart, blockEnd] as [string, string] } : {}),
      keywords: draftKeywords.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean),
      ...(draftRunCommand.trim() ? { runCommand: draftRunCommand.trim() } : {}),
      ...(draftBuildCommand.trim() ? { buildCommand: draftBuildCommand.trim() } : {}),
      ...(draftTestCommand.trim() ? { testCommand: draftTestCommand.trim() } : {}),
      ...(draftLspCommand.trim() ? { lspCommand: draftLspCommand.trim() } : {}),
      ...(draftSampleCode.trim() ? { sampleCode: draftSampleCode } : {}),
    };
    const replacedId = editingCustomId || id;
    const nextList = [...customLanguages.filter((item) => item.id !== id && item.id !== replacedId), nextDef];
    onCustomLanguagesChange?.(nextList);
    resetCustomDraft();
    setProblem("");
  };

  const importCustomLanguagesJson = async (file: File) => {
    setProblem("");
    try {
      const parsed = JSON.parse(await file.text());
      const items: unknown[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.languages)
          ? parsed.languages
          : [];
      const valid = items.filter((entry): entry is CustomLanguageDefinition => {
        if (!entry || typeof entry !== "object") return false;
        const candidate = entry as Partial<CustomLanguageDefinition>;
        return typeof candidate.id === "string"
          && /^[a-z][a-z0-9_-]{0,31}$/.test(candidate.id.trim().toLowerCase())
          && typeof candidate.name === "string"
          && Boolean(candidate.name.trim())
          && Array.isArray(candidate.extensions)
          && candidate.extensions.length > 0;
      });
      if (!valid.length) {
        setProblem(t("Keine gültige Sprachdefinition im JSON gefunden."));
        return;
      }
      const merged = new Map(customLanguages.map((lang) => [lang.id, lang] as const));
      for (const def of valid) {
        const cleanId = def.id.trim().toLowerCase();
        merged.set(cleanId, { ...def, id: cleanId, name: def.name.trim() });
      }
      onCustomLanguagesChange?.([...merged.values()]);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const exportCustomLanguagesJson = () => {
    const payload = JSON.stringify({ version: 1, languages: customLanguages }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "languages.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const saveWorkspaceCustomLanguages = async () => {
    if (!root || !window.kiwi?.file) return;
    setProblem("");
    try {
      const separator = root.includes("\\") ? "\\" : "/";
      const targetPath = `${root.replace(/[\\/]+$/, "")}${separator}.kiwi${separator}languages.json`;
      await window.kiwi.file.write(targetPath, JSON.stringify({ version: 1, languages: customLanguages }, null, 2));
      setInstallStatus(t("Sprachen wurden nach .kiwi/languages.json gespeichert."));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  return <section className="settings-section language-server-settings">
    <h2>{t("Sprachen & Sprachserver")}</h2>
    <p>{t("Syntaxfarben, Schlüsselwörter, Vorlagen und Vorschläge aus geöffneten Dateien sind ohne Installation verfügbar. Sprachserver ergänzen typabhängige Autovervollständigung, Diagnosen und Navigation.")}</p>
    <p>{t("Java verwendet weiterhin JDT LS. HTML, CSS, JavaScript und TypeScript verwenden die integrierten Sprachdienste.")}</p>
    <p>{t("Leerer Programmpfad bedeutet automatische Erkennung. Änderungen werden mit Übernehmen aktiviert. Compiler und Laufzeiten werden getrennt installiert.")}</p>
    <div className="language-servers-actions" style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "12px 0" }}>
      <button type="button" className="primary-button" disabled={installingAll} onClick={() => void installAll()}><Sparkles size={13} /> {installingAll ? t("Installiere alle Sprachserver …") : t("Alle Sprachserver automatisch installieren")}</button>
      <button type="button" onClick={() => void refresh()}><RefreshCw size={13} /> {t("Sprachserver erkennen")}</button>
      <button type="button" onClick={() => void window.kiwi!.polyglot.stop(root || undefined).then(refresh).catch((error) => setProblem(String(error)))}><RefreshCw size={13} /> {t("Sprachserver neu starten")}</button>
      {onCustomLanguagesChange && (
        <>
          <button type="button" onClick={() => { if (addingCustom) resetCustomDraft(); else setAddingCustom(true); }}>
            <Plus size={13} /> {editingCustomId ? t("Eigene Sprache bearbeiten") : t("Eigene Sprache hinzufügen")}
          </button>
          <button type="button" onClick={() => importInputRef.current?.click()}>
            <Upload size={13} /> {t("Importieren")}
          </button>
          <button type="button" disabled={customLanguages.length === 0} onClick={exportCustomLanguagesJson}>
            <Download size={13} /> {t("Exportieren")}
          </button>
          {Boolean(root) && customLanguages.length > 0 && (
            <button type="button" onClick={() => void saveWorkspaceCustomLanguages()}>
              {t("In .kiwi/languages.json speichern")}
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) void importCustomLanguagesJson(picked);
            }}
          />
        </>
      )}
    </div>
    {addingCustom && (
      <div className="custom-language-form">
        <div className="custom-language-grid">
          <label>
            {t("Sprachname")}
            <input value={draftName} placeholder="z. B. MyDSL" onChange={(e) => setDraftName(e.target.value)} />
          </label>
          <label>
            {t("Sprach-ID")}
            <input value={draftId} placeholder="z. B. mydsl" disabled={Boolean(editingCustomId)} onChange={(e) => setDraftId(e.target.value)} />
          </label>
          <label>
            {t("Dateiendungen")}
            <input value={draftExtensions} placeholder="dsl, mdsl" onChange={(e) => setDraftExtensions(e.target.value)} />
          </label>
          <label>
            {t("Syntaxprofil")}
            <select value={draftProfile} onChange={(e) => setDraftProfile(e.target.value as SyntaxProfileKind)}>
              {PROFILE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label>
            {t("Zeilenkommentar")}
            <input value={draftLineComment} placeholder="//" onChange={(e) => setDraftLineComment(e.target.value)} />
          </label>
          <label>
            {t("Blockkommentar Start")}
            <input value={draftBlockStart} placeholder="/*" onChange={(e) => setDraftBlockStart(e.target.value)} />
          </label>
          <label>
            {t("Blockkommentar Ende")}
            <input value={draftBlockEnd} placeholder="*/" onChange={(e) => setDraftBlockEnd(e.target.value)} />
          </label>
          <label>
            {t("Ausführen-Befehl (optional)")}
            <input value={draftRunCommand} placeholder="mydsl {file}" onChange={(e) => setDraftRunCommand(e.target.value)} />
          </label>
          <label>
            {t("Build-Befehl (optional)")}
            <input value={draftBuildCommand} placeholder="mydsl build {root}" onChange={(e) => setDraftBuildCommand(e.target.value)} />
          </label>
          <label>
            {t("Test-Befehl (optional)")}
            <input value={draftTestCommand} placeholder="mydsl test {file}" onChange={(e) => setDraftTestCommand(e.target.value)} />
          </label>
          <label>
            {t("LSP-Befehl (optional)")}
            <input value={draftLspCommand} placeholder="mydsl-lsp" onChange={(e) => setDraftLspCommand(e.target.value)} />
          </label>
          <label>
            {t("Schlüsselwörter")}
            <input value={draftKeywords} placeholder="fn let if else return" onChange={(e) => setDraftKeywords(e.target.value)} />
          </label>
        </div>
        <label>
          {t("Beispielcode (optional)")}
          <textarea rows={3} spellCheck={false} value={draftSampleCode} placeholder="fn main() { ... }" onChange={(e) => setDraftSampleCode(e.target.value)} />
        </label>
        <div style={{ display: "flex", gap: "8px" }}>
          <button type="button" className="primary-button" onClick={saveCustomLanguage}>{t("Übernehmen")}</button>
          <button type="button" onClick={resetCustomDraft}>{t("Abbrechen")}</button>
        </div>
      </div>
    )}
    {customLanguages.length > 0 && (
      <div className="custom-language-list">
        {customLanguages.map((lang) => (
          <div className="custom-language-chip" key={lang.id}>
            <div>
              <strong>{lang.name}</strong>
              <small>.{lang.extensions.join(", .")} · {lang.syntaxProfile || "c-like"}{lang.lspCommand ? ` · LSP: ${lang.lspCommand}` : ""}</small>
            </div>
            {onCustomLanguagesChange && (
              <div className="custom-language-chip-actions">
                <button type="button" onClick={() => editCustomLanguage(lang)} title={t("Bearbeiten")}>
                  <Pencil size={13} />
                </button>
                <button type="button" onClick={() => onCustomLanguagesChange(customLanguages.filter((item) => item.id !== lang.id))} title={t("Entfernen")}>
                  <Trash2 size={13} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    )}
    <input
      className="language-server-filter"
      type="search"
      value={filterQuery}
      placeholder={t("Sprachen durchsuchen …")}
      onChange={(event) => setFilterQuery(event.target.value)}
    />
    {installStatus && <p className="settings-notice" style={{ color: "var(--accent, #61dafb)", fontWeight: 500, margin: "6px 0" }}>{installStatus}</p>}
    {problem && <p role="alert" className="settings-error">{problem}</p>}
    {filteredServers.map((server) => {
      const custom = configuration[server.languageId];
      return <article className="setting-row language-server-card" key={server.languageId}>
        <header><strong>{server.name}</strong><span className={server.available ? "available" : "missing"}>{server.serverName} · {server.available ? t("Verfügbar") : t("Nicht verfügbar")}</span></header>
        <label className="language-server-enabled"><input type="checkbox" checked={custom?.enabled !== false} onChange={(event) => change(server, { enabled: event.target.checked })} />{t("Sprachserver aktivieren")}</label>
        <label>{t("Programm oder vollständiger Pfad")}<input value={custom?.command || ""} placeholder={server.command} spellCheck={false} onChange={(event) => change(server, { command: event.target.value })} /></label>
        <label>{t("Argumente, eines pro Zeile")}<textarea rows={2} spellCheck={false} value={(custom?.args || server.args).join("\n")} onChange={(event) => change(server, { args: event.target.value.split("\n").filter(Boolean) })} /></label>
        {server.reason && <small>{server.reason}</small>}
        {server.installHint && <code>{server.installHint}</code>}
        <footer>
          {server.docsUrl && <button type="button" onClick={() => void window.kiwi?.app.openExternal(server.docsUrl!).catch(() => undefined)}><ExternalLink size={13} /> {t("Installationsanleitung")}</button>}
          {Boolean(server.npmPackage) && <button type="button" disabled={Boolean(busy) || installingAll} onClick={() => void install(server.languageId)}><Download size={13} /> {busy === server.languageId ? t("Wird installiert …") : t("Für Kiwi installieren")}</button>}
        </footer>
      </article>;
    })}
  </section>;
}
