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

/** @adr ADR-0037.D4 */
export function formatShortcut(binding: string, mac: boolean): string {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const names: Record<string, string> = { Comma: ",", Slash: "/", Period: ".", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`", Space: "Space" };
  const displayKey = names[key] ?? key.replace(/^(Key|Digit)(?=.)/, "");
  if (mac) {
    const modifiers: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
    return ["Ctrl", "Alt", "Shift", "Meta"].filter((part) => parts.includes(part)).map((part) => modifiers[part]).join("") + displayKey;
  }
  return [...parts, displayKey].join("+");
}

/** @adr ADR-0027.D2 */
export function shortcut(event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean, bindings: ShortcutBindings = defaultShortcuts(mac)): ShortcutAction | null {
  const exact = shortcutCode(event);
  const actions = Object.keys(bindings) as ShortcutAction[];
  const match = actions.find((action) => bindings[action] === exact);
  if (match) return match;
  // Retain the legacy extra-modifier behavior when no exact binding exists.
  const primary = mac ? event.metaKey : event.ctrlKey;
  const code = shortcutCode(primary ? { code: event.code, metaKey: mac, ctrlKey: !mac, altKey: event.altKey, shiftKey: event.shiftKey } : event);
  return actions.find((action) => bindings[action] === code) ?? null;
}

/** @adr ADR-0016.D2 */
export function resizedFraction(region: "left" | "right", key: string, shift: boolean, width: number, fraction: number | null): number | null {
  if (key === "Home" || key === "End") return geometry[region][key === "Home" ? "min" : "max"] / width;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const direction = region === "left" ? (key === "ArrowRight" ? 1 : -1) : (key === "ArrowLeft" ? 1 : -1);
  const actual = regionWidths(width, { leftFraction: fraction, rightFraction: fraction, rightCollapsed: false })[region] / width;
  return actual + direction * (shift ? 0.05 : 0.01);
}
