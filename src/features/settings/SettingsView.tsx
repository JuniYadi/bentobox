import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { checkGitHubStatus, type GhStatus } from "../github/api";
import { HarnessesSection } from "./HarnessesSection";
import { TeamsSection } from "../teams/TeamsSection";
import { UpdatesSection } from "../updater/UpdatesSection";
import { settingsGet, settingsSet } from "./api";
import { GeneralSection } from "./GeneralSection";
import { WorktreesSection } from "./WorktreesSection";
import { KeybindingsSection } from "./KeybindingsSection";
import { GitHubPreferences } from "./GitHubPreferences";
import { AtlassianPreferences } from "./AtlassianPreferences";
import { RoutingSection } from "./RoutingSection";
import { PermissionsSection } from "./PermissionsSection";
import { UsageSection } from "../usage/UsageSection";
import { CustomHarnesses } from "./CustomHarnesses";
import { McpSection } from "../mcp/McpSection";
import { SkillsSection } from "../skills/SkillsSection";
import { DataRetentionSection } from "../mcp/DataRetentionSection";

/** @adr ADR-0030.D1 */
/** @adr ADR-0016.D5 */
/** @adr ADR-0084.D4 */
export const settingsSections = ["General", "Harnesses", "Teams", "MCP", "Skills", "Routing", "Permissions", "Data & Retention", "Usage", "Updates", "GitHub", "Atlassian", "Worktrees", "Keybindings"] as const;

type Section = (typeof settingsSections)[number];

const SECTION_DESCRIPTIONS: Record<Section, string> = {
  General: "Personalize your workspace and app preferences.",
  Harnesses: "Agent CLIs BentoBox can start. Detection runs on the login-shell PATH; set a path when a binary lives elsewhere.",
  Teams: "Configure roles and ordered model fallbacks for your agents.",
  MCP: "Browse, approve, and manage MCP servers across harnesses and scopes.",
  Skills: "Manage reusable SKILL.md instruction folders served via the bentobox MCP server.",
  Routing: "Set routing and approval preferences for your agents.",
  Permissions: "Manage saved command permission rules and review approval/denial history.",
  "Data & Retention": "Manage MCP audit history, retention policy, and cleanup.",
  Usage: "Tokens and estimated cost per day, week or month, from this device only.",
  Updates: "Manage application updates.",
  GitHub: "Connect your workflow using the GitHub CLI.",
  Atlassian: "Connect Jira Cloud via REST API to browse issues and start sessions from tickets.",
  Worktrees: "Control isolated working directories and cleanup.",
  Keybindings: "Find and customize keyboard shortcuts.",
};

let sectionWrites = Promise.resolve();
function persistSection(section: Section): Promise<void> {
  const write = sectionWrites.then(() => settingsSet("settings.section", section));
  sectionWrites = write.catch(() => {});
  return write;
}

/** @adr ADR-0016.D5 */
export interface SettingsViewProps {
  onClose: () => void;
  hasPreviousSession?: boolean;
  onHarnessesChanged?: () => void;
  checkStatus?: () => Promise<GhStatus>;
}

