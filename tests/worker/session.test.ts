import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectoryResponse } from "../../src/shared/directory";
import { resetSheetCachesForTests } from "../../src/worker/cache/sheet-cache";
import worker from "../../src/worker/index";
import { ADMIN_PASSWORD, createCtx, createEnv, stubSheet } from "./fakes";

const BASE = "https://buku-angkatan.example";

async function call(env: Env, path: string, init?: RequestInit, base = BASE) {
  const { ctx, settle } = createCtx();
  const request = new Request(base + path, init) as Parameters<typeof worker.fetch>[0];
  const response = await worker.fetch(request, env, ctx);
  await settle();
  return response;
}

const loginInit = (password: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { Origin: BASE, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", ...headers },
  body: JSON.stringify({ password }),
});

/** Masuk, lalu kembalikan isi header Cookie untuk permintaan berikutnya. */
async function loginCookie(env: Env): Promise<string> {
  const response = await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD));
  expect(response.status).toBe(204);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

const members = async (env: Env, cookie?: string) =>
  (await (
    await call(env, "/api/members", cookie ? { headers: { Cookie: cookie } } : undefined)
  ).json()) as DirectoryResponse;

beforeEach(() => {
  resetSheetCachesForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T07:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  stubSheet("ok");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("POST /api/masuk", () => {
  it("sandi benar: cookie sesi aman, lalu /api/members mengirim nomor WhatsApp", async () => {
    const { env } = createEnv();
    const response = await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD));
    expect(response.status).toBe(204);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-sesi=v1\.\d+\.[\w-]+; /);
    expect(cookie).toContain("Max-Age=2592000");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("Domain");

    const body = await members(env, cookie.split(";")[0]);
    expect(body.access).toBe("pengelola");
    expect(body.members[1]!.links).toEqual([{ kind: "whatsapp", url: "https://wa.me/6281234567890" }]);
  });

  it("sandi salah, kosong, atau bukan JSON: 401 tanpa cookie", async () => {
    for (const init of [
      loginInit("salah"),
      loginInit(""),
      loginInit(ADMIN_PASSWORD + "x"),
      loginInit(123),
      { ...loginInit(ADMIN_PASSWORD), headers: { Origin: BASE, "Content-Type": "text/plain" } },
      { ...loginInit(ADMIN_PASSWORD), body: "{bukan json" },
      { ...loginInit(ADMIN_PASSWORD), body: JSON.stringify({ password: ADMIN_PASSWORD, isi: "x".repeat(2000) }) },
    ]) {
      const { env } = createEnv(); // tiap kasus mulai dari hitungan salah nol
      const response = await call(env, "/api/masuk", init);
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });

  it("dari situs lain atau tanpa Origin: 403, sandi tidak diperiksa", async () => {
    const { env, kv } = createEnv();
    for (const origin of ["https://situs-lain.example", "null", undefined]) {
      const init = loginInit(ADMIN_PASSWORD);
      const headers = new Headers(init.headers);
      if (origin) headers.set("Origin", origin);
      else headers.delete("Origin");
      const response = await call(env, "/api/masuk", { ...init, headers });
      expect(response.status).toBe(403);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect(kv.put).not.toHaveBeenCalledWith(
      expect.stringMatching(/^login-gagal:/),
      expect.anything(),
      expect.anything(),
    );
  });

  it("hanya menerima POST", async () => {
    const { env } = createEnv();
    expect((await call(env, "/api/masuk")).status).toBe(405);
  });

  it("5 kali salah: terkunci 15 menit, sandi benar pun ditolak; setelah itu boleh lagi", async () => {
    const { env, kv } = createEnv();
    for (let i = 0; i < 5; i++) expect((await call(env, "/api/masuk", loginInit("salah"))).status).toBe(401);

    const locked = await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD));
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("900");
    expect(locked.headers.get("set-cookie")).toBeNull();

    // IP lain tidak ikut terkunci, dan IP tidak disimpan apa adanya.
    expect(
      (await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD, { "CF-Connecting-IP": "198.51.100.1" }))).status,
    ).toBe(204);
    expect([...kv.store.keys()].join(" ")).not.toContain("203.0.113.7");

    vi.advanceTimersByTime(15 * 60 * 1000 + 1000);
    expect((await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD))).status).toBe(204);
  });

  it("berhasil masuk menghapus hitungan salah", async () => {
    const { env } = createEnv();
    for (let i = 0; i < 4; i++) await call(env, "/api/masuk", loginInit("salah"));
    expect((await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD))).status).toBe(204);
    for (let i = 0; i < 4; i++) expect((await call(env, "/api/masuk", loginInit("salah"))).status).toBe(401);
    expect((await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD))).status).toBe(204);
  });

  it.each([
    ["sandi belum diatur", { ADMIN_PASSWORD: undefined }],
    ["sandi terlalu pendek", { ADMIN_PASSWORD: "pendek" }],
    ["kunci sesi belum diatur", { SESSION_SECRET: undefined }],
    ["kunci sesi terlalu pendek", { SESSION_SECRET: "pendek-sekali" }],
  ] as [string, Partial<Env>][])("%s: login mati (503), data tetap publik", async (_, overrides) => {
    const { env } = createEnv(overrides);
    expect((await call(env, "/api/masuk", loginInit(overrides.ADMIN_PASSWORD ?? ADMIN_PASSWORD))).status).toBe(503);
    expect((await members(env)).access).toBe("publik");
  });

  it("di http (laptop): cookie bernama sesi tanpa Secure", async () => {
    const { env } = createEnv();
    const local = "http://127.0.0.1:4173";
    const response = await call(env, "/api/masuk", loginInit(ADMIN_PASSWORD, { Origin: local }), local);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^sesi=v1\./);
    expect(cookie).not.toContain("Secure");
  });
});

