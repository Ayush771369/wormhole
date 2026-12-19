import qrcode from "qrcode-terminal";
import { theme } from "./colors.js";

export async function renderQrToTerminal(text: string): Promise<string> {
  return new Promise((resolve) => {
    qrcode.generate(text, { small: true }, (qr: string) => {
      const tinted = qr.split("\n").map((line) => theme.primary(line)).join("\n");
      resolve(tinted);
    });
  });
}
