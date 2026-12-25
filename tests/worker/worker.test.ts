import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryResponse } from "../../src/shared/directory";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import worker from "../../src/worker/index";
import { createCtx, createEnv, REFRESH_KEY, SHEET_CSV, SHEET_URL, putsTo, stubSheet, stubSheets } from "./fakes";

const BASE = "https://buku-angkatan.example";

async function call(env: Env, path: string, init?: RequestInit) {
  const { ctx, settle } = createCtx();
  // Di Cloudflare, Request membawa data lokasi (cf); di tes tidak ada, jadi tipenya disesuaikan.
  const request = new Request(BASE + path, init) as Parameters<typeof worker.fetch>[0];
  const response = await worker.fetch(request, env, ctx);
  await settle();
  return response;
}

beforeEach(() => {
  resetSheetCachesForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T07:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GET /api/members", () => {
  it("cache kosong: membaca sheet, menyimpan, lalu menjawab data yang sudah dirapikan (publik: tanpa WhatsApp)", async () => {
    const fetchSheet = stubSheet("ok");
    const { env, kv } = createEnv();
    const response = await call(env, "/api/members");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await response.json()) as DirectoryResponse;
    expect(body.access).toBe("publik");
    expect(body.fetchedAt).toBe("2026-12-21T07:00:00.000Z");
    expect(body.members.map((m) => m.number)).toEqual(["1", "2", "3"]);
    expect(body.members[1]!.links).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/081234567890|6281234567890|wa\.me|whatsapp/);
    expect(fetchSheet).toHaveBeenCalledTimes(1);
    expect(kv.put).toHaveBeenCalledTimes(1);
  });

  it("cache masih segar: sheet tidak dibaca lagi", async () => {
    const fetchSheet = stubSheet("ok");
    const { env } = createEnv();
    await call(env, "/api/members");
    vi.advanceTimersByTime(59_000);
    expect((await call(env, "/api/members")).status).toBe(200);
    expect(fetchSheet).toHaveBeenCalledTimes(1);
  });

  it("cache sudah tua: data lama dijawab dulu, sheet dibaca ulang di belakang layar", async () => {
    let mode: "ok" | "failing" = "ok";
    const fetchSheet = stubSheet(() => mode);
    const { env, kv } = createEnv();
    await call(env, "/api/members");

    vi.advanceTimersByTime(61_000);
    mode = "failing";
    const stale = await call(env, "/api/members");
    expect(stale.status).toBe(200);
    expect(((await stale.json()) as DirectoryResponse).fetchedAt).toBe("2026-12-21T07:00:00.000Z");
    expect(fetchSheet).toHaveBeenCalledTimes(2);
    expect(kv.put).toHaveBeenCalledTimes(1);

    // Sheet yang gagal pun tidak dicek lagi sebelum 1 menit, supaya sheet yang error tidak dibanjiri.
    mode = "ok";
    await call(env, "/api/members");
    expect(fetchSheet).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    await call(env, "/api/members");
    expect(fetchSheet).toHaveBeenCalledTimes(3);
  });

  it("isi sheet sama: KV tidak ditulis, waktu data tetap waktu terakhir berubah, sheet tidak dicek lagi sebelum 1 menit", async () => {
    const fetchSheet = stubSheet("ok");
    const { env, kv } = createEnv();
    await call(env, "/api/members");
    vi.advanceTimersByTime(61_000);
    await call(env, "/api/members"); // memicu pengecekan di belakang layar, isinya sama
    expect(fetchSheet).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(30_000);
    const body = (await (await call(env, "/api/members")).json()) as DirectoryResponse;
    expect(body.fetchedAt).toBe("2026-12-21T07:00:00.000Z");
    expect(fetchSheet).toHaveBeenCalledTimes(2);
    expect(kv.put).toHaveBeenCalledTimes(1);
  });

  it("isi sheet berubah: KV ditulis ulang dan pengunjung berikutnya mendapat data baru", async () => {
    let csv = SHEET_CSV;
    stubSheets({ members: { csv: () => csv } });
    const { env, kv } = createEnv();
    await call(env, "/api/members");

    csv = SHEET_CSV.replace("1,,,,", "1,Contoh Baru,Baru,5,");
    vi.advanceTimersByTime(61_000);
    await call(env, "/api/members");
    expect(kv.put).toHaveBeenCalledTimes(2);
    const body = (await (await call(env, "/api/members")).json()) as DirectoryResponse;
    expect(body.members[0]!.fullName).toBe("Contoh Baru");
    expect(body.fetchedAt).toBe("2026-12-21T07:01:01.000Z");
  });

  it.each(["failing", "private", "empty"] as const)(
    "cache kosong dan sheet %s: 503 tanpa membocorkan alamat sheet",
    async (mode) => {
      stubSheet(mode);
      const { env, kv } = createEnv();
      const response = await call(env, "/api/members");
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ error: "Data belum bisa dimuat dari Google Sheets." });
      expect(text).not.toContain("RAHASIA");
      expect(kv.put).not.toHaveBeenCalled();
    },
  );

  it("menjawab 304 bila data di browser masih sama", async () => {
    stubSheet("ok");
    const { env } = createEnv();
    const first = await call(env, "/api/members");
    const etag = first.headers.get("etag")!;
    const second = await call(env, "/api/members", { headers: { "If-None-Match": etag } });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
  });

  it("hanya menerima GET", async () => {
    stubSheet("ok");
    const { env } = createEnv();
    const response = await call(env, "/api/members", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
  });
});

