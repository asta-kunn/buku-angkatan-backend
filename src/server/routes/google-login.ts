import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { GOOGLE_LOGIN_PATH, LOGIN_ERROR_PARAM, type LoginError } from "../../shared/account";
import { VERIFY_PAGE_PATH } from "../../shared/claim";
import { LOGIN_PAGE_PATH } from "../../shared/session";
import { emptyResponse, methodNotAllowed } from "../../worker/http/responses";
import { fetchGoogleAccount, GoogleLoginError, googleLoginUrl, type LoginAttempt } from "../account/google";
import { signIn } from "../account/sign-in";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { cookieHeader, readCookie } from "../http/cookies";
import { requestInfo, type AppBindings } from "../http/request-info";
import { accountCookie } from "./account";

/** Harus sama persis dengan "Authorized redirect URI" di Google Cloud, diawali SITE_ORIGIN. */
export const GOOGLE_CALLBACK_PATH = `${GOOGLE_LOGIN_PATH}/callback`;

const ATTEMPT_COOKIE = "login-google";
/** Waktu untuk memilih akun di halaman Google. */
const ATTEMPT_SECONDS = 10 * 60;

const randomValue = () => randomBytes(32).toString("base64url");

const sameText = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

function parseAttempt(cookie: string | null): LoginAttempt | null {
  const match = /^([\w-]{43})\.([\w-]{43})\.([\w-]{43})$/.exec(cookie ?? "");
  return match && { state: match[1]!, nonce: match[2]!, verifier: match[3]! };
}

/**
 * GET /api/auth/google: mulai login, browser dialihkan ke Google.
 * GET /api/auth/google/callback: Google mengembalikan browser ke sini. Selesai → verifikasi WhatsApp,
 * atau halaman utama bila sudah terverifikasi; gagal → /login?gagal=...
 */
export function addGoogleLogin(app: Hono<AppBindings>, config: ServerConfig, db: Database) {
  const google = config.googleLogin;
  const secure = config.siteOrigin.startsWith("https:");
  const redirectUri = config.siteOrigin + GOOGLE_CALLBACK_PATH;

  const redirect = (location: string, ...cookies: string[]) => {
    const response = emptyResponse(302, { Location: location });
    for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
    return response;
  };
  // Lax, bukan Strict: cookie ini harus ikut terkirim saat Google mengembalikan browser ke situs ini.
  const attemptCookie = (value: string, maxAge: number) =>
    cookieHeader(ATTEMPT_COOKIE, value, { maxAge, sameSite: "Lax", secure });
  const failed = (error: LoginError) =>
    redirect(`${LOGIN_PAGE_PATH}?${LOGIN_ERROR_PARAM}=${error}`, attemptCookie("", 0));

  app.get(GOOGLE_LOGIN_PATH, () => {
    if (!google) return failed("mati");
    const attempt: LoginAttempt = { state: randomValue(), nonce: randomValue(), verifier: randomValue() };
    const cookie = attemptCookie(`${attempt.state}.${attempt.nonce}.${attempt.verifier}`, ATTEMPT_SECONDS);
    return redirect(googleLoginUrl(google, redirectUri, attempt), cookie);
  });

  app.get(GOOGLE_CALLBACK_PATH, async (c) => {
    if (!google) return failed("mati");
    const attempt = parseAttempt(readCookie(c.req.header("Cookie"), ATTEMPT_COOKIE, secure));
    // State diperiksa paling awal, supaya tautan buatan orang lain tidak bisa memasukkan akun mereka di browser ini.
    if (!attempt || !sameText(c.req.query("state") ?? "", attempt.state)) return failed("ulang");
    const code = c.req.query("code");
    if (!code) return failed(c.req.query("error") === "access_denied" ? "batal" : "google");

    try {
      const account = await fetchGoogleAccount(google, redirectUri, code, attempt);
      const result = await signIn(db, account, requestInfo(config, c));
      if (!result) return failed("diblokir");
      // Tanpa bot WhatsApp, halaman verifikasi belum ada gunanya.
      const next = result.verified || !config.whatsapp ? "/" : VERIFY_PAGE_PATH;
      return redirect(next, accountCookie(config, result.token), attemptCookie("", 0));
    } catch (error) {
      console.error("Login Google gagal:", error instanceof Error ? error.message : error);
      return failed(error instanceof GoogleLoginError ? "google" : "gangguan");
    }
  });

  for (const path of [GOOGLE_LOGIN_PATH, GOOGLE_CALLBACK_PATH]) app.all(path, () => methodNotAllowed("GET, HEAD"));
}
