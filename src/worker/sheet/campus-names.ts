import { fixTitleCase, plainKey, unifySpellings } from "./tidy";

/**
 * Nama kampus baku untuk singkatan, nama tanpa "Universitas", dan salah ketik yang pernah muncul di sheet.
 * Kuncinya memakai plainKey (huruf dan angka saja, huruf kecil). Tambahkan baris baru bila ada variasi lain.
 */
const CAMPUS_ALIASES: Record<string, string> = Object.fromEntries(
  (
    [
      ["Universitas Indonesia", "ui"],
      ["Universitas Gadjah Mada", "ugm", "gadjahmada", "universitasgajahmada", "gajahmada"],
      ["Institut Teknologi Bandung", "itb"],
      [
        "Institut Teknologi Sepuluh Nopember",
        "its",
        "institutteknologisepuluhnopemberits",
        "insitutteknologisepuluhnopemberits",
        "insitutteknologisepuluhnopember",
        "institutteknologisepuluhnovember",
      ],
      ["IPB University", "ipb", "institutpertanianbogor", "institutpertanianbogoripb"],
      ["Universitas Padjadjaran", "unpad", "padjadjaran", "universitaspadjajaran", "universitaspajajaran"],
      ["Universitas Diponegoro", "undip", "diponegoro"],
      ["Universitas Brawijaya", "ub", "brawijaya", "universitasbrawjiya", "universitasbrawijya"],
      ["Universitas Airlangga", "unair", "airlangga"],
      ["Universitas Sebelas Maret", "uns", "sebelasmaret"],
      ["Universitas Andalas", "unand", "andalas"],
      ["Universitas Udayana", "unud", "udayana"],
      ["Universitas Jenderal Soedirman", "unsoed", "jenderalsoedirman", "universitasjendralsoedirman"],
      ["Universitas Sumatera Utara", "usu"],
      ["Universitas Islam Indonesia", "uii"],
      ["Universitas Negeri Jakarta", "unj"],
      ["Universitas Negeri Yogyakarta", "uny"],
      ["Universitas Negeri Semarang", "unnes"],
      ["Universitas Bina Nusantara (BINUS)", "binus", "universitasbinanusantara", "binusuniversity"],
      ["Universitas Katolik Parahyangan", "unpar", "parahyangan"],
      ["Universitas Trisakti", "trisakti", "universitastrisaksi"],
      ["Universitas Hasanuddin", "unhas", "hasanuddin"],
      ["Universitas Sriwijaya", "unsri", "sriwijaya"],
      ["Universitas Syiah Kuala", "usk", "unsyiah", "syiahkuala"],
    ] as const
  ).flatMap(([name, ...aliases]) => [[plainKey(name), name], ...aliases.map((alias) => [alias, name])]),
);

/** Kunci untuk menyamakan kampus: tanpa kata "Universitas"/"University" dan singkatan dalam kurung. */
const campusKey = (value: string) => plainKey(value.replace(/\([^)]*\)|\buniversitas\b|\buniversity\b/gi, " "));

/** Satu nama kampus menjadi nama baku bila dikenal, kalau tidak dirapikan huruf besarnya saja. */
export function campusName(value: string): string {
  if (!value) return value;
  return CAMPUS_ALIASES[plainKey(value)] ?? fixTitleCase(value);
}

/** Pengganti nama kampus untuk satu sheet: nama baku, lalu ejaan diseragamkan dengan isian orang lain. */
export function campusNamer(values: string[]): (value: string) => string {
  const named = values.map(campusName);
  const unify = unifySpellings(named, campusKey);
  return (value) => unify(campusName(value));
}
