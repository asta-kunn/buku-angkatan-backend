/**
 * Perapian isian data angkatan. Sheet dibiarkan apa adanya; di sinilah tulisan yang beragam
 * diseragamkan sebelum tampil. Aturannya hati-hati: tulisan yang sudah bercampur huruf besar-kecil
 * dianggap disengaja dan tidak diubah, kecuali ejaannya diseragamkan dengan isian orang lain.
 */

/** Isian yang berarti "tidak ada" di kolom data angkatan. */
const EMPTY = /^(?:-+|–|—|\.+|\?+|n\/?a|none|nil|null|tidak ada|tdk ada|belum ada|kosong)$/i;

/** Spasi, tab, dan baris baru menjadi satu spasi; isian "tidak ada" menjadi kosong. */
export function tidyCell(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return EMPTY.test(text) ? "" : text;
}

/** Singkatan yang tetap huruf besar saat tulisan huruf besar semua atau kecil semua dirapikan. */
const ACRONYMS = new Set(
  (
    "PT CV BUMN BUMD ASN TNI POLRI DPR MPR RI MUI LPPOM OJK BI LPS BEI IDX KSEI KPEI BPK BPKP BPS " +
    "BCA BRI BNI BSI BTN BJB BPD OCBC UOB DBS HSBC CIMB PLN KAI PGN MRT LRT EY PWC KPMG KAP MBA HR IT " +
    "UI UGM ITB ITS IPB UPN UIN UII UNS UNY UNJ UNNES UNAIR UNDIP UNPAD UNAND USU BINUS APU RSM NTUST NUS"
  ).split(" "),
);
/** Kata sambung yang tetap huruf kecil di tengah judul. */
const SMALL_WORDS = new Set(["dan", "atau", "di", "ke", "dari", "untuk", "and", "of", "the", "for", "in", "at", "on"]);
const SPECIAL: Record<string, string> = { tbk: "Tbk", persero: "Persero" };

const hasLetters = (text: string) => /\p{L}/u.test(text);
const isAllUpper = (text: string) => hasLetters(text) && text === text.toLocaleUpperCase("id");
const isAllLower = (text: string) => hasLetters(text) && text === text.toLocaleLowerCase("id");
const capitalize = (word: string) => word.charAt(0).toLocaleUpperCase("id") + word.slice(1).toLocaleLowerCase("id");

/**
 * Nama orang: hanya yang huruf besar semua atau kecil semua yang dirapikan menjadi
 * huruf besar di awal kata ("BUDI SANTOSO" menjadi "Budi Santoso"). "McDonald" tetap.
 */
export function fixNameCase(text: string): string {
  if (!isAllUpper(text) && !isAllLower(text)) return text;
  return text.replace(/\p{L}+/gu, capitalize);
}

/**
 * Judul (jurusan, kampus, tempat kerja): seperti nama orang, tetapi singkatan yang dikenal tetap
 * huruf besar dan kata sambung tetap kecil ("bank bjb" menjadi "Bank BJB").
 * `keepUpper`: tulisan huruf besar semua dibiarkan, karena di kolom tempat kerja itu biasanya singkatan (EY, KSEI).
 */
export function fixTitleCase(text: string, { keepUpper = false } = {}): string {
  if (keepUpper ? !isAllLower(text) : !isAllUpper(text) && !isAllLower(text)) return text;
  let first = true;
  return text.replace(/\p{L}+/gu, (word, at: number) => {
    // Bagian setelah titik (tiket.com) tetap huruf kecil.
    if (text[at - 1] === "." && /\p{L}/u.test(text[at - 2] ?? "")) return word.toLocaleLowerCase("id");
    const lower = word.toLocaleLowerCase("id");
    const upper = word.toLocaleUpperCase("id");
    const result = ACRONYMS.has(upper)
      ? upper
      : (SPECIAL[lower] ?? (!first && SMALL_WORDS.has(lower) ? lower : capitalize(word)));
    first = false;
    return result;
  });
}

/**
 * Seragamkan ejaan: isian yang kuncinya sama memakai tulisan yang paling sering dipakai,
 * bila seri yang terpanjang (lebih lengkap). Mengembalikan fungsi pengganti.
 */
export function unifySpellings(values: string[], keyOf: (value: string) => string): (value: string) => string {
  const groups = new Map<string, Map<string, number>>();
  for (const value of values) {
    if (!value) continue;
    const key = keyOf(value);
    if (!key) continue;
    const counts = groups.get(key) ?? new Map<string, number>();
    counts.set(value, (counts.get(value) ?? 0) + 1);
    groups.set(key, counts);
  }
  const best = new Map<string, string>();
  for (const [key, counts] of groups) {
    const [winner] = [...counts].sort(([a, x], [b, y]) => y - x || b.length - a.length || a.localeCompare(b));
    best.set(key, winner![0]);
  }
  return (value) => (value ? (best.get(keyOf(value)) ?? value) : value);
}

/** Huruf dan angka saja, huruf kecil: "PT  Bank-Mandiri." dan "pt bank mandiri" berkunci sama. */
export const plainKey = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " dan ")
    .replace(/[^a-z0-9]+/g, "");

/** Kunci tempat kerja: "PT", "(Persero)", dan "Tbk" diabaikan, jadi "Bank Mandiri" = "PT Bank Mandiri (Persero) Tbk". */
export const companyKey = (value: string) => plainKey(value.replace(/\bpt\b\.?|\(?\bpersero\b\)?|\btbk\b\.?/gi, " "));

/** Isian dua panggilan ("Aa/Bb", "Aa, Bb", "aa / bb") ditulis seragam "Aa / Bb". */
export function tidyNickname(value: string): string {
  return fixNameCase(
    value
      .split(/\s*[/,]\s*/)
      .filter(Boolean)
      .join(" / "),
  );
}

/** Nomor grup: "Grup 3", "group 03", "3.0" menjadi "3". Isian lain dibiarkan. */
export function tidyGroup(value: string): string {
  const match = value.match(/^(?:grup|group|kelompok|gr\.?)?\s*0*(\d+)(?:[.,]0+)?$/i);
  return match ? match[1]! : value;
}
