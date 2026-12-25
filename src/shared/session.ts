/** Alamat masuk/keluar pengelola, dipakai kedua sisi. Lihat src/worker/routes/session.ts. */
export const LOGIN_PAGE_PATH = "/login";
export const API_LOGIN_PATH = "/api/masuk";
export const API_LOGOUT_PATH = "/api/keluar";

/** Isi POST /api/masuk. */
export type LoginRequest = { password: string };
