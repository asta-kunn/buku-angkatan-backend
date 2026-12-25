import { isFilled } from "../../shared/directory";
import { directoryCache } from "../directory/directory-cache";
import { faqCache } from "../faq/faq-cache";
import { methodNotAllowed, textResponse } from "../http/responses";
import { keysMatch } from "../security/keys-match";
import { SheetFormatError } from "../sheet/columns";

const reasonOf = (error: unknown) => (error instanceof SheetFormatError ? error.message : "Sheet tidak bisa dibaca.");

/**
 * GET /segarkan?kunci=...: link rahasia pemilik untuk membaca ulang kedua tab sekarang juga.
 * Kunci salah dijawab 404 supaya alamat ini tidak terlihat ada.
 * Kedua tab dibaca bersamaan dan hasilnya dilaporkan per tab. Tab yang gagal tetap memakai data lama;
 * bila ada yang gagal, jawabannya 502.
 */
export async function handleRefresh(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed("GET");

  const key = new URL(request.url).searchParams.get("kunci");
  if (!(await keysMatch(key, env.REFRESH_KEY))) return textResponse("Tidak ada", 404);

  const [directory, faq] = await Promise.allSettled([directoryCache.refresh(env), faqCache.refresh(env)]);
  for (const result of [directory, faq]) {
    if (result.status === "rejected") console.error("Segarkan gagal:", result.reason);
  }

  const lines = [
    directory.status === "fulfilled"
      ? `Teman Angkatan: berhasil, ${directory.value.members.filter(isFilled).length} dari ${directory.value.members.length} nomor terisi.`
      : `Teman Angkatan: gagal. ${reasonOf(directory.reason)} Data lama tetap dipakai.`,
    faq.status === "fulfilled"
      ? `FAQ: berhasil, ${faq.value.entries.length} pertanyaan tampil.`
      : `FAQ: gagal. ${reasonOf(faq.reason)} Data lama tetap dipakai.`,
  ];
  const ok = directory.status === "fulfilled" && faq.status === "fulfilled";
  lines.push(
    ok
      ? "Data baru sudah dipakai. Halaman yang sedang terbuka ikut berubah dalam 1 menit, atau tekan Muat ulang."
      : "Perbaiki sheet yang gagal, lalu buka link ini lagi.",
  );
  return textResponse(lines.join("\n"), ok ? 200 : 502);
}
