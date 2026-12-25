import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, STAGING } from "../../scripts/migrate.mjs";
import { createSession } from "../../src/server/account/sessions";
import { readConfig } from "../../src/server/config";
import { fingerprintPhone } from "../../src/server/security/phone-fingerprint";
import { startServer, type RunningServer } from "../../src/server/start";
import type { MyProfile, Profile } from "../../src/shared/profile";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import { FAQ_URL, REFRESH_KEY, SHEET_URL, stubSheet } from "../worker/fakes";
import { jpeg, segment } from "./fake-jpeg";
import { APP_USER, connectAs, execAsAdmin, prepareStagingRoles, startTestDatabase } from "./test-database";

const SITE = "https://buku-angkatan.example";
const PHONE_KEY = "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter";
const PHONE_2 = "6281234567890";
const BUCKET_URL = "https://foto-uji.s3.ap-southeast-2.amazonaws.com/";
const S3 = {
  S3_BUCKET: "foto-uji",
  AWS_REGION: "ap-southeast-2",
  AWS_ACCESS_KEY_ID: "KUNCI-UJI",
  AWS_SECRET_ACCESS_KEY: "rahasia-s3-uji",
};
const sheetWith = (phone2: string) =>
  ["No,Full Name,Nickname,Group No,Whatsapp No", `2,Contoh Dua,Dua,5,${phone2}`, "3,Contoh Tiga,,5,081300000003"].join(
    "\n",
  );

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Client;
let cacheDir: string;
let server: RunningServer;
/** Isi bucket tiruan: nama berkas → isinya. */
let bucket: Map<string, Buffer>;
/** Metode S3 yang sedang dibuat gagal. */
let s3Fails: string[];
let s3Requests: Request[];
const realFetch = globalThis.fetch;

const start = async (overrides: Record<string, string> = S3) => {
  const config = readConfig({
    SITE_ORIGIN: SITE,
    CLIENT_IP_HEADER: "x-real-ip",
    CACHE_DIR: cacheDir,
    SHEET_CSV_URL: SHEET_URL,
    FAQ_CSV_URL: FAQ_URL,
    REFRESH_KEY,
    DATABASE_URL: database.url,
    PHONE_HMAC_KEY: PHONE_KEY,
    ...overrides,
  });
  server = await startServer({ ...config, port: 0 });
};

async function fakeS3(request: Request): Promise<Response> {
  s3Requests.push(request);
  const name = request.url.slice(BUCKET_URL.length);
  if (s3Fails.includes(request.method)) {
    return new Response("<Error><Code>AccessDenied</Code><AWSAccessKeyId>KUNCI-UJI</AWSAccessKeyId></Error>", {
      status: 403,
    });
  }
  if (request.method === "PUT") bucket.set(name, Buffer.from(await request.arrayBuffer()));
  if (request.method === "DELETE") bucket.delete(name);
  if (request.method !== "GET") return new Response(null, { status: request.method === "PUT" ? 200 : 204 });
  const file = bucket.get(name);
  return file ? new Response(new Uint8Array(file)) : new Response(null, { status: 404 });
}

const useSheet = (csv: string) => {
  resetSheetCachesForTests();
  stubSheet("ok", csv);
  const sheet = globalThis.fetch;
  vi.stubGlobal("fetch", (input: Request | string, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    return url.startsWith(BUCKET_URL) ? fakeS3(new Request(input, init)) : sheet(input, init);
  });
};

type User = { cookie: string; id: string };
async function user(name: string, memberNumber?: string, phone = PHONE_2, role = "user"): Promise<User> {
  const { rows } = await app.query(
    `INSERT INTO users (google_sub, email, role, member_number, member_phone_hmac, verified_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END) RETURNING id::text`,
    [
      name,
      `${name}@example.com`,
      role,
      memberNumber ?? null,
      memberNumber ? fingerprintPhone(phone, PHONE_KEY).hmac : null,
    ],
  );
  return { id: rows[0].id, cookie: `__Host-akun=${await createSession(app, rows[0].id)}` };
}

const call = (path: string, who?: User, init: RequestInit = {}) =>
  realFetch(`http://127.0.0.1:${server.port}${path}`, {
    ...init,
    headers: { Origin: SITE, ...(who && { Cookie: who.cookie }), ...init.headers },
  });
const save = (who: User, update: unknown) =>
  call("/api/me/profile", who, { method: "PUT", body: JSON.stringify(update) });
const upload = (who: User, besar: Buffer = jpeg(512), kecil: Buffer = jpeg(200)) => {
  const body = new FormData();
  body.set("besar", new Blob([new Uint8Array(besar)]), "foto.jpg");
  body.set("kecil", new Blob([new Uint8Array(kecil)]), "foto.jpg");
  return call("/api/me/photo", who, { method: "PUT", body });
};
const mine = async (answer: Response) => ((await answer.json()) as { profile: MyProfile }).profile;
const profiles = async (who: User) =>
  ((await (await call("/api/profiles", who)).json()) as { profiles: Profile[] }).profiles;
