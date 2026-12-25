import { mkdtemp, rm } from "node:fs/promises";
import { Agent, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BODY_BYTES } from "../../src/server/app";
import { readConfig } from "../../src/server/config";
import { startServer, type RunningServer } from "../../src/server/start";
import type { DirectoryResponse } from "../../src/shared/directory";
import type { FaqResponse } from "../../src/shared/faq";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import {
  ADMIN_PASSWORD,
  FAQ_URL,
  REFRESH_KEY,
  requestsTo,
  SESSION_SECRET,
  SHEET_CSV,
  SHEET_URL,
  stubSheet,
  stubSheets,
} from "../worker/fakes";
import { startTestDatabase } from "./test-database";

// Server sungguhan di port acak, dipanggil lewat HTTP biasa seperti dari proxy (Caddy).
const SITE = "https://buku-angkatan.example";
const IP_HEADER = "x-real-ip";

let cacheDir: string;
let server: RunningServer;

const start = async (stopTimeoutMs?: number, overrides: Record<string, string> = {}) => {
  const config = readConfig({
    SITE_ORIGIN: SITE,
    CLIENT_IP_HEADER: IP_HEADER,
    CACHE_DIR: cacheDir,
    SHEET_CSV_URL: SHEET_URL,
    FAQ_CSV_URL: FAQ_URL,
    REFRESH_KEY,
    ADMIN_PASSWORD,
    SESSION_SECRET,
    // Port 1 tidak pernah dipakai: semua tes di berkas ini berjalan dengan database mati.
    DATABASE_URL: "postgresql://uji:RAHASIA@127.0.0.1:1/uji",
    PHONE_HMAC_KEY: "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter",
    ...overrides,
  });
  server = await startServer({ ...config, port: 0 }, stopTimeoutMs);
};

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };
type CallOptions = { method?: string; headers?: Record<string, string>; body?: string; agent?: Agent };

/** node:http, bukan fetch: fetch sedang diganti sheet tiruan, dan di sini header Host bisa dipalsukan. */
const call = (path: string, { method = "GET", headers = {}, body, agent }: CallOptions = {}) =>
  new Promise<Answer>((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port: server.port, path, method, headers, agent: agent ?? false },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });

const login = (password: string, headers: Record<string, string> = {}) =>
  call("/api/masuk", {
    method: "POST",
    headers: { Origin: SITE, "Content-Type": "application/json", [IP_HEADER]: "203.0.113.7", ...headers },
    body: JSON.stringify({ password }),
  });

const setCookie = (answer: Answer) => answer.headers["set-cookie"]?.[0] ?? "";
const members = async (headers: Record<string, string> = {}) =>
  JSON.parse((await call("/api/members", { headers })).body) as DirectoryResponse;

