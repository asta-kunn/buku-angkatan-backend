/**
 * Alat bersama untuk membaca sheet berdasarkan judul kolom, dipakai data angkatan dan FAQ.
 * Kolom dikenali dari judulnya, bukan urutannya, supaya menggeser kolom di Google Sheets tidak mengacaukan data.
 * Judul dibandingkan tanpa spasi, tanda baca, dan huruf besar.
 */

/** Galat yang pesannya aman ditampilkan ke pemilik sheet (tidak berisi alamat atau data pribadi). */
export class SheetFormatError extends Error {
  override name = "SheetFormatError";
}

export const normalizeHeader = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Kosongkan isian tanpa makna seperti "N/A", "NA", atau "-". */
export function cleanCell(value: string | undefined): string {
  const text = (value ?? "").trim();
  return /^(n\/?a|-)?$/i.test(text) ? "" : text;
}

/**
 * Posisi tiap kolom di baris judul (-1 bila tidak ada).
 * `required` berisi judul kolom wajib seperti tertulis di sheet, supaya pesan galatnya mudah dipahami.
 */
export function findColumns<Column extends string>(
  header: string[],
  names: Record<Column, readonly string[]>,
  required: Partial<Record<Column, string>>,
): Record<Column, number> {
  const normalized = header.map(normalizeHeader);
  const indexes = {} as Record<Column, number>;
  for (const [column, accepted] of Object.entries(names) as [Column, readonly string[]][]) {
    indexes[column] = normalized.findIndex((h) => accepted.includes(h));
  }
  const missing = (Object.entries(required) as [Column, string][])
    .filter(([column]) => indexes[column] === -1)
    .map(([, title]) => `"${title}"`);
  if (missing.length > 0) {
    throw new SheetFormatError(`Kolom wajib tidak ditemukan di baris judul sheet: ${missing.join(", ")}.`);
  }
  return indexes;
}
