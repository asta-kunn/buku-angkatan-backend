import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryResponse } from "../../src/shared/directory";
import type { FaqResponse } from "../../src/shared/faq";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import worker from "../../src/worker/index";
import {
  createCtx,
  createEnv,
  FAQ_CSV,
  FAQ_URL,
  putsTo,
  REFRESH_KEY,
  requestsTo,
  SHEET_URL,
  stubSheets,
  type SheetStub,
} from "./fakes";

async function call(env: Env, path: string, init?: RequestInit) {
  const { ctx, settle } = createCtx();
  const request = new Request("https://buku-angkatan.example" + path, init) as Parameters<typeof worker.fetch>[0];
  const response = await worker.fetch(request, env, ctx);
  await settle();
  return response;
}

beforeEach(() => {
  resetSheetCachesForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T03:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GET /api/faq", () => {
  it("membaca tab FAQ saja, menyimpan di kunci KV sendiri, dan hanya menampilkan baris Tampil = Ya", async () => {
    const fetchSheet = stubSheets();
    const { env, kv } = createEnv();
    const response = await call(env, "/api/faq");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await response.json()) as FaqResponse;
    expect(body.fetchedAt).toBe("2026-12-22T03:00:00.000Z");
    expect(body.entries).toEqual([
      {
        id: "apakah-berkas-boleh-menyusul",
        topic: "Berkas",
        question: "Apakah berkas boleh menyusul?",
        answer: [
          { kind: "paragraph", content: [{ text: "Boleh, asal ada tanggal pasti." }] },
          { kind: "list", items: [[{ text: "bukti resign" }]] },
        ],
        status: "experience",
        source: "",
        updated: "",
      },
    ]);
    expect(requestsTo(fetchSheet, FAQ_URL)).toBe(1);
    expect(requestsTo(fetchSheet, SHEET_URL)).toBe(0);
    expect(putsTo(kv, "faq:v1")).toBe(1);
    expect(putsTo(kv, "directory:v1")).toBe(0);
  });

  it("tab FAQ tanpa baris yang ditampilkan itu sah: daftar kosong, bukan galat", async () => {
    stubSheets({ faq: { csv: "Pertanyaan,Jawaban,Tampil\nDraf,Belum dicek,Tidak" } });
    const { env } = createEnv();
    const response = await call(env, "/api/faq");
    expect(response.status).toBe(200);
    expect(((await response.json()) as FaqResponse).entries).toEqual([]);
  });

  it.each<[string, SheetStub]>([
    ["gagal", { mode: "failing" }],
    ["tertutup", { mode: "private" }],
    ["tab salah (tanpa kolom Pertanyaan dan Jawaban)", { csv: "No,Full Name\n1,Budi" }],
  ])("cache kosong dan sheet %s: 503 tanpa membocorkan alamat sheet", async (_, faq) => {
    stubSheets({ faq });
    const { env, kv } = createEnv();
    const response = await call(env, "/api/faq");
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: "FAQ belum bisa dimuat dari Google Sheets." });
    expect(text).not.toContain("RAHASIA");
    expect(kv.put).not.toHaveBeenCalled();
  });

  it("cache tua dan sheet gagal: data FAQ lama tetap dijawab", async () => {
    let mode: "ok" | "failing" = "ok";
    stubSheets({ faq: { mode: () => mode } });
    const { env } = createEnv();
    await call(env, "/api/faq");
    vi.advanceTimersByTime(61_000);
    mode = "failing";
    const response = await call(env, "/api/faq");
    expect(response.status).toBe(200);
    expect(((await response.json()) as FaqResponse).entries).toHaveLength(1);
  });

  it("isi tidak berubah: KV tidak ditulis ulang dan jawaban 304 tetap berlaku", async () => {
    stubSheets();
    const { env, kv } = createEnv();
    const etag = (await call(env, "/api/faq")).headers.get("etag")!;
    vi.advanceTimersByTime(61_000);
    await call(env, "/api/faq");
    expect(putsTo(kv, "faq:v1")).toBe(1);
    const again = await call(env, "/api/faq", { headers: { "If-None-Match": etag } });
    expect(again.status).toBe(304);
  });

  it("hanya menerima GET", async () => {
    stubSheets();
    const { env } = createEnv();
    const response = await call(env, "/api/faq", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
  });

  it("FAQ_CSV_URL belum diatur: 503, data angkatan tidak terpengaruh", async () => {
    stubSheets();
    const { env } = createEnv({ FAQ_CSV_URL: "" });
    expect((await call(env, "/api/faq")).status).toBe(503);
    expect((await call(env, "/api/members")).status).toBe(200);
  });
});

describe("GET /segarkan dengan dua tab", () => {
  it("membaca kedua tab dan melaporkan hasilnya per tab", async () => {
    const fetchSheet = stubSheets();
    const { env } = createEnv();
    const response = await call(env, `/segarkan?kunci=${REFRESH_KEY}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      "Teman Angkatan: berhasil, 2 dari 3 nomor terisi.\n" +
        "FAQ: berhasil, 1 pertanyaan tampil.\n" +
        "Data baru sudah dipakai. Halaman yang sedang terbuka ikut berubah dalam 1 menit, atau tekan Muat ulang.",
    );
    expect(requestsTo(fetchSheet, SHEET_URL)).toBe(1);
    expect(requestsTo(fetchSheet, FAQ_URL)).toBe(1);
  });

  it("tab FAQ gagal: 502, data angkatan tetap diperbarui, FAQ lama tetap dipakai", async () => {
    let faqCsv = FAQ_CSV;
    let membersCsv = "No,Full Name\n1,Lama";
    stubSheets({ members: { csv: () => membersCsv }, faq: { csv: () => faqCsv } });
    const { env } = createEnv();
    await call(env, `/segarkan?kunci=${REFRESH_KEY}`);

    membersCsv = "No,Full Name\n1,Baru";
    faqCsv = "Topik,Isi\nx,y";
    const response = await call(env, `/segarkan?kunci=${REFRESH_KEY}`);
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toContain("Teman Angkatan: berhasil, 1 dari 1 nomor terisi.");
    expect(text).toContain(
      'FAQ: gagal. Kolom wajib tidak ditemukan di baris judul sheet: "Pertanyaan", "Jawaban". Data lama tetap dipakai.',
    );
    expect(text).toContain("Perbaiki sheet yang gagal, lalu buka link ini lagi.");
    expect(text).not.toContain("RAHASIA");

    const members = (await (await call(env, "/api/members")).json()) as DirectoryResponse;
    expect(members.members[0]!.fullName).toBe("Baru");
    const faq = (await (await call(env, "/api/faq")).json()) as FaqResponse;
    expect(faq.entries).toHaveLength(1);
  });
});
