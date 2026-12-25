import type { FaqEntry, FaqStatus } from "../../shared/faq";
import { cleanCell, findColumns, normalizeHeader } from "../sheet/columns";
import { parseCsv } from "../sheet/parse-csv";
import { hidePhoneNumbers, toAnswerBlocks } from "./answer-text";

/** Judul kolom tab FAQ (lihat sheet/columns.ts untuk cara pencocokannya). */
const COLUMNS = {
  topic: ["topik", "topic"],
  question: ["pertanyaan", "question"],
  answer: ["jawaban", "answer"],
  status: ["status"],
  source: ["sumber", "source"],
  updated: ["diperbarui", "tanggal", "updated"],
  visible: ["tampil", "tampilkan", "visible"],
} as const;

type Column = keyof typeof COLUMNS;
const REQUIRED: Partial<Record<Column, string>> = { question: "Pertanyaan", answer: "Jawaban" };

export const DEFAULT_TOPIC = "Lainnya";
const SHOWN = new Set(["ya", "y", "yes", "true", "1", "tampil"]);
const MAX_ID_LENGTH = 60;

/**
 * Isi kolom Status menjadi FaqStatus. Yang tidak dikenali (termasuk kosong atau salah ketik)
 * dianggap "Belum pasti": lebih aman meremehkan sebuah jawaban daripada membuatnya terlihat resmi.
 */
export function toFaqStatus(value: string): FaqStatus {
  const status = normalizeHeader(value);
  if (status === "resmi" || status === "official") return "official";
  if (status.startsWith("pengalaman") || status === "experience") return "experience";
  return "unconfirmed";
}

/** "2026-12-22", "22/12/2026", "22-12-2026", atau "22.12.2026" menjadi "2026-12-22". Selain itu teks apa adanya. */
export function toUpdated(value: string): string {
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : [];
  if (!year || !month || !day) return value;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const valid = date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1;
  return valid && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : value;
}

/** Pertanyaan menjadi id untuk link langsung, misalnya "Apakah batas bisa diperpanjang?" -> "apakah-batas-bisa-diperpanjang". */
export function toFaqId(question: string): string {
  const slug = question
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= MAX_ID_LENGTH) return slug || "pertanyaan";
  const cut = slug.slice(0, MAX_ID_LENGTH);
  return cut.slice(0, cut.lastIndexOf("-") > 20 ? cut.lastIndexOf("-") : MAX_ID_LENGTH);
}

/**
 * Seluruh CSV tab FAQ menjadi daftar pertanyaan, urut seperti di sheet.
 * - Baris tanpa pertanyaan atau tanpa jawaban dilewati.
 * - Bila ada kolom Tampil, hanya baris berisi "Ya" yang tampil (draf aman disimpan di sheet).
 * - Nomor HP di semua kolom disembunyikan.
 * Daftar kosong itu sah: artinya belum ada pertanyaan yang ditampilkan.
 */
export function csvToFaq(csv: string): FaqEntry[] {
  const [header = [], ...rows] = parseCsv(csv);
  const col = findColumns(header, COLUMNS, REQUIRED);
  const usedIds = new Set<string>();

  return rows.flatMap((row): FaqEntry[] => {
    const cell = (column: Column) => (col[column] === -1 ? "" : cleanCell(row[col[column]]));
    const text = (column: Column) => hidePhoneNumbers(cell(column).replace(/\s+/g, " "));

    const question = text("question");
    const answer = toAnswerBlocks(cell("answer"));
    if (!question || answer.length === 0) return [];
    if (col.visible !== -1 && !SHOWN.has(cell("visible").toLowerCase())) return [];

    // Pertanyaan yang mirip tetap punya link berbeda: -2, -3, dan seterusnya.
    const base = toFaqId(question);
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);

    return [
      {
        id,
        topic: text("topic") || DEFAULT_TOPIC,
        question,
        answer,
        status: toFaqStatus(cell("status")),
        source: text("source"),
        updated: toUpdated(text("updated")),
      },
    ];
  });
}
