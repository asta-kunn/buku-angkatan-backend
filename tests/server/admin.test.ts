import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, STAGING } from "../../scripts/migrate.mjs";
import { createSession } from "../../src/server/account/sessions";
import { recordAudit, type AuditEntry } from "../../src/server/audit/record-audit";
import { readConfig } from "../../src/server/config";
import { fingerprintPhone } from "../../src/server/security/phone-fingerprint";
import { startServer, type RunningServer } from "../../src/server/start";
import type { AdminAccount, HistoryResponse } from "../../src/shared/admin";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import { FAQ_URL, REFRESH_KEY, SHEET_URL, stubSheet } from "../worker/fakes";
import { APP_USER, connectAs, execAsAdmin, prepareStagingRoles, startTestDatabase } from "./test-database";

const SITE = "https://buku-angkatan.example";
const PHONE_KEY = "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter";
const SHEET = [
  "No,Full Name,Nickname,Group No,Whatsapp No",
  "2,Contoh Dua,Dua,5,081234567890",
  "3,Contoh Tiga,,5,",
  "4,,,,",
].join("\n");

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Client;
let cacheDir: string;
let server: RunningServer;
let admin: User;
const realFetch = globalThis.fetch;

type User = { cookie: string; id: string };
async function user(name: string, memberNumber: string | null = null, role = "user"): Promise<User> {
  const { rows } = await app.query(
    `INSERT INTO users (google_sub, email, role, member_number, verified_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END) RETURNING id::text`,
    [name, `${name}@example.com`, role, memberNumber],
  );
  return { id: rows[0].id, cookie: `__Host-akun=${await createSession(app, rows[0].id)}` };
}

const call = (path: string, who?: User, init: RequestInit = {}) =>
  realFetch(`http://127.0.0.1:${server.port}${path}`, {
    ...init,
    headers: { Origin: SITE, ...(who && { Cookie: who.cookie }), ...init.headers },
  });
const put = (path: string, body: unknown, who: User | undefined = admin, headers = {}) =>
  call(path, who, { method: "PUT", body: JSON.stringify(body), headers });
const link = (target: User, memberNumber: unknown) => put(`/api/admin/users/${target.id}/member`, { memberNumber });
const block = (target: User, blocked: unknown) => put(`/api/admin/users/${target.id}/blocked`, { blocked });
const errorOf = async (answer: Response) => [answer.status, ((await answer.json()) as { error: string }).error];
const accountOf = async (target: User) => {
  const { accounts } = (await (await call("/api/admin/users", admin)).json()) as { accounts: AdminAccount[] };
  return accounts.find(({ id }) => id === target.id)!;
};
const history = async (query = "") =>
  (await (await call(`/api/admin/audit?${query}`, admin)).json()) as HistoryResponse;
const eventsOf = async (query = "") => (await history(query)).records.map(({ event }) => event);
const log = (entry: Partial<AuditEntry> & Pick<AuditEntry, "event">) =>
  recordAudit(app, { outcome: "success", actor: { type: "system" }, ...entry });
