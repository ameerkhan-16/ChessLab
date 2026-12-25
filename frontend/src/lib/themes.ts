import { AppThemeId, MoveClassification } from "../types/chess";

export interface AppThemeOption {
  id: AppThemeId;
  name: string;
  mode: "dark" | "light";
  accentHex: string;
  surfaceHex: string;
  bgHex: string;
  description: string;
}

export const APP_THEMES: AppThemeOption[] = [
  {
    id: "daylight",
    name: "Editorial Warm Light (Default)",
    mode: "light",
    accentHex: "#2B5B84",
    surfaceHex: "#FFFFFF",
    bgHex: "#F6F5F1",
    description: "Warm paper canvas, crisp white cards, muted slate-blue accent",
  },
  {
    id: "warm-parchment",
    name: "Warm Parchment",
    mode: "light",
    accentHex: "#355C7D",
    surfaceHex: "#FCFBF7",
    bgHex: "#EFEBE0",
    description: "Soft sepia-tinted paper light theme for extended study",
  },
  {
    id: "midnight",
    name: "Graphite Slate (Dark)",
    mode: "dark",
    accentHex: "#5B9BD5",
    surfaceHex: "#171B22",
    bgHex: "#101318",
    description: "Calm charcoal graphite canvas with cool slate-blue accents",
  },
  {
    id: "ocean-steel",
    name: "Nordic Ocean",
    mode: "dark",
    accentHex: "#38BDF8",
    surfaceHex: "#121A24",
    bgHex: "#0B0F14",
    description: "Cool maritime slate with sky accents",
  },
  {
    id: "royal-indigo",
    name: "Royal Indigo",
    mode: "dark",
    accentHex: "#6366F1",
    surfaceHex: "#13151D",
    bgHex: "#0C0D12",
    description: "Deep twilight indigo with crisp violet highlights",
  },
  {
    id: "emerald-club",
    name: "Tournament Club",
    mode: "dark",
    accentHex: "#4E8D6F",
    surfaceHex: "#141A17",
    bgHex: "#0E1210",
    description: "Classic wood-and-baize club dark theme",
  },
];

