import { recordAudit } from "../audit/record-audit";
import type { Database } from "../db/database";
import type { RequestInfo } from "../http/request-info";
import type { GoogleAccount } from "./google";
import { createSession } from "./sessions";

/** `verified`: akun sudah terhubung ke nomor punggung. */
export type SignInResult = { token: string; verified: boolean };

/**
 * Masuk dengan akun Google yang sudah dipastikan. Akun dibuat saat pertama kali masuk, belum terverifikasi.
 * Mengembalikan null bila akunnya diblokir.
 */
export function signIn(db: Database, google: GoogleAccount, request: RequestInfo): Promise<SignInResult | null> {
  return db.transaction(async (tx) => {
    // xmax bernilai 0 hanya pada baris yang baru dibuat.
    const { rows } = await tx.query<{ id: string; blocked: boolean; created: boolean; verified: boolean }>(
      `INSERT INTO users (google_sub, email, last_login_at) VALUES ($1, $2, now())
       ON CONFLICT (google_sub) DO UPDATE SET
         email = excluded.email,
         last_login_at = CASE WHEN users.blocked_at IS NULL THEN now() ELSE users.last_login_at END
       RETURNING id::text, blocked_at IS NOT NULL AS blocked, xmax = 0 AS created,
         member_number IS NOT NULL AS verified`,
      [google.sub, google.email],
    );
    const { id, blocked, created, verified } = rows[0]!;
    const actor = { type: "user", userId: id } as const;
    if (blocked) {
      await recordAudit(tx, { event: "login.failed", outcome: "failure", reason: "akun diblokir", actor, request });
      return null;
    }
    if (created) await recordAudit(tx, { event: "account.created", outcome: "success", actor, request });
    await recordAudit(tx, { event: "login.success", outcome: "success", actor, request });
    return { token: await createSession(tx, id), verified };
  });
}
