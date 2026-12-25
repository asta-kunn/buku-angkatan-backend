import { createHash, randomBytes } from "node:crypto";
import type { Account } from "../../shared/account";
import type { DbConnection } from "../db/connection";

/** Lama sesi akun: 30 hari, sama dengan sesi pengelola. */
export const ACCOUNT_SESSION_SECONDS = 30 * 24 * 60 * 60;

/** Database hanya menyimpan hash, jadi isi database yang bocor tidak bisa dipakai untuk masuk. */
const hashToken = (token: string) => createHash("sha256").update(token).digest();

/** Buat sesi baru dan kembalikan tokennya. Token asli hanya ada di cookie. */
export async function createSession(db: DbConnection, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))",
    [hashToken(token), userId, ACCOUNT_SESSION_SECONDS],
  );
  return token;
}

/** `id` hanya untuk dipakai server; ke browser cukup `account`. */
export type SignedInUser = { id: string; account: Account };

/** Pemilik sesi, atau null bila sesi tidak dikenal, kedaluwarsa, atau akunnya diblokir. */
export async function findUser(db: DbConnection, token: string): Promise<SignedInUser | null> {
  const { rows } = await db.query<{ id: string; email: string; role: Account["role"]; member_number: string | null }>(
    `SELECT u.id::text, u.email, u.role, u.member_number
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.blocked_at IS NULL`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, account: { email: row.email, role: row.role, memberNumber: row.member_number } };
}

/** Cabut sesi. Mengembalikan ID pemiliknya, atau null bila sesinya memang tidak ada. */
export async function deleteSession(db: DbConnection, token: string): Promise<string | null> {
  const { rows } = await db.query<{ user_id: string }>(
    "DELETE FROM sessions WHERE token_hash = $1 RETURNING user_id::text",
    [hashToken(token)],
  );
  return rows[0]?.user_id ?? null;
}

export async function deleteExpiredSessions(db: DbConnection): Promise<void> {
  await db.query("DELETE FROM sessions WHERE expires_at <= now()");
}
