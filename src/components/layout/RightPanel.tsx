import * as React from "react";
import { FilesPanel } from "../../features/files/FilesPanel";
import { GitHubPanel } from "../../features/github/GitHubPanel";
import { cn } from "@/lib/utils";

/** @adr ADR-0016.D2 */
export interface RightPanelProps {
  collapsed?: boolean;
  projectPath?: string;
  projectName?: string;
  projectId?: number;
  sessionId?: number | null;
  onReveal?: () => void;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled?: boolean;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
  onBranchCheckout?: () => Promise<void> | void;
}

type PanelId = "github" | "files";
const PANELS: { id: PanelId; title: string }[] = [{ id: "github", title: "GitHub" }, { id: "files", title: "Files" }];

/** @adr ADR-0016.D2 */
/** @adr ADR-0060.D1 */
export function RightPanel({
  collapsed = false,
  projectPath,
  projectName,
  projectId,
  sessionId = null,
  onReveal,
  onUseAsPrompt,
  promptDisabled,
  onStartSession,
  onBranchCheckout,
}: RightPanelProps) {
  const [panel, setPanel] = React.useState<PanelId>("github");
  // The tree is mounted on first use, so a project's folders are not listed for users who never open Files.
  const [filesOpened, setFilesOpened] = React.useState(false);
  if (collapsed) return null;
  // Once opened, both panels stay mounted so GitHub's tabs and the file tree keep their state while hidden.
  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l">
      <nav aria-label="Right panel" className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        {PANELS.map(({ id, title }) => (
          <button
            key={id}
            type="button"
            aria-current={panel === id ? "page" : undefined}
            className={cn("h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground", panel === id && "bg-accent font-medium text-accent-foreground")}
            onClick={() => { setPanel(id); if (id === "files") setFilesOpened(true); }}
          >
            {title}
          </button>
        ))}
      </nav>
      <div hidden={panel !== "github"} className="flex min-h-0 flex-1 flex-col">
        <GitHubPanel
          key={`${projectPath ?? "no-project"}:${sessionId ?? "none"}`}
          projectPath={projectPath}
          projectName={projectName}
          projectId={projectId}
          sessionId={sessionId}
          onReveal={onReveal}
          onUseAsPrompt={onUseAsPrompt}
          promptDisabled={promptDisabled}
          onStartSession={onStartSession}
          onBranchCheckout={onBranchCheckout}
        />
      </div>
      {filesOpened ? (
        <div hidden={panel !== "files"} className="flex min-h-0 flex-1 flex-col">
          <FilesPanel projectPath={projectPath} sessionId={sessionId} active={panel === "files"} onUseAsPrompt={onUseAsPrompt} promptDisabled={promptDisabled} />
        </div>
      ) : null}
    </aside>
  );
}
