export type ThemeScheme = "light" | "dark";

export interface ThemeOption {
  id: string;
  label: string;
  scheme: ThemeScheme;
}

/** Built-in and curated theme presets mapped to CSS `data-theme` values. @adr ADR-0030.D3 */
export const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: "dark", label: "Dark (Zinc)", scheme: "dark" },
  { id: "light", label: "Light (Zinc)", scheme: "light" },
  { id: "tokyo-night", label: "Tokyo Night", scheme: "dark" },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", scheme: "dark" },
  { id: "catppuccin-latte", label: "Catppuccin Latte", scheme: "light" },
  { id: "nord", label: "Nord", scheme: "dark" },
  { id: "rose-pine", label: "Rosé Pine", scheme: "dark" },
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
  const fallback = prefersDark ? "dark" : "light";
  return { theme: fallback, scheme: fallback };
}

/** Applies the resolved `data-theme` attribute and `.dark` class to the document root. @adr ADR-0030.D3 */
export function applyTheme(preference: string, prefersDark: boolean): void {
  const { theme, scheme } = resolveTheme(preference, prefersDark);
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", scheme === "dark");
}