const events = async () =>
  (await app.query("SELECT event, member_number, detail FROM audit_logs ORDER BY id")).rows as {
    event: string;
    member_number: string;
    detail: unknown;
  }[];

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
  bucket = new Map();
  s3Fails = [];
  s3Requests = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  useSheet(sheetWith("081234567890"));
  await execAsAdmin(database.pglite, "TRUNCATE audit_logs, users RESTART IDENTITY CASCADE");
  cacheDir = await mkdtemp(join(tmpdir(), "buku-angkatan-profil-"));
  await start();
});
afterEach(async () => {
  await server.stop();
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
});

describe("siapa yang boleh", () => {
  const PATHS = ["/api/profiles", "/api/me/profile", "/api/photos/00000000-0000-0000-0000-000000000000/kecil"];

  it.each(PATHS)("GET %s: pengunjung 401, akun belum terverifikasi 403", async (path) => {
    expect((await call(path)).status).toBe(401);
    expect((await call(path, await user("baru"))).status).toBe(403);
  });

  it("menulis: pengunjung 401, belum terverifikasi 403, dari situs lain 403", async () => {
    const body = JSON.stringify({ bio: "x", showWhatsapp: true });
    expect((await call("/api/me/profile", undefined, { method: "PUT", body })).status).toBe(401);
    expect((await save(await user("baru"), { bio: "x", showWhatsapp: true })).status).toBe(403);
    expect((await upload(await user("baru2"))).status).toBe(403);
    const dua = await user("dua", "2");
    for (const [path, method] of [
      ["/api/me/profile", "PUT"],
      ["/api/me/photo", "PUT"],
      ["/api/me/photo", "DELETE"],
    ] as const) {
      const init = { method, headers: { Origin: "https://situs-lain.example" } };
      expect((await call(path, dua, init)).status).toBe(403);
    }
    expect(await events()).toEqual([]);
  });

  it("admin tanpa nomor punggung boleh melihat, tetapi tidak punya profil", async () => {
    const admin = await user("admin", undefined, undefined, "admin");
    expect((await call("/api/profiles", admin)).status).toBe(200);
    expect((await call("/api/me/profile", admin)).status).toBe(403);
  });
});

describe("bio dan izin WhatsApp", () => {
  it("awalnya kosong dan WhatsApp tersembunyi, lalu tersimpan dan tampil untuk teman", async () => {
    const [dua, tiga] = [await user("dua", "2"), await user("tiga", "3", "6281300000003")];
    expect(await mine(await call("/api/me/profile", dua))).toEqual({ bio: "", photo: null, showWhatsapp: false });
    expect(await profiles(tiga)).toEqual([]);

    const saved = await save(dua, { bio: "  Suka lari 🏃\r\n\r\n\r\n\r\nkopi\u0000 ", showWhatsapp: false });
    expect(await mine(saved)).toEqual({ bio: "Suka lari 🏃\n\nkopi", photo: null, showWhatsapp: false });
    expect(await profiles(tiga)).toEqual([
      { number: "2", bio: "Suka lari 🏃\n\nkopi", photo: null, whatsappUrl: null },
    ]);
  });

  it("nomor WhatsApp hanya terkirim selama diizinkan", async () => {
    const [dua, tiga] = [await user("dua", "2"), await user("tiga", "3", "6281300000003")];
    await save(dua, { bio: "", showWhatsapp: true });
    expect((await profiles(tiga))[0]?.whatsappUrl).toBe(`https://wa.me/${PHONE_2}`);
    await save(dua, { bio: "halo", showWhatsapp: false });
    expect(JSON.stringify(await profiles(tiga))).not.toContain(PHONE_2);
  });

  it("baris sheet bergeser: nomor orang lain tidak ikut terbuka", async () => {
    const dua = await user("dua", "2");
    await save(dua, { bio: "halo", showWhatsapp: true });
    useSheet(sheetWith("081999999999"));
    expect(await profiles(dua)).toEqual([{ number: "2", bio: "halo", photo: null, whatsappUrl: null }]);
  });

  it("bio dibatasi 160 huruf, dan isian yang salah ditolak", async () => {
    const dua = await user("dua", "2");
    expect((await save(dua, { bio: "🏃".repeat(160), showWhatsapp: false })).status).toBe(200);
    for (const bad of [
      { bio: "x".repeat(161), showWhatsapp: false },
      { bio: "x" },
      { bio: 5, showWhatsapp: true },
      null,
    ]) {
      expect((await save(dua, bad)).status).toBe(400);
    }
  });

  it("riwayat hanya mencatat yang berubah", async () => {
    const dua = await user("dua", "2");
    await save(dua, { bio: "telepon 0812-3456-7890", showWhatsapp: true });
    await save(dua, { bio: "telepon 0812-3456-7890", showWhatsapp: true });
    const log = await events();
    expect(log.map((row) => [row.event, row.member_number])).toEqual([
      ["profile.updated", "2"],
      ["whatsapp.visibility_changed", "2"],
    ]);
    expect(JSON.stringify(log)).not.toContain("3456");
  });

  it("akun yang diblokir atau dilepas dari nomor punggungnya tidak tampil lagi", async () => {
    const [dua, tiga] = [await user("dua", "2"), await user("tiga", "3", "6281300000003")];
    await save(dua, { bio: "halo", showWhatsapp: false });
    const { photo } = await mine(await upload(dua));
    expect((await call(`/api/photos/${photo}/kecil`, tiga)).status).toBe(200);
    await app.query("UPDATE users SET blocked_at = now() WHERE id = $1", [dua.id]);
    expect(await profiles(tiga)).toEqual([]);
    expect((await call(`/api/photos/${photo}/kecil`, tiga)).status).toBe(404);
  });
});