export function getAppTheme(id?: string): AppThemeOption {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

export function getChartPalette(mode: "dark" | "light") {
  if (mode === "light") {
    return {
      grid: "#e4e4e7",
      tick: "#52525b",
      tooltipBg: "#ffffff",
      tooltipBorder: "#d4d4d8",
      tooltipText: "#18181b",
    };
  }
  return {
    grid: "#222730",
    tick: "#9ca3af",
    tooltipBg: "#13161b",
    tooltipBorder: "#2a303c",
    tooltipText: "#eceae4",
  };
}

export interface BoardTheme {
  id: string;
  name: string;
  light: string;
  dark: string;
  highlight: string;
}

export const BOARD_THEMES: BoardTheme[] = [
  { id: "walnut", name: "Warm Wood (Default)", light: "#F0D9B5", dark: "#B58863", highlight: "rgba(43, 91, 132, 0.34)" },
  { id: "slate", name: "Blue-Slate Linen", light: "#EBEAE4", dark: "#7289A1", highlight: "rgba(43, 91, 132, 0.36)" },
  { id: "emerald", name: "Tournament Green", light: "#EEEED2", dark: "#769656", highlight: "rgba(250, 204, 21, 0.42)" },
  { id: "ocean", name: "Deep Ocean", light: "#E2E8F0", dark: "#4B7399", highlight: "rgba(56, 189, 248, 0.38)" },
  { id: "midnight", name: "Graphite Dusk", light: "#D4D7DD", dark: "#586374", highlight: "rgba(74, 123, 168, 0.38)" },
  { id: "rosewood", name: "Grandmaster Rosewood", light: "#F3E5D8", dark: "#9E5A47", highlight: "rgba(251, 191, 36, 0.38)" },
];

export interface PieceThemeOption {
  id: string;
  name: string;
  filter: string;
}

export const PIECE_THEMES: PieceThemeOption[] = [
  { id: "standard", name: "Standard Tournament", filter: "none" },
  { id: "high-contrast", name: "High Contrast", filter: "contrast(1.15) saturate(1.1)" },
  { id: "warm-ivory", name: "Warm Ivory", filter: "sepia(0.18) saturate(1.05)" },
  { id: "cool-steel", name: "Cool Steel", filter: "hue-rotate(-8deg) contrast(1.06)" },
];

export const CLASSIFICATION_META: Record<
  MoveClassification,
  { label: string; symbol: string; shortIcon: string; color: string; bg: string; solidBg: string; border: string }
> = {
  brilliant: {
    label: "Brilliant",
    symbol: "!!",
    shortIcon: "!!",
    color: "#1BADA6",
    bg: "rgba(27, 173, 166, 0.14)",
    solidBg: "#1BADA6",
    border: "rgba(27, 173, 166, 0.42)",
  },
  great: {
    label: "Great",
    symbol: "!",
    shortIcon: "!",
    color: "#5C8BB0",
    bg: "rgba(92, 139, 176, 0.15)",
    solidBg: "#5C8BB0",
    border: "rgba(92, 139, 176, 0.42)",
  },
  best: {
    label: "Best",
    symbol: "★",
    shortIcon: "★",
    color: "#6E9E3E",
    bg: "rgba(129, 182, 76, 0.16)",
    solidBg: "#81B64C",
    border: "rgba(129, 182, 76, 0.45)",
  },
  excellent: {
    label: "Excellent",
    symbol: "✓",
    shortIcon: "✓",
    color: "#6E9E3E",
    bg: "rgba(129, 182, 76, 0.13)",
    solidBg: "#81B64C",
    border: "rgba(129, 182, 76, 0.38)",
  },
  good: {
    label: "Good",
    symbol: "·",
    shortIcon: "·",
    color: "#6D8862",
    bg: "rgba(149, 175, 138, 0.15)",
    solidBg: "#95AF8A",
    border: "rgba(149, 175, 138, 0.42)",
  },
  tricky: {
    label: "Tricky",
    symbol: "⚡",
    shortIcon: "⚡",
    color: "#9333EA",
    bg: "rgba(147, 51, 234, 0.15)",
    solidBg: "#9333EA",
    border: "rgba(147, 51, 234, 0.45)",
  },
  book: {
    label: "Book",
    symbol: "Bk",
    shortIcon: "Bk",
    color: "#8F6F4E",
    bg: "rgba(168, 136, 101, 0.15)",
    solidBg: "#A88865",
    border: "rgba(168, 136, 101, 0.42)",
  },
  inaccuracy: {
    label: "Inaccuracy",
    symbol: "?!",
    shortIcon: "?!",
    color: "#C4950D",
    bg: "rgba(247, 198, 49, 0.18)",
    solidBg: "#F7C631",
    border: "rgba(247, 198, 49, 0.48)",
  },
  mistake: {
    label: "Mistake",
    symbol: "?",
    shortIcon: "?",
    color: "#D17816",
    bg: "rgba(229, 143, 42, 0.16)",
    solidBg: "#E58F2A",
    border: "rgba(229, 143, 42, 0.45)",
  },
  blunder: {
    label: "Blunder",
    symbol: "??",
    shortIcon: "??",
    color: "#CA3431",
    bg: "rgba(202, 52, 49, 0.15)",
    solidBg: "#CA3431",
    border: "rgba(202, 52, 49, 0.45)",
  },
  missed_win: {
    label: "Miss",
    symbol: "×",
    shortIcon: "×",
    color: "#B33430",
    bg: "rgba(179, 52, 48, 0.15)",
    solidBg: "#B33430",
    border: "rgba(179, 52, 48, 0.45)",
  },
  missed_opportunity: {
    label: "Miss",
    symbol: "×",
    shortIcon: "×",
    color: "#C46D28",
    bg: "rgba(196, 109, 40, 0.15)",
    solidBg: "#C46D28",
    border: "rgba(196, 109, 40, 0.42)",
  },
};

export function formatEvalScore(
  evalCp: number | null | undefined,
  mate: number | null | undefined,
  decimals = 1
): string {
  if (mate !== null && mate !== undefined) {
    return `${mate > 0 ? "+" : "-"}M${Math.abs(mate)}`;
  }
  if (evalCp === null || evalCp === undefined) {
    return decimals === 2 ? "+0.00" : "0.0";
  }
  const pawns = evalCp / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(decimals)}`;
}
