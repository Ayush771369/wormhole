import { startReceiveSession } from "../../network/server.js";

export interface ReceiveOptions { port?: number; out?: string; }

export async function runReceive(opts: ReceiveOptions): Promise<void> {
  await startReceiveSession({ port: opts.port, outDir: opts.out });
}
