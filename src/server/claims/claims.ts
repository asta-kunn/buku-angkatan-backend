import { randomUUID } from "node:crypto";
import type { Claim, ClaimRejection } from "../../shared/claim";
import { recordAudit } from "../audit/record-audit";
import type { ServerConfig, WhatsAppConfig } from "../config";
import type { DbConnection } from "../db/connection";
import type { Database } from "../db/database";
import type { RequestInfo } from "../http/request-info";
import { claimCode, claimMessage, hashCode, reportCode } from "./claim-code";

/** Kode berlaku 10 menit dan sekali pakai. */
const CLAIM_SECONDS = 10 * 60;

type ClaimRow = {
  request_id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  reason: string | null;
  expires_at: Date;
  overdue: boolean;
  member_number: string | null;
};

const pendingClaim = (requestId: string, expiresAt: Date, config: ServerConfig, whatsapp: WhatsAppConfig): Claim => {
  const message = claimMessage(claimCode(requestId, config.phoneHmacKey));
  return {
    status: "pending",
    message,
    whatsappUrl: `https://wa.me/${whatsapp.number}?text=${encodeURIComponent(message)}`,
    expiresAt: expiresAt.toISOString(),
  };
};

/** Klaim terakhir milik satu akun, siap dikirim ke browser. */
export async function latestClaim(
  db: DbConnection,
  userId: string,
  config: ServerConfig,
  whatsapp: WhatsAppConfig,
): Promise<Claim | null> {
  const { rows } = await db.query<ClaimRow>(
    `SELECT c.request_id, c.status, c.reason, c.expires_at, c.expires_at <= now() AS overdue, u.member_number
     FROM users u JOIN member_claims c ON c.user_id = u.id
     WHERE u.id = $1 ORDER BY c.id DESC LIMIT 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  // Nomor punggung dibaca dari akunnya, bukan dari klaim: pengelola bisa sudah melepasnya.
  if (row.status === "approved") {
    return row.member_number ? { status: "approved", memberNumber: row.member_number } : null;
  }
  if (row.status === "rejected") {
    return { status: "rejected", reason: row.reason as ClaimRejection, reportCode: reportCode(row.request_id) };
  }
  if (row.status === "expired" || row.overdue) return { status: "expired" };
  return pendingClaim(row.request_id, row.expires_at, config, whatsapp);
}

/**
 * Kode yang masih berlaku dipakai lagi, bukan diganti: di HP, halaman sering dimuat ulang saat pengguna kembali dari
 * WhatsApp, dan kode yang baru saja dikirim harus tetap sah.
 */
export function startClaim(
  db: Database,
  userId: string,
  request: RequestInfo,
  config: ServerConfig,
  whatsapp: WhatsAppConfig,
): Promise<Claim | null> {
  return db.transaction(async (tx) => {
    // Mengunci akun, supaya dua permintaan serentak tidak membuat dua klaim.
    const { rows } = await tx.query<{ member_number: string | null }>(
      "SELECT member_number FROM users WHERE id = $1 FOR UPDATE",
      [userId],
    );
    if (rows[0]?.member_number) return { status: "approved", memberNumber: rows[0].member_number };

    const current = await latestClaim(tx, userId, config, whatsapp);
    if (current?.status === "pending") return current;

    await tx.query(
      "UPDATE member_claims SET status = 'expired', decided_at = now() WHERE user_id = $1 AND status = 'pending'",
      [userId],
    );
    const requestId = randomUUID();
    const created = await tx.query<{ expires_at: Date }>(
      `INSERT INTO member_claims (user_id, code_hash, request_id, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING expires_at`,
      [userId, hashCode(claimCode(requestId, config.phoneHmacKey)), requestId, CLAIM_SECONDS],
    );
    await recordAudit(tx, {
      event: "claim.started",
      outcome: "success",
      actor: { type: "user", userId },
      // ID klaim, supaya kode laporan menemukan semua kejadian klaim ini.
      request: { ...request, id: requestId },
    });
    return pendingClaim(requestId, created.rows[0]!.expires_at, config, whatsapp);
  });
}