const logs = async () =>
  (
    await app.query(
      `SELECT event, actor_type, actor_user_id::text AS actor, target_user_id::text AS target, member_number, detail
       FROM audit_logs ORDER BY id`,
    )
  ).rows;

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
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetSheetCachesForTests();
  stubSheet("ok", SHEET);
  await execAsAdmin(database.pglite, "TRUNCATE audit_logs, users RESTART IDENTITY CASCADE");
  cacheDir = await mkdtemp(join(tmpdir(), "buku-angkatan-pengelola-"));
  const config = readConfig({
    SITE_ORIGIN: SITE,
    CLIENT_IP_HEADER: "x-real-ip",
    CACHE_DIR: cacheDir,
    SHEET_CSV_URL: SHEET_URL,
    FAQ_CSV_URL: FAQ_URL,
    REFRESH_KEY,
    DATABASE_URL: database.url,
    PHONE_HMAC_KEY: PHONE_KEY,
  });
  server = await startServer({ ...config, port: 0 });
  admin = await user("pengelola", null, "admin");
});
afterEach(async () => {
  await server.stop();
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("siapa yang boleh", () => {
  it("pengunjung 401, akun biasa 403, juga yang sudah terverifikasi", async () => {
    const dua = await user("dua", "2");
    for (const path of ["/api/admin/users", "/api/admin/audit"]) {
      expect((await call(path)).status).toBe(401);
      expect(await errorOf(await call(path, dua))).toEqual([403, "Khusus pengelola."]);
    }
    const path = `/api/admin/users/${dua.id}`;
    expect((await put(`${path}/member`, { memberNumber: null }, dua)).status).toBe(403);
    expect((await put(`${path}/blocked`, { blocked: true }, dua)).status).toBe(403);
    expect((await accountOf(dua)).memberNumber).toBe("2");
    expect(await logs()).toEqual([]);
  });

  it("peran yang dicabut langsung berlaku", async () => {
    await app.query("UPDATE users SET role = 'user' WHERE id = $1", [admin.id]);
    expect((await call("/api/admin/users", admin)).status).toBe(403);
  });

  it("mengubah dari situs lain ditolak", async () => {
    const dua = await user("dua", "2");
    const headers = { Origin: "https://situs-lain.example" };
    expect((await put(`/api/admin/users/${dua.id}/member`, { memberNumber: null }, admin, headers)).status).toBe(403);
    expect((await accountOf(dua)).memberNumber).toBe("2");
  });
});

describe("mengikat dan melepas nomor punggung", () => {
  it("mengikat, melepas, dan mencatat keduanya atas nama pengelola", async () => {
    const baru = await user("baru");
    expect((await link(baru, "2")).status).toBe(200);
    expect((await accountOf(baru)).memberNumber).toBe("2");
    // Sidik yang sama dengan hasil verifikasi, supaya izin tampil WhatsApp bekerja.
    const { rows } = await app.query("SELECT member_phone_hmac AS hmac FROM users WHERE id = $1", [baru.id]);
    expect(rows[0].hmac).toBe(fingerprintPhone("081234567890", PHONE_KEY).hmac);

    expect((await link(baru, null)).status).toBe(200);
    expect((await accountOf(baru)).memberNumber).toBeNull();
    const base = { actor_type: "admin", actor: admin.id, target: baru.id, member_number: "2", detail: {} };
    expect(await logs()).toEqual([
      { event: "admin.member_linked", ...base },
      { event: "admin.member_unlinked", ...base },
    ]);
  });

  it("orang tanpa nomor WhatsApp di sheet tetap bisa diikat", async () => {
    expect((await link(await user("baru"), "3")).status).toBe(200);
  });

  it("yang tidak masuk akal ditolak tanpa mengubah apa pun", async () => {
    const [dua, baru] = [await user("dua", "2"), await user("baru")];
    expect(await errorOf(await link(baru, "2"))).toEqual([409, "Nomor 2 sudah dipakai akun lain."]);
    expect(await errorOf(await link(dua, "3"))).toEqual([409, "Akun ini masih terhubung ke nomor 2. Lepas dulu."]);
    expect((await link(baru, "4")).status).toBe(400);
    expect((await link(baru, "99")).status).toBe(400);
    expect((await link(baru, 3)).status).toBe(400);
    expect((await link(baru, undefined)).status).toBe(400);
    expect((await link({ ...baru, id: "999" }, "3")).status).toBe(404);
    expect((await link({ ...baru, id: "x" }, "3")).status).toBe(404);
    expect((await accountOf(baru)).memberNumber).toBeNull();
    expect(await logs()).toEqual([]);
  });

  it("melepas atau mengikat ulang hal yang sama tidak dicatat", async () => {
    await link(await user("baru"), null);
    await link(await user("dua", "2"), "2");
    expect(await logs()).toEqual([]);
  });
});

describe("memblokir", () => {
  it("mengeluarkan akun dari semua perangkat, dan sesi lama tidak hidup lagi setelah dibuka", async () => {
    const dua = await user("dua", "2");
    expect((await block(dua, true)).status).toBe(200);
    expect(await accountOf(dua)).toMatchObject({ blocked: true, memberNumber: "2" });
    expect((await call("/api/profiles", dua)).status).toBe(401);
    expect((await block(dua, false)).status).toBe(200);
    expect((await accountOf(dua)).blocked).toBe(false);
    expect((await call("/api/profiles", dua)).status).toBe(401);
    expect((await logs()).map(({ event }) => event)).toEqual(["admin.account_blocked", "admin.account_unblocked"]);
  });

  it("akun pengelola tidak bisa diblokir, dan akun terblokir tidak bisa diikat", async () => {
    expect((await block(admin, true)).status).toBe(409);
    const baru = await user("baru");
    expect((await block(baru, "ya")).status).toBe(400);
    await block(baru, true);
    expect((await link(baru, "2")).status).toBe(409);
  });
});

it("daftar akun memuat verifikasi terakhir yang ditolak, selama belum terhubung", async () => {
  const baru = await user("baru");
  await app.query(
    `INSERT INTO member_claims (user_id, code_hash, status, reason, request_id, expires_at)
     VALUES ($1, 'x', 'rejected', 'tidak-cocok', '7f3a91b2-0000-4000-8000-000000000000', now())`,
    [baru.id],
  );
  expect((await accountOf(baru)).rejection).toEqual({ reason: "tidak-cocok", reportCode: "7F3A-91" });
  await link(baru, "2");
  expect((await accountOf(baru)).rejection).toBeNull();
});

describe("riwayat", () => {
  const CLAIM = { id: "7f3a91b2-0000-4000-8000-000000000000", ip: "203.0.113.7", userAgent: "uji" };

  it("dicari dengan nomor punggung, email, atau kode laporan", async () => {
    const [dua, lain] = [await user("dua", "2"), await user("lain_2")];
    const actor = { type: "user", userId: lain.id } as const;
    await log({ event: "claim.started", actor, request: CLAIM });
    await log({
      event: "claim.rejected",
      outcome: "failure",
      reason: "dipakai",
      actor,
      memberNumber: "2",
      phone: fingerprintPhone("081234567890", PHONE_KEY),
      request: { ...CLAIM, ip: "" },
    });
    await log({ event: "login.success", actor: { type: "user", userId: dua.id } });
    await log({ event: "admin.role_changed", targetUserId: dua.id });

    const claim = ["claim.rejected", "claim.started"];
    expect(await eventsOf("cari=2")).toEqual(claim);
    expect(await eventsOf("cari=7f3a-91")).toEqual(claim);
    expect(await eventsOf("cari=7F3A91")).toEqual(claim);
    expect(await eventsOf("cari=LAIN_2@")).toEqual(claim);
    expect(await eventsOf("cari=dua@example.com")).toEqual(["admin.role_changed", "login.success"]);
    // Tanda khusus LIKE dibaca apa adanya.
    expect(await eventsOf("cari=%25")).toEqual([]);
    expect(await eventsOf("cari=22")).toEqual([]);

    const answer = await history("cari=2");
    expect(answer.hasMore).toBe(false);
    expect(answer.records[0]).toMatchObject({
      outcome: "failure",
      reason: "dipakai",
      actor: { id: lain.id, email: "lain_2@example.com" },
      target: null,
      memberNumber: "2",
      phoneLast4: "7890",
      ip: null,
      reportCode: "7F3A-91",
    });
    expect(answer.records[1]!.ip).toBe("203.0.113.7");
    expect(JSON.stringify(answer)).not.toContain(fingerprintPhone("081234567890", PHONE_KEY).hmac);
  });

  it("disaring menurut jenis dan rentang waktu", async () => {
    await log({ event: "login.success" });
    await log({ event: "photo.updated" });
    await execAsAdmin(
      database.pglite,
      "UPDATE audit_logs SET occurred_at = now() - interval '10 days' WHERE event = 'login.success'",
    );
    expect(await eventsOf()).toEqual(["photo.updated", "login.success"]);
    expect(await eventsOf("jenis=masuk")).toEqual(["login.success"]);
    expect(await eventsOf("hari=7")).toEqual(["photo.updated"]);
    expect(await eventsOf("hari=30")).toHaveLength(2);
    for (const query of [
      "jenis=lain",
      "jenis=constructor",
      "hari=5",
      "sebelum=x",
      "cari=%00",
      `cari=${"x".repeat(101)}`,
    ]) {
      expect((await call(`/api/admin/audit?${query}`, admin)).status, query).toBe(400);
    }
  });

  it("dibagi per 50 catatan tanpa ada yang terlewat atau terulang", async () => {
    for (let i = 0; i < 51; i++) await log({ event: "logout" });
    const first = await history();
    expect([first.records.length, first.hasMore]).toEqual([50, true]);
    const second = await history(`sebelum=${first.records.at(-1)!.id}`);
    expect([second.records.length, second.hasMore]).toEqual([1, false]);
    expect(new Set([...first.records, ...second.records].map(({ id }) => id)).size).toBe(51);
  });

  it("membukanya dicatat sekali per pencarian, dan hanya tampil bila diminta", async () => {
    await log({ event: "logout" });
    await history("cari=dua&hari=7");
    await history("sebelum=5");
    expect(await eventsOf()).toEqual(["logout"]);
    const opened = (await history("jenis=dibuka")).records;
    expect(opened.map(({ actor, detail }) => [actor?.id, detail])).toEqual([
      [admin.id, { search: "", kind: "semua", days: null }],
      [admin.id, { search: "dua", kind: "semua", days: 7 }],
    ]);
  });
});
