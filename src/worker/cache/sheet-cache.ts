import { fetchSheetCsv } from "../sheet/fetch-sheet";

/**
 * Cache satu tab Google Sheets di KV, dipakai data angkatan dan FAQ.
 *
 * Aturan:
 * - KV berisi data terakhir yang berhasil dibaca. `fetchedAt` = waktu isinya terakhir BERUBAH,
 *   sama untuk semua salinan Worker.
 * - KV hanya ditulis bila isi sheet berubah. Kuota tulis KV gratis hanya 1.000 per hari,
 *   sedangkan sheet dicek tiap menit.
 * - Waktu pengecekan terakhir diingat di memori salinan Worker ini, hanya untuk membatasi pengecekan
 *   paling sering sekali per CACHE_TTL_SECONDS, termasuk bila sheet sedang gagal.
 * - Sheet gagal dibaca atau isinya tidak sah (parse melempar galat): KV tidak disentuh.
 */

const DEFAULT_TTL_SECONDS = 60;

type Snapshot<T> = T & { fetchedAt: string };

type SheetCacheOptions<T> = {
  /** Kunci KV. Naikkan versinya bila bentuk data berubah, supaya data lama tidak terbaca. */
  key: string;
  /** Nama secret alamat CSV, untuk pesan galat (alamatnya sendiri tidak pernah ditulis). */
  urlName: "SHEET_CSV_URL" | "FAQ_CSV_URL";
  /** CSV menjadi data. Melempar SheetFormatError bila isinya tidak boleh dipakai. */
  parse: (csv: string) => T;
};

const resets = new Set<() => void>();

/** Khusus tes: lupakan ingatan semua cache di antara kasus uji. */
export function resetSheetCachesForTests() {
  for (const reset of resets) reset();
}

// Dibandingkan tanpa fetchedAt. JSON.stringify membuang kunci bernilai undefined.
const sameContent = (a: object, b: object) =>
  JSON.stringify({ ...a, fetchedAt: undefined }) === JSON.stringify({ ...b, fetchedAt: undefined });

const ttlMs = (env: Env) => (Number(env.CACHE_TTL_SECONDS) || DEFAULT_TTL_SECONDS) * 1000;

export function createSheetCache<T extends object>({ key, urlName, parse }: SheetCacheOptions<T>) {
  let lastCheckAt = 0;
  // Satu pengambilan di belakang layar per salinan Worker, supaya pengunjung serentak tidak membanjiri sheet.
  let backgroundRefresh: Promise<void> | null = null;
  resets.add(() => {
    lastCheckAt = 0;
    backgroundRefresh = null;
  });

  const read = (env: Env) => env.DIRECTORY_CACHE.get<Snapshot<T>>(key, "json");

  /** Baca sheet sekarang. Bila gagal, galat dilempar dan data lama di KV tetap dipakai. */
  async function refresh(env: Env): Promise<Snapshot<T>> {
    lastCheckAt = Date.now();
    const data = parse(await fetchSheetCsv(env[urlName], urlName));

    const cached = await read(env);
    if (cached && sameContent(cached, data)) return cached;

    const snapshot: Snapshot<T> = { ...data, fetchedAt: new Date().toISOString() };
    await env.DIRECTORY_CACHE.put(key, JSON.stringify(snapshot));
    return snapshot;
  }

  /**
   * Data untuk pengunjung, dengan pola stale-while-revalidate:
   * - sheet baru dicek kurang dari CACHE_TTL_SECONDS lalu: data di KV langsung dipakai;
   * - sudah lebih lama: data di KV tetap dipakai, sheet dicek ulang di belakang layar untuk pengunjung berikutnya;
   * - cache kosong (pertama kali): sheet dibaca sekarang. Bila gagal, galat dilempar.
   */
  async function get(env: Env, ctx: Pick<ExecutionContext, "waitUntil">): Promise<Snapshot<T>> {
    const cached = await read(env);
    if (!cached) return refresh(env);

    const lastKnown = Math.max(lastCheckAt, Date.parse(cached.fetchedAt) || 0);
    if (!(Date.now() - lastKnown < ttlMs(env)) && !backgroundRefresh) {
      backgroundRefresh = refresh(env).then(
        () => undefined,
        (error: unknown) => console.error(`Pengambilan ulang ${key} gagal, data lama tetap dipakai:`, error),
      );
      ctx.waitUntil(backgroundRefresh.finally(() => (backgroundRefresh = null)));
    }
    return cached;
  }

  return { get, refresh };
}