beforeEach(async () => {
  resetSheetCachesForTests();
  vi.spyOn(console, "error").mockImplementation(() => {});
  stubSheets();
  cacheDir = await mkdtemp(join(tmpdir(), "buku-angkatan-server-"));
  await start();
});
afterEach(async () => {
  await server.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("API yang sekarang lewat server Node", () => {
  it("/api/members untuk publik: data lengkap tanpa nomor WhatsApp, header keamanan ada", async () => {
    const answer = await call("/api/members");
    expect(answer.status).toBe(200);
    const body = JSON.parse(answer.body) as DirectoryResponse;
    expect(body.access).toBe("publik");
    expect(body.members).toHaveLength(3);
    expect(answer.body).not.toMatch(/wa\.me|whatsapp|81234567890/i);
    expect(answer.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(answer.headers["cache-control"]).toBe("private, no-cache");
  });

  it("/api/members dengan ETag yang sama: 304 tanpa isi", async () => {
    const { etag } = (await call("/api/members")).headers;
    const again = await call("/api/members", { headers: { "If-None-Match": etag! } });
    expect(again).toMatchObject({ status: 304, body: "" });
  });

  it("/api/faq hanya berisi pertanyaan yang ditampilkan", async () => {
    const answer = await call("/api/faq");
    expect(answer.status).toBe(200);
    expect((JSON.parse(answer.body) as FaqResponse).entries).toHaveLength(1);
  });

  it("/segarkan: kunci benar membaca ulang sheet, kunci salah 404", async () => {
    expect((await call("/segarkan?kunci=salah")).status).toBe(404);
    const answer = await call(`/segarkan?kunci=${REFRESH_KEY}`);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain("Teman Angkatan: berhasil, 2 dari 3 nomor terisi.");
  });

  it("alamat tak dikenal 404, metode salah 405", async () => {
    expect((await call("/api/tidak-ada")).status).toBe(404);
    expect((await call("//situs-lain.example/api/members")).status).toBe(404);
    expect((await call("/api/members", { method: "DELETE" })).status).toBe(405);
  });
});

describe("login pengelola di belakang proxy https", () => {
  it("masuk, melihat nomor WhatsApp, lalu keluar", async () => {
    const loggedIn = await login(ADMIN_PASSWORD);
    expect(loggedIn.status).toBe(204);
    expect(setCookie(loggedIn)).toMatch(/^__Host-sesi=v1\.\d+\.[\w-]+; .*Path=\/; HttpOnly; SameSite=Strict; Secure$/);

    const Cookie = setCookie(loggedIn).split(";")[0]!;
    const body = await members({ Cookie });
    expect(body.access).toBe("pengelola");
    expect(body.members[1]!.links).toEqual([{ kind: "whatsapp", url: "https://wa.me/6281234567890" }]);

    const loggedOut = await call("/api/keluar", { method: "POST", headers: { Origin: SITE, Cookie } });
    expect(loggedOut.status).toBe(204);
    expect(setCookie(loggedOut)).toMatch(/^__Host-sesi=; Max-Age=0;.*Secure$/);
  });

  it("origin lain ditolak, walau Host dan X-Forwarded-* dipalsukan supaya cocok", async () => {
    const attempts: Record<string, string>[] = [
      { Origin: "https://situs-lain.example" },
      { Origin: "http://buku-angkatan.example" },
      { Origin: "https://situs-lain.example", Host: "situs-lain.example", "X-Forwarded-Proto": "https" },
      { Origin: "http://situs-lain.example", Host: "situs-lain.example", "X-Forwarded-Host": "situs-lain.example" },
    ];
    for (const headers of attempts) {
      const answer = await login(ADMIN_PASSWORD, headers);
      expect(answer.status).toBe(403);
      expect(setCookie(answer)).toBe("");
      expect((await call("/api/keluar", { method: "POST", headers })).status).toBe(403);
    }
  });

  it("CF-Connecting-IP palsu dari luar diabaikan: tetap terkunci setelah 5 kali salah", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login("salah", { "CF-Connecting-IP": `198.51.100.${i}` })).status).toBe(401);
    }
    expect((await login(ADMIN_PASSWORD, { "CF-Connecting-IP": "198.51.100.99" })).status).toBe(429);
    // Pengunjung dengan IP lain menurut proxy tidak ikut terkunci.
    expect((await login(ADMIN_PASSWORD, { [IP_HEADER]: "198.51.100.1" })).status).toBe(204);
  });

  it("alamat palsu di depan daftar IP tidak mengakali batas", async () => {
    for (let i = 0; i < 5; i++) await login("salah", { [IP_HEADER]: `198.51.100.${i}, 203.0.113.7` });
    expect((await login(ADMIN_PASSWORD, { [IP_HEADER]: "198.51.100.99, 203.0.113.7" })).status).toBe(429);
  });

  it("20 percobaan serentak: hanya 5 yang diperiksa", async () => {
    const statuses = (await Promise.all(Array.from({ length: 20 }, () => login("salah")))).map((a) => a.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
  });
});

