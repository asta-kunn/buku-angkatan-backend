import type { Member } from "../../shared/directory";
import type { MyProfile, Profile, ProfileUpdate } from "../../shared/profile";
import type { SignedInUser } from "../account/sessions";
import { recordAudit } from "../audit/record-audit";
import type { DbConnection } from "../db/connection";
import type { Database } from "../db/database";
import type { RequestInfo } from "../http/request-info";
import { fingerprintPhone } from "../security/phone-fingerprint";

type ProfileRow = { bio: string; photo_key: string | null; show_whatsapp: boolean };

/**
 * Tautan WhatsApp dari sheet, hanya bila nomornya masih sama dengan yang dipakai saat verifikasi. Kalau baris di sheet
 * bergeser, izin pemilik akun tidak boleh membuka nomor milik orang lain.
 */
function whatsappOf(members: Member[], memberNumber: string, phoneHmac: string | null, key: string): string | null {
  const links = members.filter((m) => m.number === memberNumber).flatMap((m) => m.links);
  const own = links.find(({ kind, url }) => kind === "whatsapp" && fingerprintPhone(url, key).hmac === phoneHmac);
  return own?.url ?? null;
}

/** Profil yang sudah diisi, dari semua akun terverifikasi yang tidak diblokir. */
export async function listProfiles(
  db: DbConnection,
  readMembers: () => Promise<Member[]>,
  phoneHmacKey: string,
): Promise<Profile[]> {
  const { rows } = await db.query<ProfileRow & { member_number: string; member_phone_hmac: string | null }>(
    `SELECT u.member_number, u.member_phone_hmac, p.bio, p.photo_key, p.show_whatsapp
     FROM profiles p JOIN users u ON u.id = p.user_id
     WHERE u.member_number IS NOT NULL AND u.blocked_at IS NULL
       AND (p.bio <> '' OR p.photo_key IS NOT NULL OR p.show_whatsapp)`,
  );
  // Tanpa sheet, foto dan bio tetap bisa tampil; hanya nomor WhatsApp yang tidak ada.
  const members = rows.some((row) => row.show_whatsapp) ? await readMembers().catch(() => []) : [];
  return rows.map((row) => ({
    number: row.member_number,
    bio: row.bio,
    photo: row.photo_key,
    whatsappUrl: row.show_whatsapp ? whatsappOf(members, row.member_number, row.member_phone_hmac, phoneHmacKey) : null,
  }));
}

const toMyProfile = (row: ProfileRow | undefined): MyProfile => ({
  bio: row?.bio ?? "",
  photo: row?.photo_key ?? null,
  showWhatsapp: row?.show_whatsapp ?? false,
});

export async function myProfile(db: DbConnection, userId: string): Promise<MyProfile> {
  const { rows } = await db.query<ProfileRow>("SELECT bio, photo_key, show_whatsapp FROM profiles WHERE user_id = $1", [
    userId,
  ]);
  return toMyProfile(rows[0]);
}

/** Buat baris profil bila belum ada, lalu kunci sampai transaksi selesai. */
async function lockProfile(tx: DbConnection, userId: string): Promise<MyProfile> {
  await tx.query("INSERT INTO profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  const { rows } = await tx.query<ProfileRow>(
    "SELECT bio, photo_key, show_whatsapp FROM profiles WHERE user_id = $1 FOR UPDATE",
    [userId],
  );
  return toMyProfile(rows[0]);
}

const auditBase = (user: SignedInUser, request: RequestInfo) => ({
  outcome: "success" as const,
  actor: { type: "user" as const, userId: user.id },
  memberNumber: user.account.memberNumber ?? undefined,
  request,
});

export function saveProfile(
  db: Database,
  user: SignedInUser,
  update: ProfileUpdate,
  request: RequestInfo,
): Promise<MyProfile> {
  return db.transaction(async (tx) => {
    const before = await lockProfile(tx, user.id);
    const base = auditBase(user, request);
    const bioChanged = before.bio !== update.bio;
    const visibilityChanged = before.showWhatsapp !== update.showWhatsapp;
    if (!bioChanged && !visibilityChanged) return before;

    await tx.query("UPDATE profiles SET bio = $1, show_whatsapp = $2, updated_at = now() WHERE user_id = $3", [
      update.bio,
      update.showWhatsapp,
      user.id,
    ]);
    // Bio lama dan baru dicatat, supaya isi yang menyinggung tetap bisa ditelusuri setelah diganti.
    if (bioChanged) {
      await recordAudit(tx, { ...base, event: "profile.updated", detail: { before: before.bio, after: update.bio } });
    }
    if (visibilityChanged) {
      await recordAudit(tx, { ...base, event: "whatsapp.visibility_changed", detail: { shown: update.showWhatsapp } });
    }
    return { ...before, ...update };
  });
}

/** Pasang foto (atau null untuk melepasnya). Mengembalikan ID foto lama, yang berkasnya perlu dihapus. */
export function setPhoto(
  db: Database,
  user: SignedInUser,
  photo: string | null,
  request: RequestInfo,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const before = await lockProfile(tx, user.id);
    if (before.photo === photo) return null;
    await tx.query("UPDATE profiles SET photo_key = $1, updated_at = now() WHERE user_id = $2", [photo, user.id]);
    await recordAudit(tx, { ...auditBase(user, request), event: photo ? "photo.updated" : "photo.deleted" });
    return before.photo;
  });
}

/** Foto yang sudah diganti, atau milik akun yang diblokir, tidak dilayani lagi walau berkasnya masih ada. */
export async function isPhotoInUse(db: DbConnection, photo: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM profiles p JOIN users u ON u.id = p.user_id
     WHERE p.photo_key = $1 AND u.member_number IS NOT NULL AND u.blocked_at IS NULL`,
    [photo],
  );
  return rows.length > 0;
}
