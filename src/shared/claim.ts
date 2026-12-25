/**
 * Klaim = "nomor punggung ini saya", dibuktikan dengan mengirim kode dari nomor WhatsApp yang ada di sheet.
 * Dilayani src/server di repo buku-angkatan-backend.
 */
export const VERIFY_PAGE_PATH = "/verifikasi";
/** GET: klaim terakhir. POST: buat kode, atau ambil kode yang masih berlaku. */
export const API_CLAIMS_PATH = "/api/claims";

/**
 * tidak-cocok: nomor pengirim tidak ada di sheet. ganda: nomor itu tertulis di lebih dari satu orang.
 * dipakai: nomor punggungnya sudah terhubung ke akun lain. tersembunyi: WhatsApp tidak memberi tahu nomor pengirim.
 */
export type ClaimRejection = "tidak-cocok" | "ganda" | "dipakai" | "tersembunyi";

export type Claim =
  | { status: "pending"; message: string; whatsappUrl: string; expiresAt: string }
  | { status: "expired" }
  | { status: "approved"; memberNumber: string }
  /** reportCode disebutkan pengguna ke pengelola, untuk mencari kejadiannya di riwayat. */
  | { status: "rejected"; reason: ClaimRejection; reportCode: string };

/** null = belum pernah meminta kode. */
export type ClaimResponse = { claim: Claim | null };
