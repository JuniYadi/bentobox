import { GitHubPanel } from "../../features/github/GitHubPanel";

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

/** @adr ADR-0016.D2 */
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
  if (collapsed) return null;
  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l">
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
    </aside>
  );
}
