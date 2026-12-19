import { storedFraction } from "../../components/layout/geometry";

const widthKey = (project: string) => `bentobox:rightpanel:width:${project}`;

/** Width fraction saved for one project, or null when the project has none yet. @adr ADR-0061.D3 */
export function loadProjectPanelWidth(project: string): number | null {
  try { return storedFraction(localStorage.getItem(widthKey(project))); } catch { return null; }
}

/** @adr ADR-0061.D3 */
export function saveProjectPanelWidth(project: string, fraction: number | null): void {
  try {
    if (fraction === null) localStorage.removeItem(widthKey(project));
    else localStorage.setItem(widthKey(project), String(fraction));
  } catch { /* Storage is optional. */ }
}

/**
 * Index of the right-panel tab a key press selects, or null. Mod+Shift+1..8 pick a tab by position and
 * Mod+Shift+9 the last one. Mod+1..9 belong to the center (main chat) tabs.
 * @adr ADR-0061.D3
 */
export function rightPanelTabIndex(event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean, tabCount: number): number | null {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const digit = /^Digit([1-9])$/.exec(event.code);
  if (!mod || !event.shiftKey || event.altKey || !digit || tabCount === 0) return null;
  const index = digit[1] === "9" ? tabCount - 1 : Number(digit[1]) - 1;
  return index < tabCount ? index : null;
}

/** Tooltip suffix for the tab at a position, matching rightPanelTabIndex. @adr ADR-0061.D3 */
export function rightPanelTabShortcutLabel(index: number, mac: boolean): string | null {
  if (index > 7) return null;
  return mac ? `⇧⌘${index + 1}` : `Ctrl+Shift+${index + 1}`;
}
