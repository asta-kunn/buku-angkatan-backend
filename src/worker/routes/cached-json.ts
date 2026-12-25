import { emptyResponse, jsonResponse, methodNotAllowed } from "../http/responses";

/**
 * Jawaban JSON dari cache sheet, dipakai /api/members dan /api/faq.
 * Browser selalu menanyakan ulang (no-cache), tapi bila data belum berubah dijawab 304 tanpa isi.
 * Bila cache kosong dan sheet gagal dibaca: 503 dengan pesan umum, tanpa rincian galat.
 *
 * `viewer`: isi jawaban tergantung siapa yang meminta (publik atau pengelola). Maka:
 * - ETag ikut membawa nama tampilannya, supaya setelah masuk/keluar browser tidak memakai salinan
 *   tampilan yang lain lewat jawaban 304;
 * - Cache-Control private dan Vary: Cookie, supaya tidak ada cache bersama yang menyimpannya.
 */
export async function cachedJsonResponse(
  request: Request,
  load: () => Promise<{ fetchedAt: string }>,
  failMessage: string,
  viewer?: string,
): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed("GET");

  let data;
  try {
    data = await load();
  } catch (error) {
    console.error(failMessage, error);
    return jsonResponse({ error: failMessage }, 503);
  }

  const etag = viewer ? `"${data.fetchedAt}:${viewer}"` : `"${data.fetchedAt}"`;
  const headers: Record<string, string> = viewer
    ? { ETag: etag, "Cache-Control": "private, no-cache", Vary: "Cookie" }
    : { ETag: etag, "Cache-Control": "no-cache" };
  if (request.headers.get("If-None-Match") === etag) return emptyResponse(304, headers);
  return jsonResponse(data, 200, headers);
}