describe("foto", () => {
  it("diunggah, dibuka teman, diganti, lalu dihapus", async () => {
    const [dua, tiga] = [await user("dua", "2"), await user("tiga", "3", "6281300000003")];
    const exif = segment(0xe1, Buffer.from("Exif\0\0GPS"));
    const { photo: first } = await mine(await upload(dua, jpeg(512, exif)));
    expect([...bucket.keys()].sort()).toEqual([`${first}/besar.jpg`, `${first}/kecil.jpg`]);
    expect((await profiles(tiga))[0]).toMatchObject({ number: "2", photo: first });

    const opened = await call(`/api/photos/${first}/besar`, tiga);
    expect(opened.headers.get("Content-Type")).toBe("image/jpeg");
    expect(opened.headers.get("Cache-Control")).toContain("private");
    expect(opened.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(Buffer.from(await opened.arrayBuffer())).toEqual(jpeg(512));

    const { photo: second } = await mine(await upload(dua));
    expect(second).not.toBe(first);
    expect([...bucket.keys()].sort()).toEqual([`${second}/besar.jpg`, `${second}/kecil.jpg`]);
    expect((await call(`/api/photos/${first}/besar`, tiga)).status).toBe(404);

    expect(await mine(await call("/api/me/photo", dua, { method: "DELETE" }))).toMatchObject({ photo: null });
    expect(bucket.size).toBe(0);
    expect((await events()).map((row) => row.event)).toEqual(["photo.updated", "photo.updated", "photo.deleted"]);
  });

  it("permintaan ke S3 ditandatangani, dan secret-nya tidak ikut terkirim", async () => {
    await upload(await user("dua", "2"));
    expect(s3Requests).toHaveLength(2);
    for (const request of s3Requests) {
      expect(request.headers.get("Authorization")).toMatch(
        /^AWS4-HMAC-SHA256 Credential=KUNCI-UJI\/\d{8}\/ap-southeast-2\/s3\//,
      );
      expect(JSON.stringify([...request.headers]) + request.url).not.toContain(S3.AWS_SECRET_ACCESS_KEY);
    }
  });

  it("isi yang bukan foto atau salah ukuran ditolak sebelum menyentuh S3", async () => {
    const dua = await user("dua", "2");
    expect(await upload(dua, Buffer.from("<html>"))).toHaveProperty("status", 400);
    expect((await upload(dua, jpeg(512), jpeg(512))).status).toBe(400);
    expect((await call("/api/me/photo", dua, { method: "PUT", body: "bukan form" })).status).toBe(400);
    expect((await upload(dua, Buffer.alloc(1024 * 1024))).status).toBe(413);
    expect(s3Requests).toHaveLength(0);
  });

  it("S3 menolak unggahan: foto lama tetap terpasang, dan log tidak memuat access key", async () => {
    const dua = await user("dua", "2");
    const { photo } = await mine(await upload(dua));
    s3Fails = ["PUT"];
    expect((await upload(dua)).status).toBe(503);
    expect(await mine(await call("/api/me/profile", dua))).toMatchObject({ photo });
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("AccessDenied");
    expect(logged).not.toContain("KUNCI-UJI");
  });

  it("berkas gagal dihapus dari S3: fotonya tetap tidak bisa dibuka lagi", async () => {
    const dua = await user("dua", "2");
    const { photo } = await mine(await upload(dua));
    s3Fails = ["DELETE"];
    expect((await call("/api/me/photo", dua, { method: "DELETE" })).status).toBe(200);
    expect(bucket.size).toBe(2);
    expect((await call(`/api/photos/${photo}/besar`, dua)).status).toBe(404);
  });

  it("alamat foto yang dikarang tidak diteruskan ke S3", async () => {
    const dua = await user("dua", "2");
    const { photo } = await mine(await upload(dua));
    s3Requests = [];
    for (const path of [`${photo}/asli`, `${photo}/constructor`, "..%2F..%2Frahasia/besar", "x/kecil"]) {
      expect((await call(`/api/photos/${path}`, dua)).status).toBe(404);
    }
    expect(s3Requests).toHaveLength(0);
  });

  it("S3 belum diatur: unggah dijawab 501, bio tetap jalan", async () => {
    await server.stop();
    await start({});
    const dua = await user("dua", "2");
    expect((await upload(dua)).status).toBe(501);
    expect((await save(dua, { bio: "halo", showWhatsapp: false })).status).toBe(200);
  });
});