describe("GET /segarkan", () => {
  it.each(["", "?kunci=", "?kunci=salah", `?kunci=${REFRESH_KEY}x`])(
    "kunci salah %j dijawab 404 tanpa membaca sheet",
    async (query) => {
      const fetchSheet = stubSheet("ok");
      const { env } = createEnv();
      const response = await call(env, "/segarkan" + query);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Tidak ada");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(fetchSheet).not.toHaveBeenCalled();
    },
  );

  it("menolak semua kunci bila REFRESH_KEY belum diatur", async () => {
    stubSheet("ok");
    const { env } = createEnv({ REFRESH_KEY: "" });
    expect((await call(env, "/segarkan?kunci=")).status).toBe(404);
  });

  it("kunci benar: membaca sheet sekarang dan pengunjung berikutnya langsung mendapat data baru", async () => {
    let csv = SHEET_CSV;
    stubSheets({ members: { csv: () => csv } });
    const { env, kv } = createEnv();
    await call(env, "/api/members");
    vi.advanceTimersByTime(10_000);

    // Isi sama: berhasil, tetapi KV tidak ditulis dan waktu "terakhir berubah" tetap.
    expect(await (await call(env, `/segarkan?kunci=${REFRESH_KEY}`)).text()).toContain(
      "Teman Angkatan: berhasil, 2 dari 3",
    );
    expect(putsTo(kv, "directory:v1")).toBe(1);

    csv = SHEET_CSV.replace("1,,,,", "1,Contoh Baru,Baru,5,");
    const response = await call(env, `/segarkan?kunci=${REFRESH_KEY}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("Teman Angkatan: berhasil, 3 dari 3 nomor terisi.");
    const body = (await (await call(env, "/api/members")).json()) as DirectoryResponse;
    expect(body.members[0]!.fullName).toBe("Contoh Baru");
    expect(body.fetchedAt).toBe("2026-12-21T07:00:10.000Z");
  });

  it("sheet gagal: 502 dan data lama tetap dipakai", async () => {
    let mode: "ok" | "private" = "ok";
    stubSheet(() => mode);
    const { env } = createEnv();
    await call(env, "/api/members");
    mode = "private";

    const response = await call(env, `/segarkan?kunci=${REFRESH_KEY}`);
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toContain("Teman Angkatan: gagal. Sheet tidak bisa dibaca. Data lama tetap dipakai.");
    expect(text).toContain("FAQ: berhasil, 1 pertanyaan tampil.");
    expect((await call(env, "/api/members")).status).toBe(200);
  });

  it("kolom wajib hilang: pesan menyebut kolomnya, data lama tetap dipakai", async () => {
    let csv = "No,Full Name\n1,Budi";
    stubSheets({ members: { csv: () => csv } });
    const { env } = createEnv();
    await call(env, "/api/members");
    csv = "Nomor,Nama\n1,Budi";

    const response = await call(env, `/segarkan?kunci=${REFRESH_KEY}`);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Kolom wajib tidak ditemukan di baris judul sheet: "No", "Full Name".');
    const body = (await (await call(env, "/api/members")).json()) as DirectoryResponse;
    expect(body.members[0]!.fullName).toBe("Budi");
  });

  it("hanya menerima GET", async () => {
    stubSheet("ok");
    const { env } = createEnv();
    expect((await call(env, `/segarkan?kunci=${REFRESH_KEY}`, { method: "POST" })).status).toBe(405);
  });
});

describe("alamat lain yang sampai ke Worker", () => {
  it("dijawab 404", async () => {
    const { env } = createEnv();
    const response = await call(env, "/api/lainnya");
    expect(response.status).toBe(404);
  });
  it("alamat sheet tidak pernah muncul di jawaban mana pun", async () => {
    stubSheet("ok");
    const { env } = createEnv();
    for (const path of ["/api/members", `/segarkan?kunci=${REFRESH_KEY}`, "/segarkan", "/api/x"]) {
      expect(await (await call(env, path)).text()).not.toContain(SHEET_URL);
    }
  });
});
