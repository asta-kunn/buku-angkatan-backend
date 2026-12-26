import type { AdminAccount } from "../../shared/admin";
import type { ClaimRejection } from "../../shared/claim";
import { isFilled, type Member } from "../../shared/directory";
import type { SignedInUser } from "../account/sessions";
import { recordAudit } from "../audit/record-audit";
import { reportCode } from "../claims/claim-code";
import type { DbConnection } from "../db/connection";
import type { Database } from "../db/database";
import { RequestError } from "../http/request-error";
import type { RequestInfo } from "../http/request-info";
import { fingerprintPhone } from "../security/phone-fingerprint";

/** Semua akun, yang terakhir masuk dulu. */
export async function listAccounts(db: DbConnection): Promise<AdminAccount[]> {
  const { rows } = await db.query<{
    id: string;
    email: string;
    role: AdminAccount["role"];
    member_number: string | null;
    blocked: boolean;
    created_at: Date;
    last_login_at: Date | null;
    claim_status: string | null;
    claim_reason: string | null;
    claim_request_id: string | null;
  }>(
    `SELECT u.id::text, u.email, u.role, u.member_number, u.blocked_at IS NOT NULL AS blocked,
       u.created_at, u.last_login_at,
       c.status AS claim_status, c.reason AS claim_reason, c.request_id AS claim_request_id
     FROM users u LEFT JOIN LATERAL (
       SELECT status, reason, request_id FROM member_claims WHERE user_id = u.id ORDER BY id DESC LIMIT 1
     ) c ON true
     ORDER BY u.last_login_at DESC NULLS LAST, u.id DESC`,
  );
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    memberNumber: row.member_number,
    blocked: row.blocked,
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    rejection:
      row.claim_status === "rejected" && !row.member_number
        ? { reason: row.claim_reason as ClaimRejection, reportCode: reportCode(row.claim_request_id!) }
        : null,
  }));
}

type LockedAccount = { role: AdminAccount["role"]; member_number: string | null; blocked: boolean };

/** Kunci akun sampai transaksi selesai, supaya dua pengelola tidak mengubahnya bersamaan. */
async function lockAccount(tx: DbConnection, id: string): Promise<LockedAccount> {
  const { rows } = await tx.query<LockedAccount>(
    "SELECT role, member_number, blocked_at IS NOT NULL AS blocked FROM users WHERE id = $1 FOR UPDATE",
    [id],
  );
  if (!rows[0]) throw new RequestError(404, "Akun tidak ditemukan.");
  return rows[0];
}

const auditBase = (admin: SignedInUser, targetUserId: string, request: RequestInfo) => ({
  outcome: "success" as const,
  actor: { type: "admin" as const, userId: admin.id },
  targetUserId,
  request,
});

/** Sidik nomor WhatsApp di sheet saat ini, sama seperti yang disimpan verifikasi. null bila sheet tidak memuatnya. */
function sheetPhone(member: Member, key: string): string | null {
  const link = member.links.find(({ kind }) => kind === "whatsapp");
  return link ? fingerprintPhone(link.url, key).hmac : null;
}

/** Ikat akun ke nomor punggung tanpa verifikasi WhatsApp. Pengelola yang memastikan orangnya. */
export async function linkMember(
  db: Database,
  admin: SignedInUser,
  id: string,
  memberNumber: string,
  request: RequestInfo,
  readMembers: () => Promise<Member[]>,
  phoneHmacKey: string,
): Promise<void> {
  // Sheet dibaca sebelum transaksi, supaya koneksi database tidak menunggu Google.
  const member = (await readMembers()).find(({ number }) => number === memberNumber);
  if (!member || !isFilled(member)) {
    throw new RequestError(400, `Nomor ${memberNumber} tidak ada di data angkatan atau belum diisi.`);
  }
  await db.transaction(async (tx) => {
    const account = await lockAccount(tx, id);
    if (account.member_number === memberNumber) return;
    if (account.member_number) {
      throw new RequestError(409, `Akun ini masih terhubung ke nomor ${account.member_number}. Lepas dulu.`);
    }
    if (account.blocked) throw new RequestError(409, "Akun ini diblokir. Buka blokirnya dulu.");
    const taken = await tx.query("SELECT 1 FROM users WHERE member_number = $1", [memberNumber]);
    if (taken.rows.length > 0) throw new RequestError(409, `Nomor ${memberNumber} sudah dipakai akun lain.`);

    await tx.query("UPDATE users SET member_number = $1, member_phone_hmac = $2, verified_at = now() WHERE id = $3", [
      memberNumber,
      sheetPhone(member, phoneHmacKey),
      id,
    ]);
    await recordAudit(tx, { ...auditBase(admin, id, request), event: "admin.member_linked", memberNumber });
  });
}

/** Lepas akun dari nomor punggungnya. Foto dan bio disimpan, tetapi tidak tampil sampai akunnya terhubung lagi. */
export async function unlinkMember(db: Database, admin: SignedInUser, id: string, request: RequestInfo): Promise<void> {
  await db.transaction(async (tx) => {
    const { member_number: memberNumber } = await lockAccount(tx, id);
    if (!memberNumber) return;
    await tx.query(
      "UPDATE users SET member_number = NULL, member_phone_hmac = NULL, verified_at = NULL WHERE id = $1",
      [id],
    );
    await recordAudit(tx, { ...auditBase(admin, id, request), event: "admin.member_unlinked", memberNumber });
  });
}

export async function setBlocked(
  db: Database,
  admin: SignedInUser,
  id: string,
  blocked: boolean,
  request: RequestInfo,
): Promise<void> {
  await db.transaction(async (tx) => {
    const account = await lockAccount(tx, id);
    if (account.blocked === blocked) return;
    // Sekaligus mencegah pengelola terakhir mengunci dirinya sendiri.
    if (blocked && account.role === "admin") {
      throw new RequestError(409, "Akun pengelola tidak bisa diblokir. Cabut dulu peran adminnya.");
    }
    await tx.query("UPDATE users SET blocked_at = CASE WHEN $1 THEN now() END WHERE id = $2", [blocked, id]);
    // Tanpa ini, sesi lama hidup lagi begitu blokirnya dibuka.
    if (blocked) await tx.query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await recordAudit(tx, {
      ...auditBase(admin, id, request),
      event: blocked ? "admin.account_blocked" : "admin.account_unblocked",
      memberNumber: account.member_number ?? undefined,
    });
  });
}
