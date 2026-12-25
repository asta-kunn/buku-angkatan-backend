/**
 * Kontrak data antara Worker dan browser: bentuk jawaban GET /api/faq.
 * Jawaban sudah dipecah Worker menjadi paragraf dan poin, dan setiap tautan sudah diperiksa di sana,
 * jadi browser cukup menampilkan teks. Tidak ada HTML dari sheet yang pernah dijalankan.
 */

/**
 * Seberapa bisa dipegang sebuah jawaban.
 * - official: dari pihak penyelenggara (pengumuman, email resmi);
 * - experience: pernah terjadi di angkatan sebelumnya, bukan jaminan;
 * - unconfirmed: masih ditanyakan atau belum dikonfirmasi. Juga dipakai bila kolom Status kosong atau tidak dikenal.
 */
export type FaqStatus = "official" | "experience" | "unconfirmed";

/** Potongan teks. Bila ada `href`, potongan itu tautan: selalu https:// atau mailto:, dan teksnya = alamat aslinya. */
export type FaqInline = { text: string; href?: string };

export type FaqBlock = { kind: "paragraph"; content: FaqInline[] } | { kind: "list"; items: FaqInline[][] };

export type FaqEntry = {
  /** Dibuat dari pertanyaan, dipakai sebagai link langsung: /faq#<id>. Hanya huruf kecil, angka, dan "-". */
  id: string;
  topic: string;
  question: string;
  answer: FaqBlock[];
  status: FaqStatus;
  source: string;
  /** Tanggal "YYYY-MM-DD" bila bisa dibaca, selain itu teks apa adanya dari sheet, atau "". */
  updated: string;
};

export type FaqResponse = {
  entries: FaqEntry[];
  /** Waktu (ISO 8601) isi FAQ terakhir berubah. */
  fetchedAt: string;
};

export const API_FAQ_PATH = "/api/faq";
export const FAQ_PAGE_PATH = "/faq";

export const FAQ_STATUS_LABELS: Record<FaqStatus, string> = {
  official: "Resmi",
  experience: "Pengalaman angkatan",
  unconfirmed: "Belum pasti",
};

/** Teks polos dari jawaban, misalnya untuk pencarian. */
export const answerToText = (blocks: FaqBlock[]): string =>
  blocks
    .flatMap((b) => (b.kind === "paragraph" ? [b.content] : b.items))
    .map((parts) => parts.map((p) => p.text).join(""))
    .join("\n");
