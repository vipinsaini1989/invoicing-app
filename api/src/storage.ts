import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { config } from "./config.ts";

/** File storage. Local disk for now; an S3 version only needs these two functions. */
export const storage = {
  async put(key: string, data: Buffer): Promise<void> {
    if (config.simulatedNetworkMs) await sleep(config.simulatedNetworkMs);
    const path = join(config.storageDir, key);
    await mkdir(dirname(path), { recursive: true });
    // Write then rename, so a crash never leaves a half-written file at the final path.
    const temp = `${path}.${randomUUID()}.tmp`;
    await writeFile(temp, data);
    await rename(temp, path);
  },
  get: (key: string): Promise<Buffer> => readFile(join(config.storageDir, key)),
};

export const pdfKey = (businessId: string, invoiceId: string) => `invoices/${businessId}/${invoiceId}.pdf`;
