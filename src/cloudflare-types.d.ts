/**
 * Tipe Cloudflare yang dipakai src/worker, hanya bagian yang dibutuhkan, supaya backend tidak perlu memasang wrangler.
 * Hapus berkas ini bila src/worker sudah dilebur ke src/server.
 */
interface KVNamespace {
  get<T>(key: string, type: "json"): Promise<T | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface ExportedHandler<E> {
  fetch(request: Request, env: E, ctx: ExecutionContext): Response | Promise<Response>;
}

/** ADMIN_PASSWORD dan SESSION_SECRET ditambahkan di src/worker/env-login.d.ts. */
interface Env {
  DIRECTORY_CACHE: KVNamespace;
  SHEET_CSV_URL: string;
  FAQ_CSV_URL: string;
  REFRESH_KEY: string;
  CACHE_TTL_SECONDS: string;
}

// Nama tipe bawaan Cloudflare dan browser yang tidak disediakan @types/node secara global.
type CryptoKey = import("node:crypto").webcrypto.CryptoKey;
type RequestInfo = string | Request;
