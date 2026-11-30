import { Button } from "../../components/ui/button";
import type { DetectedHarness } from "../agent/api";

/** @adr ADR-0037.D1 */
export function Onboarding({ harnesses, loading, adding, error, onAddProject, onSettings }: { harnesses: DetectedHarness[]; loading: boolean; adding: boolean; error: string | null; onAddProject: () => void; onSettings: () => void }) {
  return <section className="flex flex-1 items-center justify-center p-8" aria-label="Welcome to BentoBox">
    <div className="w-full max-w-lg space-y-5 rounded-lg border bg-card p-8 text-card-foreground shadow-sm">
      <h1 className="text-xl font-semibold">Welcome to BentoBox</h1>
      <p className="text-sm text-muted-foreground">Add a project to start a session with your local agents.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={adding} onClick={onAddProject}>{adding ? "Adding project…" : "Add project"}</Button>
      <div className="space-y-2"><h2 className="text-sm font-medium">Detected harnesses</h2>
        {loading ? <p className="text-sm text-muted-foreground" aria-busy="true">Checking harnesses…</p> : <div className="flex flex-wrap gap-2">{[["claude", "Claude Code"], ["codex", "Codex"], ["omp", "omp"]].map(([id, name]) => {
          const found = harnesses.find((harness) => harness.capabilities.harness_id === id);
          return <span key={id} className="rounded-full border px-3 py-1 text-xs">{found?.runnable ? "✓" : "⚠"} {name} {found?.runnable ? "ready" : "unavailable"}</span>;
        })}</div>}
        <Button variant="link" className="h-auto p-0" onClick={onSettings}>Settings</Button>
      </div>
    </div>
  </section>;
}
