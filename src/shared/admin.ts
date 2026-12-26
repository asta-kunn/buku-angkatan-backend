import type { ClaimRejection } from "./claim";

/**
 * Halaman pengelola: akun dan riwayat. Hanya untuk akun Google dengan peran admin, bukan yang masuk dengan sandi:
 * sandi dipakai bersama, jadi riwayat tidak bisa mencatat siapa pelakunya.
 * Dilayani src/server di repo buku-angkatan-backend.
 */
export const ACCOUNTS_PAGE_PATH = "/pengelola/akun";
export const HISTORY_PAGE_PATH = "/pengelola/riwayat";
/** Isi kotak pencarian di kedua halaman, misalnya /pengelola/riwayat?cari=23. */
export const SEARCH_PARAM = "cari";

/** GET: semua akun. */
export const API_ADMIN_ACCOUNTS_PATH = "/api/admin/users";
/** PUT { memberNumber }: ikat ke nomor punggung, atau null untuk melepasnya. */
export const memberLinkPath = (id: string) => `${API_ADMIN_ACCOUNTS_PATH}/${id}/member`;
/** PUT { blocked }: blokir atau buka lagi. */
export const blockPath = (id: string) => `${API_ADMIN_ACCOUNTS_PATH}/${id}/blocked`;
/** GET ?cari=&jenis=&hari=&sebelum=: riwayat, terbaru dulu. */
export const API_ADMIN_HISTORY_PATH = "/api/admin/audit";

export type AdminAccount = {
  id: string;
  email: string;
  role: "user" | "admin";
  memberNumber: string | null;
  blocked: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** Verifikasi terakhir yang ditolak, selama akunnya belum terhubung. */
  rejection: { reason: ClaimRejection; reportCode: string } | null;
};
export type AdminAccountsResponse = { accounts: AdminAccount[] };
export type MemberLinkRequest = { memberNumber: string | null };
export type BlockRequest = { blocked: boolean };

/** Semua kejadian yang boleh dicatat di audit_logs, per jenis. Kejadian baru ditambahkan di sini dulu. */
export const HISTORY_KINDS = {
  masuk: ["account.created", "login.success", "login.failed", "logout"],
  verifikasi: ["claim.started", "claim.approved", "claim.rejected"],
  profil: ["profile.updated", "photo.updated", "photo.deleted", "whatsapp.visibility_changed"],
  pengelola: [
    "admin.member_linked",
    "admin.member_unlinked",
    "admin.account_blocked",
    "admin.account_unblocked",
    "admin.role_changed",
  ],
  /** Terpisah dan tidak ikut di "semua", supaya kejadian lain tidak tertimbun setiap kali riwayat dibuka. */
  dibuka: ["admin.audit_viewed"],
} as const;
export type HistoryKind = keyof typeof HISTORY_KINDS;
export type AuditEvent = (typeof HISTORY_KINDS)[HistoryKind][number];

/** Pilihan rentang waktu, dalam hari. */
export const HISTORY_DAYS = [7, 30] as const;

export type HistoryFilter = {
  /** Nomor punggung, email (boleh sebagian), atau kode laporan. */
  search: string;
  kind: HistoryKind | "semua";
  /** null = tanpa batas waktu. */
  days: (typeof HISTORY_DAYS)[number] | null;
};

/** email null = akunnya sudah tidak ada. */
export type HistoryAccount = { id: string; email: string | null };
export type HistoryRecord = {
  id: string;
  at: string;
  event: AuditEvent;
  outcome: "success" | "failure";
  reason: string | null;
  /** null = dijalankan dari server, bukan lewat web. */
  actor: HistoryAccount | null;
  /** Akun yang dikenai tindakan pengelola. */
  target: HistoryAccount | null;
  memberNumber: string | null;
  phoneLast4: string | null;
  ip: string | null;
  /** Hanya untuk kejadian verifikasi. */
  reportCode: string | null;
  detail: Record<string, unknown>;
};
export type HistoryResponse = { records: HistoryRecord[]; hasMore: boolean };
