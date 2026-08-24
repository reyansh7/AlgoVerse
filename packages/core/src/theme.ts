import type { HighlightKind } from "./types/execution";

export type ThemeName = "dark" | "light" | "high-contrast" | "color-blind";

export type Theme = {
  name: ThemeName;
  highlights: Record<HighlightKind, string>;
  defaultBar: string;
  stage: string;
  text: string;
  muted: string;
};

const darkHighlights: Record<HighlightKind, string> = {
  comparing: "#fb923c",
  swapped: "#2ee6a6",
  selected: "#fbbf24",
  sorted: "#34d399",
  pivot: "#c084fc",
  found: "#34d399",
  current: "#60a5fa",
  searching: "#60a5fa",
  left: "#60a5fa",
  right: "#60a5fa",
  merged: "#34d399",
  minimum: "#fbbf24",
  active: "#60a5fa",
  visited: "#34d399",
  write: "#2ee6a6",
  focus: "#60a5fa",
};

export const THEMES: Record<ThemeName, Theme> = {
  dark: {
    name: "dark",
    highlights: darkHighlights,
    defaultBar: "#3a4a63",
    stage: "#0b1220",
    text: "#e8eef7",
    muted: "#94a3b8",
  },
  light: {
    name: "light",
    highlights: {
      ...darkHighlights,
      swapped: "#0d9488",
      sorted: "#059669",
      current: "#2563eb",
    },
    defaultBar: "#cbd5e1",
    stage: "#f8fafc",
    text: "#0f172a",
    muted: "#64748b",
  },
  "high-contrast": {
    name: "high-contrast",
    highlights: {
      comparing: "#ffb000",
      swapped: "#00ff88",
      selected: "#ffff00",
      sorted: "#00ff88",
      pivot: "#ff66ff",
      found: "#00ff88",
      current: "#66ccff",
      searching: "#66ccff",
      left: "#66ccff",
      right: "#66ccff",
      merged: "#00ff88",
      minimum: "#ffff00",
      active: "#66ccff",
      visited: "#00ff88",
      write: "#00ff88",
      focus: "#66ccff",
    },
    defaultBar: "#666666",
    stage: "#000000",
    text: "#ffffff",
    muted: "#dddddd",
  },
  "color-blind": {
    name: "color-blind",
    highlights: {
      comparing: "#e69f00",
      swapped: "#56b4e9",
      selected: "#f0e442",
      sorted: "#009e73",
      pivot: "#cc79a7",
      found: "#009e73",
      current: "#0072b2",
      searching: "#0072b2",
      left: "#0072b2",
      right: "#0072b2",
      merged: "#009e73",
      minimum: "#f0e442",
      active: "#0072b2",
      visited: "#009e73",
      write: "#56b4e9",
      focus: "#0072b2",
    },
    defaultBar: "#999999",
    stage: "#0b1220",
    text: "#e8eef7",
    muted: "#94a3b8",
  },
};

export const DEFAULT_THEME: ThemeName = "dark";

export function getTheme(name: ThemeName = DEFAULT_THEME): Theme {
  return THEMES[name] ?? THEMES.dark;
}
