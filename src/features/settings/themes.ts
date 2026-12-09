export type ThemeScheme = "light" | "dark";

export interface ThemeOption {
  id: string;
  label: string;
  scheme: ThemeScheme;
  swatches: readonly [string, string, string, string];
}

/** 5 light + 5 dark theme presets mapped to CSS `data-theme` values. @adr ADR-0030.D3 */
export const THEME_OPTIONS: readonly ThemeOption[] = [
  // Light (5)
  { id: "light", label: "Light (Zinc)", scheme: "light", swatches: ["#f4f4f5", "#ffffff", "#e4e4e7", "#18181b"] },
  { id: "catppuccin-latte", label: "Catppuccin Latte", scheme: "light", swatches: ["#e6e9ef", "#eff1f5", "#8839ef", "#40a02b"] },
  { id: "rose-pine-dawn", label: "Rosé Pine Dawn", scheme: "light", swatches: ["#fffaf3", "#faf4ed", "#d7827e", "#907aa9"] },
  { id: "tokyo-day", label: "Tokyo Day", scheme: "light", swatches: ["#d5d6db", "#e1e2e7", "#2e7de9", "#9854f1"] },
  { id: "gruvbox-light", label: "Gruvbox Light", scheme: "light", swatches: ["#f2e5bc", "#fbf1c7", "#b57614", "#79740e"] },
  // Dark (5)
  { id: "dark", label: "Dark (Zinc)", scheme: "dark", swatches: ["#111113", "#09090b", "#27272a", "#fafafa"] },
  { id: "tokyo-night", label: "Tokyo Night", scheme: "dark", swatches: ["#16161e", "#1a1b26", "#7aa2f7", "#bb9af7"] },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha", scheme: "dark", swatches: ["#181825", "#1e1e2e", "#cba6f7", "#a6e3a1"] },
  { id: "nord", label: "Nord", scheme: "dark", swatches: ["#272c36", "#2e3440", "#88c0d0", "#a3be8c"] },
  { id: "gruvbox", label: "Gruvbox", scheme: "dark", swatches: ["#1d2021", "#282828", "#fabd2f", "#b8bb26"] },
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
