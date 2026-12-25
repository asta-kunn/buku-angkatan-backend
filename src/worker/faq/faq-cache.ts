import type { FaqEntry } from "../../shared/faq";
import { createSheetCache } from "../cache/sheet-cache";
import { csvToFaq } from "./to-faq";

/**
 * Cache tab FAQ. Bentuk yang disimpan sama dengan FaqResponse.
 * Berbeda dengan data angkatan, FAQ kosong itu sah (misalnya semua baris ditandai Tampil = Tidak).
 * Tab yang salah tetap ditolak, karena kolom wajib "Pertanyaan" dan "Jawaban" tidak akan ada.
 */
export const faqCache = createSheetCache<{ entries: FaqEntry[] }>({
  key: "faq:v1",
  urlName: "FAQ_CSV_URL",
  parse: (csv) => ({ entries: csvToFaq(csv) }),
});
