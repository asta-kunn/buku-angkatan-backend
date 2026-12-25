import type { ContactKind, ContactLink, Member } from "../../shared/directory";
import { campusNamer } from "./campus-names";
import { cleanCell, findColumns } from "./columns";
import { parseCsv } from "./parse-csv";
import {
  companyKey,
  fixNameCase,
  fixTitleCase,
  plainKey,
  tidyCell,
  tidyGroup,
  tidyNickname,
  unifySpellings,
} from "./tidy";

/**
 * Judul kolom tab data angkatan (lihat sheet/columns.ts untuk cara pencocokannya).
 * Beberapa ejaan diterima, termasuk salah ketik yang sudah ada di sheet ("Univeristy").
 */
const COLUMNS = {
  number: ["no"],
  fullName: ["fullname"],
  nickname: ["nickname"],
  group: ["groupno", "group"],
  s1Major: ["s1major"],
  s1University: ["s1university", "s1univeristy"],
  s2Major: ["s2major"],
  s2University: ["s2university", "s2univeristy"],
  company: ["currentlatestcompany", "company"],
  instagram: ["instagram"],
  linkedin: ["linkedin"],
  whatsapp: ["whatsappno", "whatsapp"],
} as const;

type Column = keyof typeof COLUMNS;
/** Kolom wajib, dengan judul seperti yang tertulis di sheet supaya pesan galatnya mudah dipahami. */
const REQUIRED: Partial<Record<Column, string>> = { number: "No", fullName: "Full Name" };

/**
 * Kolom kampus yang judulnya tidak dikenali (misalnya tertimpa isian "Universitas brawijaya")
 * dibaca dari kolom tepat di sebelah kanan jurusannya, selama kolom itu bukan kolom lain yang dikenal.
 */
function findCampusColumns(columns: Record<Column, number>, width: number): void {
  const pairs = [
    ["s1Major", "s1University"],
    ["s2Major", "s2University"],
  ] as const;
  for (const [major, campus] of pairs) {
    const next = columns[major] + 1;
    if (columns[campus] !== -1 || columns[major] === -1 || next >= width) continue;
    if (!Object.values(columns).includes(next)) columns[campus] = next;
  }
}

/** Teks pencarian LinkedIn dari isian berupa nama, bukan link: kata "LinkedIn" dan keterangan setelah "|" dibuang. */
function linkedinKeywords(value: string): string | null {
  if (/linkedin\.com|[/:\\<>"@]/i.test(value)) return null;
  const words = value
    .split("|")[0]!
    .replace(/\blinked\s?in\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^\p{L}[\p{L}\s.'-]{1,79}$/u.test(words) ? words : null;
}

/**
 * Ubah isian bebas menjadi tautan https ke situs yang semestinya, atau null bila tidak bisa dibaca.
 * Isian LinkedIn berupa nama menjadi tautan pencarian orang di LinkedIn.
 */
export function toContactUrl(kind: ContactKind, value: string): string | null {
  if (!value) return null;
  if (kind === "whatsapp") {
    const phone = value.match(/[?&]phone=([^&]+)/i)?.[1] ?? value.replace(/\?.*$/, "");
    const digits = phone.replace(/\D/g, "").replace(/^0/, "62").replace(/^8/, "628");
    return digits.length >= 10 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
  }
  if (kind === "linkedin") {
    const match = value.match(/linkedin\.com\/(in|pub|company)\/([\w%-]+)/i);
    if (match) return `https://www.linkedin.com/${match[1]!.toLowerCase()}/${match[2]}`;
    const keywords = linkedinKeywords(value);
    return keywords ? `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords })}` : null;
  }
  const handle = value
    .replace(/^.*instagram\.com\//i, "")
    .replace(/^@/, "")
    .split(/[/?]/)[0];
  return handle && /^[\w.]{1,30}$/.test(handle) ? `https://instagram.com/${handle.toLowerCase()}` : null;
}

/** Isian satu baris sesudah dirapikan per sel, sebelum diseragamkan dengan baris lain. */
type Row = Record<Column, string>;

function toRow(cells: string[], columns: Record<Column, number>): Row | null {
  const cell = (column: Column) => (columns[column] === -1 ? "" : tidyCell(cleanCell(cells[columns[column]])));
  const row = Object.fromEntries((Object.keys(COLUMNS) as Column[]).map((c) => [c, cell(c)])) as Row;
  return row.number ? row : null;
}

function toLinks(row: Row): ContactLink[] {
  return (["instagram", "linkedin", "whatsapp"] as const).flatMap((kind): ContactLink[] => {
    const url = toContactUrl(kind, row[kind]);
    if (!url) return [];
    // Tautan pencarian (bukan profil) ditandai, supaya tampilannya jujur: "Cari di LinkedIn".
    return [url.includes("/search/") ? { kind, url, search: true } : { kind, url }];
  });
}

/** Seluruh CSV menjadi daftar Member. Baris pertama adalah judul kolom; baris tanpa nomor dilewati. */
export function csvToMembers(csv: string): Member[] {
  const [header = [], ...lines] = parseCsv(csv);
  const columns = findColumns(header, COLUMNS, REQUIRED);
  findCampusColumns(columns, header.length);
  const rows = lines.map((cells) => toRow(cells, columns)).filter((row): row is Row => row !== null);
  const filled = rows.filter((row) => row.fullName);

  // Ejaan diseragamkan antar orang: "hukum" ikut "Hukum", "Diponegoro" ikut "Universitas Diponegoro".
  const majorCase = (value: string) => fixTitleCase(value);
  const companyCase = (value: string) => fixTitleCase(value, { keepUpper: true });
  const major = unifySpellings(filled.flatMap((r) => [r.s1Major, r.s2Major]).map(majorCase), plainKey);
  const campus = campusNamer(filled.flatMap((r) => [r.s1University, r.s2University]));
  const company = unifySpellings(
    filled.map((r) => companyCase(r.company)),
    companyKey,
  );

  return rows.map((row): Member => {
    // Tanpa nama, isian lain diabaikan supaya nomor itu tetap tampil sebagai kosong.
    if (!row.fullName) {
      return { number: row.number, fullName: "", nickname: "", group: "", education: [], company: "", links: [] };
    }
    const education = (
      [
        ["S1", row.s1Major, row.s1University],
        ["S2", row.s2Major, row.s2University],
      ] as const
    ).flatMap(([level, m, c]) => {
      const text = [major(majorCase(m)), campus(c)].filter(Boolean).join(", ");
      return text ? [`${level} ${text}`] : [];
    });
    return {
      number: row.number,
      fullName: fixNameCase(row.fullName),
      nickname: tidyNickname(row.nickname),
      group: tidyGroup(row.group),
      education,
      company: company(companyCase(row.company)),
      links: toLinks(row),
    };
  });
}