describe("sesi di /api/members", () => {
  it("tanpa cookie, cookie palsu, atau cookie diubah: publik tanpa WhatsApp", async () => {
    const { env } = createEnv();
    const cookie = await loginCookie(env);
    const [name, value] = cookie.split("=") as [string, string];
    const [version, exp, signature] = value.split(".") as [string, string, string];
    for (const fake of [
      undefined,
      `${name}=sembarang`,
      `${name}=v1.9999999999.${signature}`,
      `${name}=${version}.${Number(exp) - 1}.${signature}`,
      `${name}=${version}.${exp}.${signature.slice(0, -2)}AA`,
      `sesi=${value}`, // nama cookie http tidak berlaku di https
    ]) {
      const body = await members(env, fake);
      expect(body.access).toBe("publik");
      expect(JSON.stringify(body)).not.toMatch(/wa\.me|whatsapp/);
    }
  });

  it("sesi berakhir setelah 30 hari", async () => {
    const { env } = createEnv();
    const cookie = await loginCookie(env);
    vi.advanceTimersByTime(29 * 24 * 60 * 60 * 1000);
    expect((await members(env, cookie)).access).toBe("pengelola");
    vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000);
    expect((await members(env, cookie)).access).toBe("publik");
  });

  it.each(["ADMIN_PASSWORD", "SESSION_SECRET"] as const)("mengganti %s mengeluarkan semua sesi", async (name) => {
    const { env } = createEnv();
    const cookie = await loginCookie(env);
    const changed = { ...env, [name]: env[name] + "-baru" } as Env;
    expect((await members(changed, cookie)).access).toBe("publik");
  });

  it("ETag publik dan pengelola berbeda, jadi 304 tidak pernah menukar tampilan", async () => {
    const { env } = createEnv();
    const cookie = await loginCookie(env);
    const publicEtag = (await call(env, "/api/members")).headers.get("etag")!;
    const adminEtag = (await call(env, "/api/members", { headers: { Cookie: cookie } })).headers.get("etag")!;
    expect(publicEtag).not.toBe(adminEtag);

    const afterLogin = await call(env, "/api/members", { headers: { Cookie: cookie, "If-None-Match": publicEtag } });
    expect(afterLogin.status).toBe(200);
    expect(((await afterLogin.json()) as DirectoryResponse).access).toBe("pengelola");
    const afterLogout = await call(env, "/api/members", { headers: { "If-None-Match": adminEtag } });
    expect(afterLogout.status).toBe(200);
  });
});

describe("POST /api/keluar", () => {
  it("menghapus cookie", async () => {
    const { env } = createEnv();
    const response = await call(env, "/api/keluar", { method: "POST", headers: { Origin: BASE } });
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toMatch(
      /^__Host-sesi=; Max-Age=0; Path=\/; HttpOnly; SameSite=Strict; Secure$/,
    );
  });

  it("dari situs lain: 403; GET: 405", async () => {
    const { env } = createEnv();
    expect(
      (await call(env, "/api/keluar", { method: "POST", headers: { Origin: "https://lain.example" } })).status,
    ).toBe(403);
    expect((await call(env, "/api/keluar")).status).toBe(405);
  });
});
