import type { Member } from "../../shared/directory";
import { directoryCache } from "../../worker/directory/directory-cache";
import worker from "../../worker/index";
import type { FileKv } from "../cache/file-kv";
import type { ServerConfig } from "../config";

type WorkerRequest = Parameters<typeof worker.fetch>[0];

/** Pengaturan server dalam bentuk Env yang dikenal src/worker. */
const toWorkerEnv = (config: ServerConfig, kv: FileKv): Env => ({
  // FileKv hanya punya bagian KV yang dipakai src/worker.
  DIRECTORY_CACHE: kv as unknown as KVNamespace,
  SHEET_CSV_URL: config.sheetCsvUrl,
  FAQ_CSV_URL: config.faqCsvUrl,
  REFRESH_KEY: config.refreshKey,
  ADMIN_PASSWORD: config.adminPassword,
  SESSION_SECRET: config.sessionSecret,
  CACHE_TTL_SECONDS: config.cacheTtlSeconds as Env["CACHE_TTL_SECONDS"],
});

export type WorkerBridge = {
  /** Jalankan src/worker untuk satu permintaan. */
  handle(request: Request, clientIp: string): Promise<Response>;
  /** Data angkatan lengkap dengan nomor WhatsApp. Hanya untuk dipakai server, jangan dikirim ke browser. */
  members(): Promise<Member[]>;
  /** Tunggu pekerjaan di belakang layar (membaca ulang sheet) selesai. Dipakai saat server berhenti. */
  settle(): Promise<void>;
};

/**
 * Menjalankan API di src/worker dari server Node, tanpa mengubah isinya. Yang disesuaikan:
 * - URL disusun ulang memakai SITE_ORIGIN, karena di belakang proxy server menerima http. Header Host dan
 *   X-Forwarded-Proto tidak dipakai, sebab bisa ditulis siapa pun;
 * - CF-Connecting-IP selalu ditimpa dengan IP yang ditentukan server, supaya batas salah sandi tidak bisa diakali;
 * - ctx.waitUntil diganti pencatat pekerjaan yang menangkap galatnya.
 */
export function createWorkerBridge(config: ServerConfig, kv: FileKv): WorkerBridge {
  const env = toWorkerEnv(config, kv);
  const pending = new Set<Promise<void>>();
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      const tracked = promise
        .then(
          () => undefined,
          (error: unknown) => console.error("Pekerjaan di belakang layar gagal:", error),
        )
        .finally(() => pending.delete(tracked));
      pending.add(tracked);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  return {
    async handle(request, clientIp) {
      const { pathname, search } = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set("CF-Connecting-IP", clientIp);
      const hasBody = request.method !== "GET" && request.method !== "HEAD";
      const forwarded = new Request(config.siteOrigin + pathname + search, {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
      });
      return worker.fetch(forwarded as unknown as WorkerRequest, env, ctx);
    },
    async members() {
      return (await directoryCache.get(env, ctx)).members;
    },
    async settle() {
      await Promise.all(pending);
    },
  };
}
