import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import { deleteExpiredSessions } from "./account/sessions";
import { createApp } from "./app";
import { FileKv } from "./cache/file-kv";
import type { ServerConfig } from "./config";
import { openDatabase } from "./db/database";
import { createWorkerBridge } from "./http/worker-bridge";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
/** Docker mematikan paksa setelah 10 detik, jadi berhenti sendiri sedikit lebih awal. */
const STOP_TIMEOUT_MS = 8_000;

export type RunningServer = {
  port: number;
  /** Berhenti menerima permintaan baru, lalu selesaikan yang sedang berjalan. Aman dipanggil berkali-kali. */
  stop(): Promise<void>;
};

export async function startServer(config: ServerConfig, stopTimeoutMs = STOP_TIMEOUT_MS): Promise<RunningServer> {
  const kv = await FileKv.open(config.cacheDir);
  const bridge = createWorkerBridge(config, kv);
  const db = openDatabase(config.databaseUrl);
  const server = createAdaptorServer({ fetch: createApp(config, bridge, db).fetch }) as Server;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const cleanup = setInterval(() => {
    kv.removeExpired().catch((error: unknown) => console.error("Pembersihan cache gagal:", error));
    deleteExpiredSessions(db).catch((error: Error) => console.error("Pembersihan sesi gagal:", error.message));
  }, CLEANUP_INTERVAL_MS);
  cleanup.unref();

  const close = async () => {
    clearInterval(cleanup);
    const finished = new Promise<void>((resolve) => server.close(() => resolve()))
      .then(() => bridge.settle())
      .then(() => db.close());
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        console.error("Masih ada permintaan yang belum selesai, koneksi diputus.");
        server.closeAllConnections();
        resolve();
      }, stopTimeoutMs);
    });
    await Promise.race([finished, timeout]);
    clearTimeout(timer);
  };
  let stopping: Promise<void> | undefined;

  return { port: (server.address() as AddressInfo).port, stop: () => (stopping ??= close()) };
}
