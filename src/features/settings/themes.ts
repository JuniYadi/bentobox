export type ThemeScheme = "light" | "dark";

export interface ThemeOption {
  id: string;
  label: string;
  scheme: ThemeScheme;
}

/** 5 light + 5 dark theme presets mapped to CSS `data-theme` values. @adr ADR-0030.D3 */
export const THEME_OPTIONS: readonly ThemeOption[] = [
  // Light (5)
  { id: "light", label: "Light (Zinc)", scheme: "light" },
  { id: "catppuccin-latte", label: "Catppuccin Latte", scheme: "light" },
  { id: "rose-pine-dawn", label: "Rosé Pine Dawn", scheme: "light" },
  { id: "tokyo-day", label: "Tokyo Day", scheme: "light" },
  { id: "gruvbox-light", label: "Gruvbox Light", scheme: "light" },
  // Dark (5)
  { id: "dark", label: "Dark (Zinc)", scheme: "dark" },
  { id: "tokyo-night", label: "Tokyo Night", scheme: "dark" },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", scheme: "dark" },
  { id: "nord", label: "Nord", scheme: "dark" },
  { id: "gruvbox", label: "Gruvbox", scheme: "dark" },
];

const THEME_BY_ID = new Map(THEME_OPTIONS.map((option) => [option.id, option]));

/** Returns `"light"` or `"dark"` for a resolved theme id. @adr ADR-0030.D3 */
export function themeScheme(themeId: string | undefined): ThemeScheme {
  return THEME_BY_ID.get(themeId ?? "")?.scheme ?? "dark";
}

/** Resolves a saved theme preference (`"system"` or preset id) to a concrete theme id and scheme. @adr ADR-0030.D3 */
export function resolveTheme(preference: string, prefersDark: boolean): { theme: string; scheme: ThemeScheme } {
  if (preference === "system") {
    const theme = prefersDark ? "dark" : "light";
    return { theme, scheme: theme };
  }
  const match = THEME_BY_ID.get(preference);
  if (match) return { theme: match.id, scheme: match.scheme };
  if (preference === "rose-pine") return { theme: "rose-pine", scheme: "dark" };
  const fallback = prefersDark ? "dark" : "light";
  return { theme: fallback, scheme: fallback };
}

/** Applies the resolved `data-theme` attribute and `.dark` class to the document root. @adr ADR-0030.D3 */
export function applyTheme(preference: string, prefersDark: boolean): void {
  const { theme, scheme } = resolveTheme(preference, prefersDark);
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", scheme === "dark");
}
