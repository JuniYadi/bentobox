import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import type { DetectedHarness } from "../agent/api";

/** @adr ADR-0037.D1 ADR-0037.D3 ADR-0045.D1 */
export function Onboarding({ harnesses, loading, harnessesError, onRetryHarnesses, adding, error, onAddProject, onSettings }: { harnesses: DetectedHarness[]; loading: boolean; harnessesError: string | null; onRetryHarnesses: () => void; adding: boolean; error: string | null; onAddProject: () => void; onSettings: () => void }) {
  return <section className="flex flex-1 items-center justify-center p-8" aria-label="Welcome to BentoBox">
    <div className="w-full max-w-lg space-y-5 rounded-lg border bg-card p-8 text-card-foreground shadow-sm">
      <h1 className="text-xl font-semibold">Welcome to BentoBox</h1>
      <p className="text-sm text-muted-foreground">Add a project to start a session with your local agents.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={adding} onClick={onAddProject}>{adding ? "Adding project…" : "Add project"}</Button>
      <div className="space-y-2"><h2 className="text-sm font-medium">Detected harnesses</h2>
        {loading ? <div className="flex flex-wrap gap-2" aria-label="Checking harnesses" aria-busy="true"><Skeleton className="h-7 w-32 rounded-full" /><Skeleton className="h-7 w-28 rounded-full" /><Skeleton className="h-7 w-24 rounded-full" /></div> : harnessesError ? <div className="space-y-2"><p role="alert" className="text-sm text-destructive">{harnessesError}</p><Button variant="outline" onClick={onRetryHarnesses}>Retry</Button></div> : <div className="flex flex-wrap gap-2">{[["claude", "Claude Code"], ["codex", "Codex"], ["omp", "omp"], ["agy", "Antigravity"]].map(([id, name]) => {
          const found = harnesses.find((harness) => harness.capabilities.harness_id === id);
          return <span key={id} className="rounded-full border px-3 py-1 text-xs">{found?.runnable ? "✓" : "⚠"} {name} {found?.runnable ? "ready" : "unavailable"}</span>;
        })}</div>}
        <Button variant="link" className="h-auto p-0" onClick={onSettings}>Settings</Button>
      </div>
    </div>
  </section>;
}
