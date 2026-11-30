import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { checkGitHubStatus, type GhStatus } from "../github/api";
import { HarnessesSection } from "./HarnessesSection";
import { TeamsSection } from "../teams/TeamsSection";
import { UpdatesSection } from "../updater/UpdatesSection";

/** @adr ADR-0016.D5 */
export const settingsSections = ["Harnesses", "Teams", "Updates", "GitHub"] as const;

type Section = (typeof settingsSections)[number];

/** @adr ADR-0016.D5 */
export interface SettingsViewProps {
  onClose: () => void;
  onHarnessesChanged?: () => void;
  checkStatus?: () => Promise<GhStatus>;
}

/** @adr ADR-0016.D5 */
/** @adr ADR-0027.D1 */
export function SettingsView({ onClose, onHarnessesChanged, checkStatus = checkGitHubStatus }: SettingsViewProps) {
  const [section, setSection] = useState<Section>(() => typeof window !== "undefined" && window.location.hash.toLowerCase() === "#teams" ? "Teams" : "Harnesses");
  const [github, setGithub] = useState<GhStatus | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);

  useEffect(() => {
    const navigate = () => { const hash = window.location.hash.toLowerCase(); if (hash === "#teams") setSection("Teams"); else if (hash === "#harnesses") setSection("Harnesses"); };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useEffect(() => {
    let active = true;
    checkStatus().then((status) => {
      if (active) setGithub(status);
    }).catch((cause) => {
      if (active) setGithubError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => {
      active = false;
    };
  }, [checkStatus]);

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
            <Button key={name} variant={section === name ? "secondary" : "ghost"} className="w-full justify-start" aria-current={section === name ? "page" : undefined} onClick={() => setSection(name)}>{name}</Button>
          ))}
        </nav>
        <main className="min-w-0 flex-1 overflow-auto p-6">
          <div className="mx-auto max-w-[calc(880*var(--fw))]">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div><h1 className="text-xl font-medium">{section}</h1><p className="mt-1 text-sm text-muted-foreground">{section === "Harnesses" ? "Agent CLIs BentoBox can start. Detection runs on the login-shell PATH; set a path when a binary lives elsewhere." : section === "Teams" ? "Configure roles and ordered model fallbacks for your agents." : "Connect your workflow using the GitHub CLI."}</p></div>
              <Button variant="outline" size="sm" onClick={onClose}>Back to session</Button>
            </div>
            {section === "Harnesses" && <HarnessesSection onHarnessesChanged={onHarnessesChanged} />}
            {section === "Teams" && <TeamsSection />}
            {section === "Updates" && <UpdatesSection />}
            {section === "GitHub" && <section><h2 className="mb-2 font-medium">Connection</h2><p className="mb-4 text-sm text-muted-foreground">BentoBox uses your existing GitHub CLI authentication.</p><Card className="shadow-none"><CardContent>{githubError ? <p role="alert">GitHub status unavailable: {githubError}</p> : github === null ? "Checking GitHub CLI…" : <><p>{github.installed ? "GitHub CLI detected" : "GitHub CLI unavailable"}</p><p className="text-sm text-muted-foreground">{github.message}</p>{!github.installed && <p className="text-sm text-muted-foreground">Install the GitHub CLI to use GitHub features.</p>}{github.installed && !github.authenticated && <p className="text-sm text-muted-foreground">Run <code>gh auth login</code> to sign in.</p>}{github.authenticated && github.username && <p className="text-sm text-muted-foreground">Signed in as {github.username}</p>}</>}</CardContent></Card></section>}
          </div>
        </main>
      </div>
    </div>
  );
}