describe("cache di disk", () => {
  it("setelah dimulai ulang saat sheet mati, data terakhir tetap tampil", async () => {
    const before = await members();
    await server.stop();
    resetSheetCachesForTests();
    stubSheet("failing");
    await start();
    expect(await members()).toEqual(before);
  });

  it("hitungan salah sandi tetap berlaku setelah server dimulai ulang", async () => {
    for (let i = 0; i < 5; i++) await login("salah");
    await server.stop();
    await start();
    expect((await login(ADMIN_PASSWORD)).status).toBe(429);
  });

  it("sheet yang gagal di belakang layar tidak mengganggu jawaban", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await members();
    vi.advanceTimersByTime(61_000);
    const fetchMock = stubSheet("failing");
    expect((await members()).members).toHaveLength(3);
    await vi.waitFor(() => expect(requestsTo(fetchMock, SHEET_URL)).toBe(1));
    expect((await members()).members).toHaveLength(3);
  });

  it("cache kosong dan sheet mati: 503 dengan pesan umum", async () => {
    stubSheet("failing");
    const answer = await call("/api/members");
    expect(answer.status).toBe(503);
    expect(answer.body).not.toContain("RAHASIA");
  });
});

/** Postgres tiruan dinyalakan di dalam tes. Di laptop yang sibuk itu bisa lebih dari 5 detik, batas bawaan Vitest. */
const DATABASE_START_TIMEOUT_MS = 30_000;

describe("/api/status", () => {
  it(
    "database hidup: ok, tanpa rincian lain",
    async () => {
      const database = await startTestDatabase();
      await server.stop();
      await start(undefined, { DATABASE_URL: database.url });
      const answer = await call("/api/status");
      expect(answer).toMatchObject({ status: 200, body: '{"database":"ok"}' });
      expect(answer.headers["cache-control"]).toBe("no-store");
      await server.stop();
      await database.stop();
    },
    DATABASE_START_TIMEOUT_MS,
  );

  it("database mati: error tanpa rincian, dan API dari sheet tetap menjawab", async () => {
    expect(await call("/api/status")).toMatchObject({ status: 200, body: '{"database":"error"}' });
    expect((await members()).members).toHaveLength(3);
    expect((await call("/api/faq")).status).toBe(200);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("RAHASIA");
  });

  it(
    "database mati di tengah jalan: server tetap hidup dan menjawab error",
    async () => {
      const database = await startTestDatabase();
      await server.stop();
      await start(undefined, { DATABASE_URL: database.url });
      expect((await call("/api/status")).body).toBe('{"database":"ok"}');
      await database.stop();
      expect((await call("/api/status")).body).toBe('{"database":"error"}');
      expect((await members()).members).toHaveLength(3);
    },
    DATABASE_START_TIMEOUT_MS,
  );

  it("hanya menerima GET", async () => {
    expect((await call("/api/status", { method: "POST" })).status).toBe(405);
  });
});

describe("batas ukuran dan berhenti rapi", () => {
  const tooBig = JSON.stringify({ password: "x".repeat(MAX_BODY_BYTES) });

  it("isi permintaan terlalu besar: 413, dengan atau tanpa Content-Length", async () => {
    const headers = { Origin: SITE, "Content-Type": "application/json" };
    const known = { ...headers, "Content-Length": String(Buffer.byteLength(tooBig)) };
    expect((await call("/api/masuk", { method: "POST", headers: known, body: tooBig })).status).toBe(413);
    const chunked = { ...headers, "Transfer-Encoding": "chunked" };
    expect((await call("/api/masuk", { method: "POST", headers: chunked, body: tooBig })).status).toBe(413);
  });

  it("permintaan yang sedang berjalan diselesaikan, yang baru ditolak", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const fetchMock = vi.fn(async () => {
      await held;
      return new Response(SHEET_CSV, { headers: { "Content-Type": "text/csv" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const running = call("/api/members");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const stopped = server.stop();
    await expect(call("/api/faq")).rejects.toThrow();
    release();
    expect((await running).status).toBe(200);
    await stopped;
  });

  it("koneksi keep-alive dari proxy yang sedang menganggur tidak menahan server berhenti", async () => {
    const agent = new Agent({ keepAlive: true });
    await call("/api/members", { agent });
    const startedAt = performance.now();
    await server.stop();
    expect(performance.now() - startedAt).toBeLessThan(2_000);
    agent.destroy();
  });

  it("koneksi yang tidak pernah selesai diputus setelah batas waktu", async () => {
    await server.stop();
    await start(200);
    const socket = connect(server.port, "127.0.0.1");
    socket.on("error", () => {});
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write("POST /api/masuk HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nsetengah");
    const closed = new Promise((resolve) => socket.once("close", resolve));
    await server.stop();
    await closed;
  });
});
