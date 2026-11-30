import { GitHubPanel } from "../../features/github/GitHubPanel";

/** @adr ADR-0016.D2 */
export interface RightPanelProps {
  collapsed?: boolean;
  projectPath?: string;
  projectName?: string;
  projectId?: number;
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
  onUseAsPrompt,
  promptDisabled,
  onStartSession,
  onBranchCheckout,
}: RightPanelProps) {
  if (collapsed) return null;
  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l">
      <GitHubPanel
        key={projectPath ?? "no-project"}
        projectPath={projectPath}
        projectName={projectName}
        projectId={projectId}
        onUseAsPrompt={onUseAsPrompt}
        promptDisabled={promptDisabled}
        onStartSession={onStartSession}
        onBranchCheckout={onBranchCheckout}
      />
    </aside>
  );
}
