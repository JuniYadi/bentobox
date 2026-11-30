import { geometry, regionWidths } from "./geometry";

/** @adr ADR-0034.D1 */
export function isMacPlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}
/** @adr ADR-0027.D2 */
export type ShortcutAction = "left" | "right" | "search" | "new-session" | "settings" | "shortcuts";

/** @adr ADR-0027.D2 */
export type ShortcutBindings = Record<ShortcutAction, string>;

/** @adr ADR-0027.D2 */
export function shortcutCode(event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): string {
  return [event.metaKey ? "Meta" : "", event.ctrlKey ? "Ctrl" : "", event.altKey ? "Alt" : "", event.shiftKey ? "Shift" : "", event.code].filter(Boolean).join("+");
}

/** @adr ADR-0027.D2 */
export function defaultShortcuts(mac: boolean): ShortcutBindings {
  const mod = mac ? "Meta" : "Ctrl";
  return { left: `${mod}+KeyB`, right: `${mod}+Alt+KeyB`, search: `${mod}+KeyK`, "new-session": `${mod}+KeyN`, settings: `${mod}+Comma`, shortcuts: `${mod}+Slash` };
}

/** @adr ADR-0027.D2 */
export function shortcut(event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean, bindings: ShortcutBindings = defaultShortcuts(mac)): ShortcutAction | null {
  // The platform's primary modifier decides; the other one is ignored, as before bindings were configurable.
  const primary = mac ? event.metaKey : event.ctrlKey;
  const code = shortcutCode(primary ? { ...event, metaKey: mac, ctrlKey: !mac } : event);
  return (Object.keys(bindings) as ShortcutAction[]).find((action) => bindings[action] === code) ?? null;
}

/** @adr ADR-0016.D2 */
export function resizedFraction(region: "left" | "right", key: string, shift: boolean, width: number, fraction: number | null): number | null {
  if (key === "Home" || key === "End") return geometry[region][key === "Home" ? "min" : "max"] / width;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const direction = region === "left" ? (key === "ArrowRight" ? 1 : -1) : (key === "ArrowLeft" ? 1 : -1);
  const actual = regionWidths(width, { leftFraction: fraction, rightFraction: fraction, rightCollapsed: false })[region] / width;
  return actual + direction * (shift ? 0.05 : 0.01);
}
