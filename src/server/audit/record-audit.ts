import { isIP } from "node:net";
import type { DbConnection } from "../db/connection";
import type { PhoneFingerprint } from "../security/phone-fingerprint";
import type { AuditEvent } from "./events";
import { redactDetail, redactText, type AuditDetail } from "./redact";

const MAX_USER_AGENT_LENGTH = 512;

/** ID akun berupa teks, karena bigint di Postgres bisa melebihi batas angka JavaScript. */
export type AuditEntry = {
  event: AuditEvent;
  outcome: "success" | "failure";
  actor: { type: "user" | "admin"; userId: string | null } | { type: "system" };
  /** Akun yang dikenai tindakan, bila berbeda dari pelakunya. */
  targetUserId?: string;
  memberNumber?: string;
  /** Hasil fingerprintPhone(). Nomor lengkap sengaja tidak bisa diberikan ke sini. */
  phone?: PhoneFingerprint;
  reason?: string;
  request?: { id: string; ip: string; userAgent: string | null };
  detail?: AuditDetail;
};

/**
 * Catat satu kejadian. Berikan transaksi yang sedang berjalan (`db.transaction`), supaya perubahan data dan
 * catatannya berhasil atau batal bersama. Galat sengaja diteruskan ke pemanggil: tanpa catatan, tidak ada perubahan.
 */
export async function recordAudit(connection: DbConnection, entry: AuditEntry): Promise<void> {
  const { actor, phone, request } = entry;
  await connection.query(
    `INSERT INTO audit_logs
       (event, outcome, reason, actor_type, actor_user_id, target_user_id, member_number,
        phone_hmac, phone_last4, ip, user_agent, request_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      entry.event,
      entry.outcome,
      entry.reason === undefined ? null : redactText(entry.reason),
      actor.type,
      actor.type === "system" ? null : actor.userId,
      entry.targetUserId ?? null,
      entry.memberNumber ?? null,
      phone?.hmac ?? null,
      phone?.last4 ?? null,
      request ? toInet(request.ip) : null,
      request?.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
      request?.id ?? null,
      JSON.stringify(redactDetail(entry.detail ?? {})),
    ],
  );
}

/** clientIp() bisa memberi "tanpa-ip", dan alamat dengan zona (fe80::1%eth0) ditolak kolom inet. */
const toInet = (ip: string) => (isIP(ip) && !ip.includes("%") ? ip : null);
