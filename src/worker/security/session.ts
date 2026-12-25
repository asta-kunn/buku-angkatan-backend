/**
 * Sesi pengelola: cookie bertanda tangan HMAC, tanpa database.
 *
 * Isi cookie: "v1.<kedaluwarsa dalam detik>.<tanda tangan>". Tanda tangannya dibuat dari SESSION_SECRET
 * dan ADMIN_PASSWORD sekaligus, jadi mengganti salah satunya langsung membatalkan semua sesi.
 *
 * Cookie: HttpOnly (tidak terbaca JavaScript), SameSite=Strict, Path=/. Di https bernama "__Host-sesi"
 * dan Secure, sehingga browser menolaknya bila dikirim lewat http atau untuk domain lain.
 * Nama "sesi" tanpa Secure hanya untuk http (laptop dan tes browser); situs online selalu https.
 */

/** Sandi pengelola di server yang lebih pendek dari ini membuat login mati. */
export const MIN_PASSWORD_LENGTH = 16;
/** SESSION_SECRET yang lebih pendek dari ini membuat login mati. */
export const MIN_SESSION_SECRET_LENGTH = 32;
/** Lama sesi: 30 hari. */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const VERSION = "v1";
const encoder = new TextEncoder();

/** Login hanya hidup bila kedua secret diatur dan cukup panjang. */
export const loginConfigured = (env: Env): boolean =>
  (env.ADMIN_PASSWORD?.length ?? 0) >= MIN_PASSWORD_LENGTH &&
  (env.SESSION_SECRET?.length ?? 0) >= MIN_SESSION_SECRET_LENGTH;

const cookieName = (url: URL) => (url.protocol === "https:" ? "__Host-sesi" : "sesi");

async function signingKey(env: Env): Promise<CryptoKey | null> {
  if (!loginConfigured(env)) return null;
  const material = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${env.SESSION_SECRET}\n${env.ADMIN_PASSWORD}`),
  );
  return crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Nilai cookie sesi baru, atau null bila login belum diatur. */
export async function createSessionToken(env: Env): Promise<string | null> {
  const key = await signingKey(env);
  if (!key) return null;
  const payload = `${VERSION}.${nowSeconds() + SESSION_MAX_AGE_SECONDS}`;
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${toBase64Url(signature)}`;
}

/** Apakah token sah: formatnya benar, belum kedaluwarsa, dan tanda tangannya cocok (dibandingkan waktu-tetap). */
export async function verifySessionToken(env: Env, token: string): Promise<boolean> {
  const match = /^(v1\.(\d{1,12}))\.([A-Za-z0-9_-]{1,100})$/.exec(token);
  if (!match) return false;
  const [, payload, expires, signatureText] = match as unknown as [string, string, string, string];
  const exp = Number(expires);
  const now = nowSeconds();
  if (exp <= now || exp > now + SESSION_MAX_AGE_SECONDS) return false;
  const signature = fromBase64Url(signatureText);
  const key = await signingKey(env);
  if (!signature || !key) return false;
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(payload));
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [rawName, ...rest] = part.split("=");
    if (rawName?.trim() === name) return rest.join("=").trim();
  }
  return null;
}

/** Apakah permintaan ini datang dari pengelola yang sudah masuk. */
export async function hasSession(request: Request, env: Env): Promise<boolean> {
  const token = readCookie(request, cookieName(new URL(request.url)));
  return token !== null && verifySessionToken(env, token);
}

function cookieHeader(url: URL, value: string, maxAge: number): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${cookieName(url)}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${secure}`;
}

export const sessionCookie = (url: URL, token: string) => cookieHeader(url, token, SESSION_MAX_AGE_SECONDS);
export const clearedSessionCookie = (url: URL) => cookieHeader(url, "", 0);