/** @adr ADR-0030.D1 */
/** @adr ADR-0033.D4 */
/** @adr ADR-0016.D5 */
/** @adr ADR-0027.D1 */
export function SettingsView({ onClose, hasPreviousSession = true, onHarnessesChanged, checkStatus = checkGitHubStatus }: SettingsViewProps) {
  const [section, setSection] = useState<Section>("Harnesses");
  const [github, setGithub] = useState<GhStatus | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [defaultAccount, setDefaultAccount] = useState<string | null>(null);
  const contentRef = useRef<HTMLElement>(null);
  const sectionChanged = useRef(false);
  const [navigationError, setNavigationError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const fromFragment = () => {
      const fragment = window.location.hash.slice(1);
      return settingsSections.find((name) => name.toLowerCase() === fragment.toLowerCase()) ?? "Teams";
    };
    const navigateFromFragment = () => {
      sectionChanged.current = true;
      const next = fromFragment();
      setSection(next);
      window.history.replaceState(null, "", `#${next.toLowerCase()}`);
      void persistSection(next).then(() => { if (active) setNavigationError(null); }).catch((cause) => { if (active) setNavigationError(String(cause)); });
      if (contentRef.current) contentRef.current.scrollTop = 0;
    };
    if (window.location.hash) navigateFromFragment();
    else void settingsGet("settings.section").then((saved) => {
      if (active && !sectionChanged.current) {
        const next = settingsSections.find((name) => name === saved) ?? "Teams";
        setSection(next);
        window.history.replaceState(null, "", `#${next.toLowerCase()}`);
      }
    }).catch((cause) => { if (active) setNavigationError(String(cause)); });
    window.addEventListener("hashchange", navigateFromFragment);
    return () => { active = false; window.removeEventListener("hashchange", navigateFromFragment); };
  }, []);

  function selectSection(name: Section) {
    sectionChanged.current = true;
    setSection(name);
    window.history.replaceState(null, "", `#${name.toLowerCase()}`);
    if (contentRef.current) contentRef.current.scrollTop = 0;
    void persistSection(name).then(() => setNavigationError(null)).catch((cause) => setNavigationError(String(cause)));
  }

  useEffect(() => {
    let active = true;
    setGithub(null);
    setGithubError(null);
    checkStatus().then((status) => {
      if (active) setGithub(status);
    }).catch((cause) => {
      if (active) setGithubError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => {
      active = false;
    };
  }, [checkStatus]);

  useEffect(() => {
    let active = true;
    void settingsGet("github.default_account").then((value) => { if (active) setDefaultAccount(typeof value === "string" && value ? value : null); }).catch(() => {});
    return () => { active = false; };
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <div><span className="text-muted-foreground">Settings</span><span aria-hidden="true"> › </span>{section}</div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close settings">×</Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="w-[clamp(10rem,calc(200*var(--fw)),15rem)] shrink-0 border-r p-4">
          <h2 className="mb-2 text-sm text-muted-foreground">Settings</h2>
          {settingsSections.map((name) => (
            <Button key={name} variant={section === name ? "secondary" : "ghost"} className="w-full justify-start" aria-current={section === name ? "page" : undefined} disabled={name === "GitHub" && github === null && !githubError} title={name === "GitHub" && github === null && !githubError ? "Checking GitHub CLI" : undefined} onClick={() => selectSection(name)}>{name}</Button>
          ))}
        </nav>
        <main ref={contentRef} className="min-w-0 flex-1 overflow-auto p-6">
          <div className="mx-auto max-w-[calc(880*var(--fw))]">
            {navigationError && <p role="alert">Could not save settings navigation: {navigationError}</p>}
            <div className="mb-6 flex items-start justify-between gap-4">
              <div><h1 className="text-xl font-medium">{section}</h1><p className="mt-1 text-sm text-muted-foreground">{SECTION_DESCRIPTIONS[section]}</p></div>
              <Button variant="outline" size="sm" onClick={onClose} disabled={!hasPreviousSession} title={hasPreviousSession ? undefined : "No previous session"}>Back to session</Button>
            </div>
            {section === "General" && <GeneralSection />}
            {section === "Harnesses" && <HarnessesSection onHarnessesChanged={onHarnessesChanged} />}
            {section === "Harnesses" && <CustomHarnesses onChanged={onHarnessesChanged} />}
            {section === "Teams" && <TeamsSection />}
            {section === "MCP" && <McpSection />}
            {section === "Skills" && <SkillsSection />}
            {section === "Worktrees" && <WorktreesSection />}
            {section === "Keybindings" && <KeybindingsSection />}
            {section === "Routing" && <RoutingSection />}
            {section === "Permissions" && <PermissionsSection />}
            {section === "Data & Retention" && <DataRetentionSection />}
            {section === "Usage" && <UsageSection />}
            {section === "Updates" && <UpdatesSection />}
            {section === "GitHub" && <section><h2 className="mb-2 font-medium">Connection</h2><p className="mb-4 text-sm text-muted-foreground">BentoBox uses your existing GitHub CLI authentication.</p><Card className="shadow-none"><CardContent>{githubError ? <p role="alert">GitHub status unavailable: {githubError}</p> : github === null ? "Checking GitHub CLI…" : <><p>{github.installed ? "GitHub CLI detected" : "GitHub CLI unavailable"}</p><p className="text-sm text-muted-foreground">{github.message}</p>{!github.installed && <p className="text-sm text-muted-foreground">Install the GitHub CLI to use GitHub features.</p>}{github.installed && !github.authenticated && <p className="text-sm text-muted-foreground">Run <code>gh auth login</code> to sign in.</p>}{github.authenticated && (github.accounts?.length ?? 0) > 0 && <div className="mt-3 grid gap-1"><p className="text-sm font-medium">Accounts</p>{github.accounts?.map((account) => <div key={account} className="flex items-center justify-between gap-2 text-sm"><span>{account}{account === github.username ? " (active in gh)" : ""}{account === defaultAccount ? " · default" : ""}</span>{account !== defaultAccount && <Button type="button" size="sm" variant="outline" aria-label={`Set ${account} as default`} onClick={() => void settingsSet("github.default_account", account).then(() => setDefaultAccount(account)).catch((cause) => setGithubError(String(cause)))}>Set as default</Button>}</div>)}{defaultAccount && !github.accounts?.includes(defaultAccount) && <p role="alert" className="text-sm text-destructive">Default account {defaultAccount} is no longer logged in to gh; the gh active account is used instead.</p>}<p className="text-xs text-muted-foreground">Projects without their own account use the default. Choose a project's account in its settings.</p></div>}</>}</CardContent></Card></section>}
            {section === "GitHub" && <GitHubPreferences available={github?.installed === true && !githubError} statusLoading={github === null && !githubError} onRecheck={async () => { setGithub(null); setGithubError(null); try { setGithub(await checkStatus()); } catch (cause) { setGithubError(cause instanceof Error ? cause.message : String(cause)); } }} />}
            {section === "Atlassian" && <AtlassianPreferences />}
          </div>
        </main>
      </div>
    </div>
  );
}
