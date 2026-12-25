import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerToText } from "../../src/shared/faq";
import { HIDDEN_PHONE, hidePhoneNumbers, toAnswerBlocks, toInlines } from "../../src/worker/faq/answer-text";
import { csvToFaq, toFaqId, toFaqStatus, toUpdated } from "../../src/worker/faq/to-faq";
import { SheetFormatError } from "../../src/worker/sheet/columns";

const fixture = readFileSync(new URL("../fixtures/faq.csv", import.meta.url), "utf8");

describe("csvToFaq", () => {
  const entries = csvToFaq(fixture);

  it("mengikuti urutan sheet dan hanya menampilkan baris Tampil = Ya", () => {
    expect(entries.map((e) => e.question)).toEqual([
      "Paklaring saya belum keluar saat pemberkasan. Bagaimana?",
      "Apakah surat keterangan berkop perusahaan bisa menggantikan paklaring?",
      "Ke mana menanyakan kendala berkas?",
      "Apakah surat keterangan berkop perusahaan bisa menggantikan paklaring?",
      "Kapan pengumuman tahap berikutnya?",
      "Isian jahil",
    ]);
    expect(entries.some((e) => e.question.includes("Draf"))).toBe(false);
  });

  it("topik kosong menjadi Lainnya, status dan tanggal dibaca", () => {
    expect(entries[0]).toMatchObject({ topic: "Paklaring", status: "experience", updated: "2026-12-22" });
    expect(entries[1]).toMatchObject({ status: "unconfirmed", updated: "2026-12-21" });
    expect(entries[4]).toMatchObject({ topic: "Lainnya", status: "official", source: "Email panitia" });
  });

  it("pertanyaan kembar tetap punya link berbeda", () => {
    expect(entries[1]!.id).toBe("apakah-surat-keterangan-berkop-perusahaan-bisa-menggantikan");
    expect(entries[3]!.id).toBe("apakah-surat-keterangan-berkop-perusahaan-bisa-menggantikan-2");
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it("nomor HP di kolom mana pun disembunyikan", () => {
    const all = JSON.stringify(entries);
    expect(all).not.toMatch(/0812|895|wa\.me/);
    expect(answerToText(entries[2]!.answer)).toContain(`Hubungi ${HIDDEN_PHONE} bila mendesak.`);
    expect(entries[2]!.source).toBe(`Grup, ${HIDDEN_PHONE}`);
  });

  it("isian jahil tidak pernah menghasilkan tautan selain https dan mailto", () => {
    const hrefs = entries.flatMap((e) =>
      e.answer.flatMap((b) => (b.kind === "paragraph" ? [b.content] : b.items)).flat(),
    );
    for (const part of hrefs.filter((p) => p.href)) {
      expect(part.href).toMatch(/^(https:\/\/[^\s]+|mailto:[^\s]+)$/);
      expect(part.href!.startsWith("mailto:") ? part.href!.slice(7) : part.href).toBe(
        part.href!.startsWith("mailto:") ? part.text : new URL(part.text).href,
      );
    }
    const text = answerToText(entries[5]!.answer);
    expect(text).toContain("<script>alert(1)</script>");
    expect(text).toContain("javascript:alert(1)");
  });

  it("tanpa kolom Tampil, semua baris yang berisi ditampilkan", () => {
    expect(csvToFaq("Pertanyaan,Jawaban\nA?,Ya.\n,tanpa pertanyaan\nB?,").map((e) => e.question)).toEqual(["A?"]);
  });

  it("kolom wajib hilang: galat dengan judul kolom seperti di sheet", () => {
    expect(() => csvToFaq("Topik,Isi\nx,y")).toThrow(SheetFormatError);
    expect(() => csvToFaq("Topik,Isi\nx,y")).toThrow('"Pertanyaan", "Jawaban"');
    expect(() => csvToFaq("")).toThrow(SheetFormatError);
  });

  it("judul kolom dikenali tanpa peduli huruf besar, spasi, dan urutan", () => {
    const [entry] = csvToFaq(" JAWABAN ,pertanyaan,TAMPIL\nIsi.,Tanya?,ya");
    expect(entry).toMatchObject({ question: "Tanya?", answer: [{ kind: "paragraph", content: [{ text: "Isi." }] }] });
  });
});

describe("toFaqStatus", () => {
  it.each([
    ["Resmi", "official"],
    [" resmi ", "official"],
    ["Pengalaman angkatan", "experience"],
    ["pengalaman", "experience"],
    ["Belum pasti", "unconfirmed"],
    ["", "unconfirmed"],
    ["Resmii", "unconfirmed"],
  ] as const)("%j -> %s", (value, status) => expect(toFaqStatus(value)).toBe(status));
});

describe("toUpdated", () => {
  it.each([
    ["2026-12-22", "2026-12-22"],
    ["22/12/2026", "2026-12-22"],
    ["1-2-2027", "2027-02-01"],
    ["22.12.2026", "2026-12-22"],
    ["31/02/2026", "31/02/2026"],
    ["minggu lalu", "minggu lalu"],
    ["", ""],
  ])("%j -> %j", (value, expected) => expect(toUpdated(value)).toBe(expected));
});

describe("toFaqId", () => {
  it("huruf kecil, angka, dan tanda hubung saja", () => {
    expect(toFaqId("Apakah batas pemberkasan bisa diperpanjang?")).toBe("apakah-batas-pemberkasan-bisa-diperpanjang");
    expect(toFaqId("Café & résumé: 2026?")).toBe("cafe-resume-2026");
    expect(toFaqId("???")).toBe("pertanyaan");
  });
  it("dipotong di batas kata, paling panjang 60 huruf", () => {
    const id = toFaqId("kata ".repeat(40));
    expect(id.length).toBeLessThanOrEqual(60);
    expect(id.endsWith("-")).toBe(false);
  });
});

describe("hidePhoneNumbers", () => {
  it.each([
    "0812-3456-7890",
    "0812 3456 7890",
    "081234567890",
    "+62 812 3456 7890",
    "+62 895-0000-11111",
    "62812.3456.7890",
    "https://wa.me/6281234567890",
    "wa.me/6281234567890?text=halo",
  ])("menyembunyikan %j", (phone) =>
    expect(hidePhoneNumbers(`Hubungi ${phone} ya`)).toBe(`Hubungi ${HIDDEN_PHONE} ya`),
  );

  it.each(["Rayhan (+34)", "Tahun 2026", "Nomor peserta 12345678", "Rp 1.500.000", "NIK 6201234567890123"])(
    "membiarkan %j",
    (text) => expect(hidePhoneNumbers(text)).toBe(text),
  );
});

describe("toInlines dan toAnswerBlocks", () => {
  it("email menjadi mailto, https menjadi tautan, tanda baca di ujung tidak ikut", () => {
    expect(toInlines("Kirim ke rekrutmen@contoh.go.id. Info: https://contoh.go.id/karier).")).toEqual([
      { text: "Kirim ke " },
      { text: "rekrutmen@contoh.go.id", href: "mailto:rekrutmen@contoh.go.id" },
      { text: ". Info: " },
      { text: "https://contoh.go.id/karier", href: "https://contoh.go.id/karier" },
      { text: ")." },
    ]);
  });

  it.each([
    "http://contoh.go.id",
    "javascript:alert(1)",
    "data:text/html,x",
    "https://user:pw@contoh.go.id",
    "https://localhost",
  ])("%j tidak menjadi tautan", (text) => expect(toInlines(`lihat ${text}`).every((p) => !p.href)).toBe(true));

  it("baris menjadi paragraf, baris berawalan - atau • menjadi satu daftar", () => {
    expect(toAnswerBlocks("Satu.\n\n- a\n• b\nDua.\n* c")).toEqual([
      { kind: "paragraph", content: [{ text: "Satu." }] },
      { kind: "list", items: [[{ text: "a" }], [{ text: "b" }]] },
      { kind: "paragraph", content: [{ text: "Dua." }] },
      { kind: "list", items: [[{ text: "c" }]] },
    ]);
  });

  it("jawaban kosong tidak menghasilkan apa-apa", () => {
    expect(toAnswerBlocks(" \n \n")).toEqual([]);
  });
});
