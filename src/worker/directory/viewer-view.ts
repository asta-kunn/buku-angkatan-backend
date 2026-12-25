import type { Access, ContactKind, DirectoryResponse, Member } from "../../shared/directory";

/** Kontak yang hanya dikirim ke pengelola yang sudah masuk. */
export const PRIVATE_CONTACTS: readonly ContactKind[] = ["whatsapp"];

/**
 * Data yang boleh dikirim ke peminta ini. Untuk publik, kontak pribadi dibuang di sini, di server,
 * jadi tidak ada di jawaban sama sekali (bukan sekadar tidak ditampilkan).
 */
export function viewFor(data: { members: Member[]; fetchedAt: string }, access: Access): DirectoryResponse {
  const members =
    access === "pengelola"
      ? data.members
      : data.members.map((m) => ({ ...m, links: m.links.filter((l) => !PRIVATE_CONTACTS.includes(l.kind)) }));
  return { members, fetchedAt: data.fetchedAt, access };
}
