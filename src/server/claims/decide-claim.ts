import type { ClaimRejection } from "../../shared/claim";
import type { Member } from "../../shared/directory";
import { recordAudit } from "../audit/record-audit";
import type { Database } from "../db/database";
import { fingerprintPhone } from "../security/phone-fingerprint";
import { codeInMessage, hashCode } from "./claim-code";

/** `from`: nomor pengirim menurut WhatsApp. null bila disembunyikan (pengguna username WhatsApp). */
export type IncomingMessage = { from: string | null; text: string };

type Match = { memberNumber: string } | { rejection: ClaimRejection };

/** Cari pemilik nomor di sheet. Tautan wa.me di sheet sudah dirapikan src/worker menjadi 62... */
export function matchPhone(members: Member[], phone: string): Match {
  const url = `https://wa.me/${phone}`;
  const owners = members.filter((member) => member.links.some((link) => link.kind === "whatsapp" && link.url === url));
  if (owners.length === 0) return { rejection: "tidak-cocok" };
  if (owners.length > 1) return { rejection: "ganda" };
  return { memberNumber: owners[0]!.number };
}

/**
 * Putuskan klaim dari satu pesan WhatsApp. Pesan tanpa kode yang sedang berlaku diabaikan, jadi pesan yang dikirim
 * ulang oleh WhatsApp tidak berpengaruh apa pun. Galat diteruskan, supaya WhatsApp mengirimnya lagi nanti.
 */
export async function decideClaim(
  db: Database,
  message: IncomingMessage,
  readMembers: () => Promise<Member[]>,
  phoneHmacKey: string,
): Promise<void> {
  const code = codeInMessage(message.text);
  if (!code) return;
  // Sheet dibaca sebelum transaksi, supaya koneksi database tidak menunggu Google.
  const match: Match = message.from ? matchPhone(await readMembers(), message.from) : { rejection: "tersembunyi" };
  const phone = message.from ? fingerprintPhone(message.from, phoneHmacKey) : undefined;

  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; user_id: string; request_id: string }>(
      `SELECT c.id::text, c.user_id::text, c.request_id
       FROM member_claims c JOIN users u ON u.id = c.user_id
       WHERE c.code_hash = $1 AND c.status = 'pending' AND c.expires_at > now()
         AND u.blocked_at IS NULL AND u.member_number IS NULL
       FOR UPDATE`,
      [hashCode(code)],
    );
    const claim = rows[0];
    if (!claim) return;

    let result = match;
    if ("memberNumber" in result) {
      const taken = await tx.query("SELECT 1 FROM users WHERE member_number = $1", [result.memberNumber]);
      if (taken.rows.length > 0) result = { rejection: "dipakai" };
    }
    const approved = "memberNumber" in result;
    const memberNumber = "memberNumber" in match ? match.memberNumber : null;
    const reason = "rejection" in result ? result.rejection : null;

    if (approved) {
      // Dua akun yang serentak memakai nomor sama: aturan unik di tabel membatalkan yang kedua.
      await tx.query("UPDATE users SET member_number = $1, member_phone_hmac = $2, verified_at = now() WHERE id = $3", [
        memberNumber,
        phone!.hmac,
        claim.user_id,
      ]);
    }
    await tx.query(
      `UPDATE member_claims SET status = $1, reason = $2, member_number = $3, phone_hmac = $4, decided_at = now()
       WHERE id = $5`,
      [approved ? "approved" : "rejected", reason, memberNumber, phone?.hmac ?? null, claim.id],
    );
    await recordAudit(tx, {
      event: approved ? "claim.approved" : "claim.rejected",
      outcome: approved ? "success" : "failure",
      actor: { type: "user", userId: claim.user_id },
      reason: reason ?? undefined,
      memberNumber: memberNumber ?? undefined,
      phone,
      // Pesan datang dari server Meta, jadi alamat IP dan browsernya bukan milik pengguna.
      request: { id: claim.request_id, ip: "", userAgent: null },
    });
  });
}
