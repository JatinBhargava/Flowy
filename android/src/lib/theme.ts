import { useColorScheme } from "react-native";

/** The website's colours (production/src/index.css). */
const light = {
  paper: "#f4f6f9", card: "#ffffff", ink: "#0b0b0c", onInk: "#ffffff", muted: "#eef1f5", soft: "#6b6b6b", border: "#e3e7ed",
  gain: "#15803d", loss: "#c2410c", amber: "#d97706", blue: "#1d4ed8", red: "#dc2626", gainBg: "#e9f5ee", lossBg: "#fbeee8",
};
const dark: typeof light = {
  paper: "#0b0b0c", card: "#141416", ink: "#f4f4f5", onInk: "#0b0b0c", muted: "#1f1f23", soft: "#a1a1aa", border: "#27272a",
  gain: "#4ade80", loss: "#fb923c", amber: "#fbbf24", blue: "#4f8ef0", red: "#ef5b5b", gainBg: "#12251a", lossBg: "#2a1a11",
};
export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === "dark" ? dark : light);
