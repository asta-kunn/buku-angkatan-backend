import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, STAGING } from "../../scripts/migrate.mjs";
import { createSession } from "../../src/server/account/sessions";
import { claimCode, claimMessage, codeInMessage } from "../../src/server/claims/claim-code";
import { readConfig } from "../../src/server/config";
import { fingerprintPhone } from "../../src/server/security/phone-fingerprint";
import { startServer, type RunningServer } from "../../src/server/start";
import type { Claim } from "../../src/shared/claim";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import { FAQ_URL, REFRESH_KEY, SHEET_URL, stubSheet } from "../worker/fakes";
import { APP_USER, connectAs, execAsAdmin, prepareStagingRoles, startTestDatabase } from "./test-database";

const SITE = "https://buku-angkatan.example";
const PHONE_KEY = "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter";
const APP_SECRET = "app-secret-meta-uji";
const VERIFY_TOKEN = "token-verifikasi-uji";
const BOT = "628999000111";
const WEBHOOK = "/api/webhooks/whatsapp";
const PHONE_2 = "6281234567890";
const PHONE_3 = "6281300000003";
const PHONE_SHARED = "6281300000009";
const SHEET = [
  "No,Full Name,Nickname,Group No,Whatsapp No",
  "1,,,,",
  "2,Contoh Dua,Dua,5,081234567890",
  "3,Contoh Tiga,,5,+62 813-0000-0003",
  "4,Contoh Empat,,5,081300000009",
  "5,Contoh Lima,,5,081300000009",
].join("\n");

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Client;
let cacheDir: string;
let server: RunningServer;

const start = async (overrides: Record<string, string> = {}) => {
  const config = readConfig({
    SITE_ORIGIN: SITE,
    CLIENT_IP_HEADER: "x-real-ip",
    CACHE_DIR: cacheDir,
    SHEET_CSV_URL: SHEET_URL,
    FAQ_CSV_URL: FAQ_URL,
    REFRESH_KEY,
    DATABASE_URL: database.url,
    PHONE_HMAC_KEY: PHONE_KEY,
    WHATSAPP_NUMBER: BOT,
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
    ...overrides,
  });
  server = await startServer({ ...config, port: 0 });
};

type CallOptions = { method?: string; headers?: Record<string, string>; body?: string };
const call = (path: string, { method = "GET", headers = {}, body }: CallOptions = {}) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port: server.port, path, method, headers, agent: false }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on("error", reject);
    req.end(body);
  });

/** Akun yang sudah masuk lewat Google. Mengembalikan cookie sesinya. */
async function signedIn(name: string): Promise<string> {
  const { rows } = await app.query("INSERT INTO users (google_sub, email) VALUES ($1, $2) RETURNING id::text", [
    name,
    `${name}@example.com`,
  ]);
  return `__Host-akun=${await createSession(app, rows[0].id)}`;
}
const claimOf = (body: string) => (JSON.parse(body) as { claim: Claim | null }).claim;
const getClaim = async (cookie: string) => claimOf((await call("/api/claims", { headers: { Cookie: cookie } })).body);
async function startClaim(cookie: string) {
  const answer = await call("/api/claims", { method: "POST", headers: { Cookie: cookie, Origin: SITE } });
  expect(answer.status).toBe(200);
  const claim = claimOf(answer.body);
  if (claim?.status !== "pending") throw new Error(`Kode tidak dibuat: ${answer.body}`);
  return claim;
}

