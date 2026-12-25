import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, STAGING } from "../../scripts/migrate.mjs";
import { deleteExpiredSessions } from "../../src/server/account/sessions";
import { readConfig } from "../../src/server/config";
import { startServer, type RunningServer } from "../../src/server/start";
import { ADMIN_PASSWORD, FAQ_URL, REFRESH_KEY, SESSION_SECRET, SHEET_URL } from "../worker/fakes";
import { APP_USER, connectAs, execAsAdmin, prepareStagingRoles, startTestDatabase } from "./test-database";

// Server dan database sungguhan (PGlite, sebagai user website), dengan Google tiruan.
const SITE = "https://buku-angkatan.example";
const CLIENT_ID = "uji.apps.googleusercontent.com";
const CLIENT_SECRET = "SECRET-GOOGLE-RAHASIA";
const CODE = "KODE-GOOGLE-RAHASIA";
const IP = "203.0.113.7";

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
    ADMIN_PASSWORD,
    SESSION_SECRET,
    DATABASE_URL: database.url,
    PHONE_HMAC_KEY: "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter",
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
    ...overrides,
  });
  server = await startServer({ ...config, port: 0 });
};
const restart = async (overrides: Record<string, string>) => {
  await server.stop();
  await start(overrides);
};

type Answer = { status: number; location: string; cookies: string[]; body: string };
const call = (path: string, { method = "GET", cookie = "", origin = "" } = {}) =>
  new Promise<Answer>((resolve, reject) => {
    const headers = {
      "X-Real-IP": IP,
      "User-Agent": "Browser Uji",
      ...(cookie && { Cookie: cookie }),
      ...(origin && { Origin: origin }),
    };
    const req = httpRequest({ host: "127.0.0.1", port: server.port, path, method, headers, agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          location: res.headers.location ?? "",
          cookies: res.headers["set-cookie"] ?? [],
          body,
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });

/** "nama=nilai" dari Set-Cookie, seperti yang dikirim balik oleh browser. */
const cookieOf = (answer: Answer, name: string) =>
  answer.cookies.find((c) => c.startsWith(`__Host-${name}=`))?.split(";")[0] ?? "";

type Claims = Record<string, unknown>;
const idToken = (claims: Claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
const validClaims = (nonce: string): Claims => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  exp: Math.floor(Date.now() / 1000) + 3600,
  nonce,
  sub: "google-1",
  email: "contoh@example.com",
  email_verified: true,
});

/** Google tiruan: menjawab penukaran kode dengan token berisi `claims`, atau dengan `response`. */
function stubGoogle(claims: Claims, response?: () => Response) {
  const fetchMock = vi.fn(async (url: string, init: { body: URLSearchParams }) => {
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(init.body.get("client_secret")).toBe(CLIENT_SECRET);
    return response?.() ?? Response.json({ id_token: idToken(claims) });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function begin() {
  const answer = await call("/api/auth/google");
  const url = new URL(answer.location);
  return { answer, url, cookie: cookieOf(answer, "login-google"), state: url.searchParams.get("state")! };
}
const finish = (state: string, cookie: string, query = `code=${CODE}`) =>
  call(`/api/auth/google/callback?state=${state}&${query}`, { cookie });

/** Login dari awal sampai akhir. `changes` mengubah isi token dari Google. */
async function logIn(changes: Claims = {}) {
  const { url, cookie, state } = await begin();
  const fetchMock = stubGoogle({ ...validClaims(url.searchParams.get("nonce")!), ...changes });
  const answer = await finish(state, cookie);
  return { answer, fetchMock, url, session: cookieOf(answer, "akun") };
}
const account = async (cookie: string) => JSON.parse((await call("/api/me", { cookie })).body);
const rows = async (sql: string) => (await app.query(sql)).rows;
const events = async () =>
  (await rows("SELECT event, outcome FROM audit_logs ORDER BY id")).map((r) => `${r.event} ${r.outcome}`);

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
  await execAsAdmin(database.pglite, "TRUNCATE audit_logs, users RESTART IDENTITY CASCADE");
  cacheDir = await mkdtemp(join(tmpdir(), "buku-angkatan-google-"));
  await start();
});
afterEach(async () => {
  await server.stop();
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("mulai login", () => {
  it("dialihkan ke Google dengan izin paling sedikit, dan cookie Lax yang tidak terbaca halaman", async () => {
    const { answer, url, cookie } = await begin();
    expect(answer.status).toBe(302);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const [state, nonce, verifier] = cookie.split("=")[1]!.split(".");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: `${SITE}/api/auth/google/callback`,
      response_type: "code",
      scope: "openid email",
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier!).digest("base64url"),
      code_challenge_method: "S256",
    });
    expect(answer.location).not.toContain(verifier);
    expect(answer.cookies[0]).toMatch(/^__Host-login-google=.*; Max-Age=600; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  });

  it("nilai acaknya berbeda tiap kali", async () => {
    expect((await begin()).cookie).not.toBe((await begin()).cookie);
  });

  it("belum diatur di server: kembali ke halaman masuk", async () => {
    await restart({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
    expect((await call("/api/auth/google")).location).toBe("/login?gagal=mati");
    expect((await call("/api/auth/google/callback?code=x")).location).toBe("/login?gagal=mati");
  });
});

describe("login berhasil", () => {
  it("akun baru dibuat, sesi dipasang, dan keduanya tercatat", async () => {
    const { answer, fetchMock, session } = await logIn();
    expect(answer).toMatchObject({ status: 302, location: "/" });
    expect(answer.cookies).toHaveLength(2);
    expect(answer.cookies[0]).toMatch(
      /^__Host-akun=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Strict; Secure$/,
    );
    expect(answer.cookies[1]).toContain("__Host-login-google=; Max-Age=0;");
    expect(fetchMock.mock.calls[0]![1].body.get("code")).toBe(CODE);

    expect(await account(session)).toEqual({
      account: { email: "contoh@example.com", role: "user", memberNumber: null },
    });
    expect(await rows("SELECT event, host(ip) AS ip, user_agent, actor_user_id FROM audit_logs ORDER BY id")).toEqual([
      { event: "account.created", ip: IP, user_agent: "Browser Uji", actor_user_id: "1" },
      { event: "login.success", ip: IP, user_agent: "Browser Uji", actor_user_id: "1" },
    ]);
  });

  it("bila bot WhatsApp hidup, akun baru langsung diarahkan ke verifikasi, yang sudah terverifikasi tidak", async () => {
    await restart({
      WHATSAPP_NUMBER: "628999000111",
      WHATSAPP_APP_SECRET: "app-secret-meta-uji",
      WHATSAPP_VERIFY_TOKEN: "token-verifikasi-uji",
    });
    expect((await logIn()).answer.location).toBe("/verifikasi");
    await app.query("UPDATE users SET member_number = '2', verified_at = now()");
    expect((await logIn()).answer.location).toBe("/");
  });

  it("token sesi tidak tersimpan di database, hanya hash-nya", async () => {
    const token = (await logIn()).session.split("=")[1]!;
    const [row] = await rows("SELECT encode(token_hash, 'hex') AS hash FROM sessions");
    expect(row.hash).toBe(createHash("sha256").update(token).digest("hex"));
  });

  it("masuk lagi memakai akun yang sama walau emailnya berganti", async () => {
    await logIn();
    const { session } = await logIn({ email: "baru@example.com" });
    expect(await rows("SELECT id, email FROM users")).toEqual([{ id: "1", email: "baru@example.com" }]);
    expect((await account(session)).account.email).toBe("baru@example.com");
    expect(await events()).toEqual(["account.created success", "login.success success", "login.success success"]);
  });

  it("email sama tetapi akun Google berbeda: akun terpisah", async () => {
    await logIn();
    await logIn({ sub: "google-2" });
    expect(await rows("SELECT google_sub FROM users ORDER BY id")).toEqual([
      { google_sub: "google-1" },
      { google_sub: "google-2" },
    ]);
  });
});

describe("login ditolak", () => {
  const expectNothingSaved = async () => {
    expect(await rows("SELECT 1 FROM users UNION ALL SELECT 1 FROM sessions")).toEqual([]);
  };

  it("state salah, kosong, atau dari browser lain: Google tidak dipanggil", async () => {
    const { cookie, state } = await begin();
    const fetchMock = stubGoogle({});
    for (const [s, c] of [
      ["salah", cookie],
      ["", cookie],
      [state, ""],
      [state, (await begin()).cookie],
      [state, "__Host-login-google=rusak"],
    ] as const) {
      const answer = await finish(s, c);
      expect(answer.location).toBe("/login?gagal=ulang");
      expect(cookieOf(answer, "akun")).toBe("");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await expectNothingSaved();
  });

  it("pengguna membatalkan di halaman Google", async () => {
    const { cookie, state } = await begin();
    const answer = await finish(state, cookie, "error=access_denied");
    expect(answer.location).toBe("/login?gagal=batal");
    expect(answer.cookies[0]).toContain("__Host-login-google=; Max-Age=0;");
  });

  it.each<[string, Claims]>([
    ["untuk aplikasi lain", { aud: "lain.apps.googleusercontent.com" }],
    ["bukan dari Google", { iss: "https://situs-lain.example" }],
    ["untuk login lain", { nonce: "nonce-lain" }],
    ["kedaluwarsa", { exp: 1 }],
    ["tanpa ID akun", { sub: undefined }],
    ["email belum terverifikasi", { email_verified: false }],
  ])("token %s", async (_name, changes) => {
    const { answer } = await logIn(changes);
    expect(answer.location).toBe("/login?gagal=google");
    expect(cookieOf(answer, "akun")).toBe("");
    await expectNothingSaved();
  });

  it.each<[string, () => Response]>([
    ["menolak kode", () => Response.json({ error: "invalid_grant" }, { status: 400 })],
    ["menjawab bukan JSON", () => new Response("<html>")],
    ["menjawab null", () => new Response("null")],
    ["menjawab tanpa token", () => Response.json({})],
    [
      "tidak bisa dihubungi",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("Google %s: log server tanpa kode atau secret", async (_name, response) => {
    const { cookie, state } = await begin();
    stubGoogle({}, response);
    expect((await finish(state, cookie)).location).toBe("/login?gagal=google");
    expect(console.error).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("RAHASIA");
    await expectNothingSaved();
  });

  it("akun diblokir: sesi lama mati, login baru ditolak dan tercatat", async () => {
    const { session } = await logIn();
    await app.query("UPDATE users SET blocked_at = now()");
    expect(await account(session)).toEqual({ account: null });
    const { answer } = await logIn();
    expect(answer.location).toBe("/login?gagal=diblokir");
    expect(cookieOf(answer, "akun")).toBe("");
    expect((await events()).at(-1)).toBe("login.failed failure");
  });

  it("database mati: pesan gangguan, dan /api/me menjawab 503", async () => {
    await restart({ DATABASE_URL: "postgresql://uji:RAHASIA@127.0.0.1:1/uji" });
    expect((await logIn()).answer.location).toBe("/login?gagal=gangguan");
    expect((await call("/api/me", { cookie: `__Host-akun=${"a".repeat(43)}` })).status).toBe(503);
    expect(await account("")).toEqual({ account: null });
  });
});

describe("sesi dan keluar", () => {
  it("tanpa sesi, sesi karangan, atau sesi kedaluwarsa: belum masuk", async () => {
    const { session } = await logIn();
    expect(await account("")).toEqual({ account: null });
    expect(await account(`__Host-akun=${"a".repeat(43)}`)).toEqual({ account: null });
    // Nama tanpa __Host- bisa dipasang dari http atau subdomain, jadi tidak diterima di situs https.
    expect(await account(session.replace("__Host-", ""))).toEqual({ account: null });
    await app.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    expect(await account(session)).toEqual({ account: null });
  });

  it("pembersihan hanya membuang sesi yang kedaluwarsa", async () => {
    await logIn();
    await app.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    const { session } = await logIn();
    await deleteExpiredSessions(app);
    expect(await rows("SELECT count(*)::int AS n FROM sessions")).toEqual([{ n: 1 }]);
    expect((await account(session)).account).not.toBeNull();
  });

  it("keluar mencabut sesi di server, bukan hanya menghapus cookie", async () => {
    const { session } = await logIn();
    const answer = await call("/api/keluar", { method: "POST", cookie: session, origin: SITE });
    expect(answer.status).toBe(204);
    expect(answer.cookies).toEqual([
      expect.stringContaining("__Host-sesi=; Max-Age=0;"),
      expect.stringContaining("__Host-akun=; Max-Age=0;"),
    ]);
    expect(await account(session)).toEqual({ account: null });
    expect((await events()).at(-1)).toBe("logout success");
  });

  it("situs lain tidak bisa mengeluarkan pengguna", async () => {
    const { session } = await logIn();
    const answer = await call("/api/keluar", { method: "POST", cookie: session, origin: "https://situs-lain.example" });
    expect(answer).toMatchObject({ status: 403, cookies: [] });
    expect((await account(session)).account).not.toBeNull();
  });

  it("metode lain ditolak", async () => {
    for (const path of ["/api/me", "/api/auth/google", "/api/auth/google/callback"]) {
      expect((await call(path, { method: "POST", origin: SITE })).status).toBe(405);
    }
  });
});
