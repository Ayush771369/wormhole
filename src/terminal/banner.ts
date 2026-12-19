import figlet from "figlet";
import { theme } from "./colors.js";

const SUBTITLE = "P2P FILE TRANSFER PROTOCOL v1.0";
const VERSION = "v1.0.0";

export function renderBanner(): string {
  const raw = figlet.textSync("WORMHOLE", {
    font: "ANSI Shadow",
    horizontalLayout: "default",
    verticalLayout: "default",
    width: 120,
    whitespaceBreak: true,
  });

  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line, idx, arr) => {
      const isTrailingEmpty = line.trim() === "" && arr.slice(idx + 1).every((l) => l.trim() === "");
      return !isTrailingEmpty;
    });

  const colored = lines.map((l) => theme.primary(l)).join("\n");
  return `\n${colored}\n\n${theme.cyan(`       ${SUBTITLE}`)}\n`;
}

export function getVersion(): string {
  return VERSION;
}