const sign = (body: string, secret = APP_SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const payload = (...messages: object[]) => JSON.stringify({ entry: [{ changes: [{ value: { messages } }] }] });
const textMessage = (from: string | undefined, body: string) => ({ from, type: "text", text: { body } });
const deliver = (body: string, signature = sign(body)) =>
  call(WEBHOOK, { method: "POST", headers: { "X-Hub-Signature-256": signature }, body });
const send = async (from: string | undefined, text: string) =>
  expect((await deliver(payload(textMessage(from, text)))).status).toBe(200);

const rows = async (sql: string) => (await app.query(sql)).rows;

beforeAll(async () => {
  database = await startTestDatabase();
  await prepareStagingRoles(database.pglite);
  const owner = await connectAs(database.url, STAGING.owner);
  await migrate(owner, STAGING);
  await owner.end();
  app = await connectAs(database.url, APP_USER);
}, 60_000);
afterAll(async () => {
  await app?.end();
  await database?.stop();
});
beforeEach(async () => {
  resetSheetCachesForTests();
  vi.spyOn(console, "error").mockImplementation(() => {});
  stubSheet("ok", SHEET);
  await execAsAdmin(database.pglite, "TRUNCATE audit_logs, users RESTART IDENTITY CASCADE");
  cacheDir = await mkdtemp(join(tmpdir(), "buku-angkatan-klaim-"));
  await start();
});
afterEach(async () => {
  await server.stop();
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("kode verifikasi", () => {
  it("pesan yang dibuat selalu terbaca lagi, walau huruf dan pemisahnya berubah", () => {
    for (let i = 0; i < 200; i++) {
      const code = claimCode(`klaim-${i}`, PHONE_KEY);
      expect(codeInMessage(claimMessage(code))).toBe(code);
      expect(codeInMessage(`halo, ${claimMessage(code).toLowerCase().replace("-", " ")} ya`)).toBe(code);
    }
    expect(claimCode("klaim-1", PHONE_KEY)).not.toBe(claimCode("klaim-1", PHONE_KEY + "x"));
  });

  it.each(["halo", "VERIF", "VERIF 123", "VERIFIKASI ABCDEFGH"])("%s bukan kode", (text) => {
    expect(codeInMessage(text)).toBeNull();
  });
});

describe("/api/claims", () => {
  it("memberi kode, tautan ke bot, dan masa berlaku 10 menit", async () => {
    const cookie = await signedIn("a");
    expect(await getClaim(cookie)).toBeNull();
    const claim = await startClaim(cookie);
    expect(claim.message).toMatch(/^VERIF [2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(claim.whatsappUrl).toBe(`https://wa.me/${BOT}?text=${encodeURIComponent(claim.message)}`);
    const minutes = (Date.parse(claim.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10.1);
  });

  it("halaman yang dimuat ulang mendapat kode yang sama, dan kodenya tidak tersimpan di database", async () => {
    const cookie = await signedIn("a");
    const claim = await startClaim(cookie);
    expect(await startClaim(cookie)).toEqual(claim);
    expect(await getClaim(cookie)).toEqual(claim);
    const saved = JSON.stringify([await rows("SELECT * FROM member_claims"), await rows("SELECT * FROM audit_logs")]);
    expect(saved).not.toContain(claim.message.slice(6));
    expect(await rows("SELECT event FROM audit_logs")).toEqual([{ event: "claim.started" }]);
  });

  it("permintaan serentak tidak membuat dua klaim", async () => {
    const cookie = await signedIn("a");
    const claims = await Promise.all([1, 2, 3, 4].map(() => startClaim(cookie)));
    expect(new Set(claims.map((c) => c.message)).size).toBe(1);
  });

  it("tanpa login 401, dari situs lain 403, metode lain 405", async () => {
    const cookie = await signedIn("a");
    expect((await call("/api/claims")).status).toBe(401);
    expect((await call("/api/claims", { method: "POST", headers: { Origin: SITE } })).status).toBe(401);
    expect((await call("/api/claims", { method: "POST", headers: { Cookie: cookie } })).status).toBe(403);
    expect((await call("/api/claims", { method: "DELETE", headers: { Cookie: cookie } })).status).toBe(405);
  });

  it("bot belum diatur: 501, dan webhook tidak ada", async () => {
    await server.stop();
    await start({ WHATSAPP_NUMBER: "", WHATSAPP_APP_SECRET: "", WHATSAPP_VERIFY_TOKEN: "" });
    expect((await call("/api/claims")).status).toBe(501);
    expect((await deliver(payload())).status).toBe(404);
  });
});

describe("pesan WhatsApp yang sah", () => {
  it("nomor cocok: akun terhubung ke nomor punggung dan tercatat tanpa nomor lengkap", async () => {
    const cookie = await signedIn("a");
    await send(PHONE_2, (await startClaim(cookie)).message);
    expect(await getClaim(cookie)).toEqual({ status: "approved", memberNumber: "2" });
    const me = JSON.parse((await call("/api/me", { headers: { Cookie: cookie } })).body);
    expect(me.account.memberNumber).toBe("2");

    const { hmac } = fingerprintPhone(PHONE_2, PHONE_KEY);
    expect(await rows("SELECT member_phone_hmac FROM users")).toEqual([{ member_phone_hmac: hmac }]);
    const log = await rows(
      "SELECT event, member_number, phone_hmac, phone_last4, ip, request_id FROM audit_logs ORDER BY id",
    );
    expect(log[1]).toMatchObject({
      event: "claim.approved",
      member_number: "2",
      phone_hmac: hmac,
      phone_last4: "7890",
    });
    expect(log[1].ip).toBeNull();
    expect(log[1].request_id).toBe(log[0].request_id);
    const everything = JSON.stringify([
      log,
      await rows("SELECT * FROM users"),
      await rows("SELECT * FROM member_claims"),
    ]);
    expect(everything).not.toContain("81234567890");
  });

  it("nomor yang di sheet ditulis dengan tanda baca tetap cocok", async () => {
    const cookie = await signedIn("a");
    await send(PHONE_3, (await startClaim(cookie)).message);
    expect(await getClaim(cookie)).toMatchObject({ status: "approved", memberNumber: "3" });
  });

  it.each([
    ["tidak ada di sheet", "6281999999999", "tidak-cocok"],
    ["tertulis di dua orang", PHONE_SHARED, "ganda"],
    ["disembunyikan WhatsApp", undefined, "tersembunyi"],
  ])("nomor %s: ditolak dengan kode laporan, lalu bisa mencoba lagi", async (_name, from, reason) => {
    const cookie = await signedIn("a");
    const first = await startClaim(cookie);
    await send(from, first.message);
    const claim = await getClaim(cookie);
    expect(claim).toMatchObject({ status: "rejected", reason });
    const [log] = await rows("SELECT request_id FROM audit_logs WHERE event = 'claim.rejected'");
    const reported = (claim as { reportCode: string }).reportCode;
    expect(log.request_id.slice(0, 6).toUpperCase()).toBe(reported.replace("-", ""));

    const second = await startClaim(cookie);
    expect(second.message).not.toBe(first.message);
    await send(PHONE_2, second.message);
    expect(await getClaim(cookie)).toMatchObject({ status: "approved" });
  });

  it("nomor punggung yang sudah dipakai akun lain tidak ditimpa", async () => {
    const [first, second] = [await signedIn("a"), await signedIn("b")];
    await send(PHONE_2, (await startClaim(first)).message);
    await send(PHONE_2, (await startClaim(second)).message);
    expect(await getClaim(first)).toMatchObject({ status: "approved" });
    expect(await getClaim(second)).toMatchObject({ status: "rejected", reason: "dipakai" });
    expect(await rows("SELECT google_sub FROM users WHERE member_number = '2'")).toEqual([{ google_sub: "a" }]);
  });

  it("kode sekali pakai: kiriman ulang dari Meta tidak mengubah apa pun", async () => {
    const cookie = await signedIn("a");
    const { message } = await startClaim(cookie);
    await send("6281999999999", message);
    await send(PHONE_2, message);
    expect(await getClaim(cookie)).toMatchObject({ status: "rejected" });
    expect(await rows("SELECT 1 FROM audit_logs")).toHaveLength(2);
  });

  it("kode kedaluwarsa tidak berlaku", async () => {
    const cookie = await signedIn("a");
    const { message } = await startClaim(cookie);
    await app.query("UPDATE member_claims SET expires_at = now() - interval '1 second'");
    await send(PHONE_2, message);
    expect(await getClaim(cookie)).toEqual({ status: "expired" });
    expect((await startClaim(cookie)).message).not.toBe(message);
  });

  it("akun yang diblokir setelah meminta kode tidak bisa terverifikasi", async () => {
    const { message } = await startClaim(await signedIn("a"));
    await app.query("UPDATE users SET blocked_at = now()");
    await send(PHONE_2, message);
    expect(await rows("SELECT member_number FROM users")).toEqual([{ member_number: null }]);
  });

  it("akun yang dilepas pengelola bisa verifikasi ulang", async () => {
    const cookie = await signedIn("a");
    await send(PHONE_2, (await startClaim(cookie)).message);
    await app.query("UPDATE users SET member_number = NULL, verified_at = NULL");
    expect(await getClaim(cookie)).toBeNull();
    await startClaim(cookie);
  });

  it("sheet belum bisa dibaca: 500 supaya Meta mengirim ulang, dan kodenya tetap berlaku", async () => {
    stubSheet("failing");
    const cookie = await signedIn("a");
    const { message } = await startClaim(cookie);
    expect((await deliver(payload(textMessage(PHONE_2, message)))).status).toBe(500);
    expect(await getClaim(cookie)).toMatchObject({ status: "pending" });
    stubSheet("ok", SHEET);
    await send(PHONE_2, message);
    expect(await getClaim(cookie)).toMatchObject({ status: "approved" });
  });

  it("pesan lain, status kiriman, dan isi yang aneh diabaikan", async () => {
    for (const body of [
      payload(textMessage(PHONE_2, "halo"), { from: PHONE_2, type: "image" }, { type: "text" }),
      JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ status: "read" }] } }] }] }),
      "{}",
      "null",
    ]) {
      expect((await deliver(body)).status, body).toBe(200);
    }
  });
});

describe("webhook hanya menerima Meta", () => {
  it("tanda tangan salah, kosong, atau untuk isi lain ditolak tanpa mengubah klaim", async () => {
    const cookie = await signedIn("a");
    const body = payload(textMessage(PHONE_2, (await startClaim(cookie)).message));
    for (const signature of ["", "sha256=", sign(body, "secret-lain"), sign(body + " "), sign(body).slice(7)]) {
      expect((await deliver(body, signature)).status, signature).toBe(401);
    }
    expect(await getClaim(cookie)).toMatchObject({ status: "pending" });
  });

  it("pendaftaran alamat: hanya token yang benar yang dijawab", async () => {
    const query = (token: string) => `${WEBHOOK}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`;
    expect(await call(query(VERIFY_TOKEN))).toEqual({ status: 200, body: "12345" });
    expect((await call(query("salah"))).status).toBe(403);
    expect((await call(WEBHOOK)).status).toBe(403);
  });
});
