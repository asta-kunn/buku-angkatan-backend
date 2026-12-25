const TIMEOUT_MS = 15_000;

/**
 * Ambil CSV dari Google Sheets (alamat export atau "Publikasikan ke web").
 * Isinya dipastikan memang CSV: sheet yang ditutup aksesnya menjawab halaman login HTML, bukan galat.
 */
export async function fetchSheetCsv(url: string | undefined, urlName = "SHEET_CSV_URL"): Promise<string> {
  if (!url) throw new Error(`${urlName} belum diatur.`);
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("text/csv")) {
    // Alamat sheet sengaja tidak dimasukkan ke pesan galat.
    throw new Error(`Sheet tidak bisa dibaca (status ${response.status}, tipe ${type || "kosong"}).`);
  }
  return response.text();
}
