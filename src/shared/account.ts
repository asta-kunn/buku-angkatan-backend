/** Akun pengguna (login Google), dipakai kedua sisi. Dilayani src/server di repo buku-angkatan-backend. */
export const API_ACCOUNT_PATH = "/api/me";
/** Dibuka lewat tautan biasa, bukan fetch: jawabannya mengalihkan browser ke Google. */
export const GOOGLE_LOGIN_PATH = "/api/auth/google";
/** Alamat pengelola saat /login sudah dipakai untuk login Google. */
export const ADMIN_LOGIN_PAGE_PATH = "/pengelola";

export type Account = {
  email: string;
  role: "user" | "admin";
  /** Nomor punggung. null = belum diverifikasi lewat WhatsApp. */
  memberNumber: string | null;
};

/** Jawaban GET /api/me. account null = belum masuk. */
export type AccountResponse = { account: Account | null };

/** Nama parameter di /login saat login Google gagal, misalnya /login?gagal=batal. */
export const LOGIN_ERROR_PARAM = "gagal";
/**
 * batal: pengguna menolak di halaman Google. ulang: permintaan kedaluwarsa atau bukan dari browser ini.
 * google: Google tidak bisa memastikan akunnya. diblokir: akun ditutup admin.
 * gangguan: database tidak bisa dipakai. mati: login Google belum diatur di server.
 */
export type LoginError = "batal" | "ulang" | "google" | "diblokir" | "gangguan" | "mati";
