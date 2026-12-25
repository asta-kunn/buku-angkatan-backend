import { vi } from "vitest";

export const SHEET_URL = "https://docs.google.com/spreadsheets/d/RAHASIA/export?format=csv&gid=0";
export const FAQ_URL = "https://docs.google.com/spreadsheets/d/RAHASIA/export?format=csv&gid=123";
export const REFRESH_KEY = "kunci-uji-worker-panjangnya-cukup";
export const ADMIN_PASSWORD = "sandi-uji-pengelola-2026";
export const SESSION_SECRET = "rahasia-sesi-uji-yang-panjangnya-lebih-dari-32";

export const SHEET_CSV = [
  "No,Full Name,Nickname,Group No,Whatsapp No",
  "1,,,,",
  "2,Contoh Dua,Dua,5,081234567890",
  "3,Contoh Tiga,,5,",
].join("\n");

export const FAQ_CSV = [
  "Topik,Pertanyaan,Jawaban,Status,Tampil",
  'Berkas,Apakah berkas boleh menyusul?,"Boleh, asal ada tanggal pasti.\n- bukti resign",Pengalaman angkatan,Ya',
  "Berkas,Draf yang belum dicek,Jangan tampil,Belum pasti,Tidak",
].join("\n");

/** KV tiruan di memori, cukup untuk get(..., "json"), put, dan delete. */
export function createFakeKv() {
  const store = new Map<string, string>();
  const kv = {
    store,
    get: vi.fn(async (key: string, type?: string) => {
      const value = store.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    }),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
  return kv;
}

/** Berapa kali sebuah kunci KV ditulis. */
export const putsTo = (kv: ReturnType<typeof createFakeKv>, key: string) =>
  kv.put.mock.calls.filter(([k]) => k === key).length;

export function createEnv(overrides: Partial<Env> = {}) {
  const kv = createFakeKv();
  const env = {
    DIRECTORY_CACHE: kv as unknown as KVNamespace,
    SHEET_CSV_URL: SHEET_URL,
    FAQ_CSV_URL: FAQ_URL,
    REFRESH_KEY,
    ADMIN_PASSWORD,
    SESSION_SECRET,
    CACHE_TTL_SECONDS: "60",
    ...overrides,
  } as Env;
  return { env, kv };
}

/** ExecutionContext tiruan yang mengumpulkan pekerjaan waitUntil supaya bisa ditunggu di tes. */
export function createCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return { ctx, settle: () => Promise.all(pending) };
}

type SheetMode = "ok" | "failing" | "private" | "empty";
type Value<T> = T | (() => T);
/** Perilaku satu tab tiruan. Tanpa isian: "ok" dengan isi contoh (SHEET_CSV atau FAQ_CSV). */
export type SheetStub = { mode?: Value<SheetMode>; csv?: Value<string> };

const resolve = <T>(value: Value<T> | undefined): T | undefined =>
  typeof value === "function" ? (value as () => T)() : value;

/**
 * Ganti fetch global dengan Google Sheets tiruan: tab data angkatan di SHEET_URL, tab FAQ di FAQ_URL.
 * Mengembalikan mock untuk menghitung permintaan (lihat requestsTo).
 */
export function stubSheets(sheets: { members?: SheetStub; faq?: SheetStub } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url !== SHEET_URL && url !== FAQ_URL) throw new Error(`Alamat tak terduga: ${url}`);
    const isFaq = url === FAQ_URL;
    const stub = isFaq ? sheets.faq : sheets.members;
    const mode = resolve(stub?.mode) ?? "ok";
    if (mode === "failing") return new Response("rusak", { status: 500 });
    if (mode === "private") return new Response("<html>Masuk</html>", { headers: { "Content-Type": "text/html" } });
    const csv = resolve(stub?.csv) ?? (isFaq ? FAQ_CSV : SHEET_CSV);
    const body = mode === "empty" ? csv.split("\n")[0] + "\n" : csv;
    return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Hanya tab data angkatan yang diatur; tab FAQ selalu normal. */
export const stubSheet = (mode: Value<SheetMode>, csv?: Value<string>) => stubSheets({ members: { mode, csv } });

/** Berapa kali sebuah tab diminta. */
export const requestsTo = (fetchMock: ReturnType<typeof stubSheets>, url: string) =>
  fetchMock.mock.calls.filter(([input]) => String(input) === url).length;
