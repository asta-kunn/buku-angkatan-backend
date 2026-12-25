/**
 * Kontrak data antara Worker dan browser: bentuk jawaban GET /api/members.
 * Hanya berkas di src/shared yang boleh dipakai kedua sisi.
 */

export type ContactKind = "instagram" | "linkedin" | "whatsapp";

/**
 * Tautan kontak yang sudah diperiksa Worker: selalu https ke situs yang semestinya.
 * `search`: isian di sheet berupa nama, bukan link, jadi tautannya mencari orang itu (LinkedIn).
 */
export type ContactLink = { kind: ContactKind; url: string; search?: true };

/** Satu nomor punggung. Nomor yang belum diisi tetap ada, dengan fullName kosong. */
export type Member = {
  number: string;
  fullName: string;
  nickname: string;
  group: string;
  /** Sudah dirangkai siap tampil, misalnya "S1 Akuntansi, Universitas Contoh". */
  education: string[];
  company: string;
  links: ContactLink[];
};

/**
 * Siapa yang melihat. "publik": pengunjung biasa, tanpa nomor WhatsApp (dibuang di Worker, tidak sekadar disembunyikan).
 * "pengelola": sudah masuk lewat /login, kontak lengkap.
 */
export type Access = "publik" | "pengelola";

export type DirectoryResponse = {
  members: Member[];
  access: Access;
  /** Waktu (ISO 8601) sheet terakhir berhasil dibaca. */
  fetchedAt: string;
};

export const API_MEMBERS_PATH = "/api/members";

export const isFilled = (member: Member): boolean => member.fullName !== "";
