import { createHash } from "node:crypto";
import type { GoogleLoginConfig } from "../config";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const TIMEOUT_MS = 10_000;

/**
 * Tiga nilai acak untuk satu kali login, disimpan di cookie browser yang memulainya.
 * state: jawaban Google memang untuk browser ini. nonce: ID token memang untuk login ini.
 * verifier (PKCE): kode dari Google tidak bisa dipakai pihak yang hanya menyadap kodenya.
 */
export type LoginAttempt = { state: string; nonce: string; verifier: string };

/** `sub` adalah ID tetap akun Google. Email bisa berganti pemilik, jadi tidak dipakai sebagai pengenal. */
export type GoogleAccount = { sub: string; email: string };

/** Pesannya untuk log server: tidak pernah memuat kode, token, atau secret. */
export class GoogleLoginError extends Error {}

export function googleLoginUrl(google: GoogleLoginConfig, redirectUri: string, attempt: LoginAttempt): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
    code_challenge_method: "S256",
    // Laptop yang dipakai bergantian: selalu tanya akun mana yang dipakai.
    prompt: "select_account",
  }).toString();
  return url.href;
}

/** Tukar kode dari Google dengan identitas akunnya. */
export async function fetchGoogleAccount(
  google: GoogleLoginConfig,
  redirectUri: string,
  code: string,
  attempt: LoginAttempt,
): Promise<GoogleAccount> {
  let response: Response;
  let body: { id_token?: unknown; error?: unknown };
  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: redirectUri,
        code_verifier: attempt.verifier,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = ((await response.json()) ?? {}) as typeof body;
  } catch {
    throw new GoogleLoginError("Google tidak bisa dihubungi atau jawabannya bukan JSON.");
  }
  if (!response.ok || typeof body.id_token !== "string") {
    throw new GoogleLoginError(`Google menolak kode login (status ${response.status}, ${String(body.error)}).`);
  }
  return readIdToken(body.id_token, google.clientId, attempt.nonce);
}

/**
 * Tanda tangan token tidak diperiksa lagi, karena token diterima langsung dari Google lewat HTTPS, bukan dari browser
 * (OpenID Connect Core 3.1.3.7 butir 6). Jangan pakai fungsi ini untuk token yang dikirim browser.
 */
function readIdToken(token: string, clientId: string, nonce: string): GoogleAccount {
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) ?? {};
  } catch {
    throw new GoogleLoginError("ID token dari Google tidak terbaca.");
  }
  const { iss, aud, exp, sub, email } = claims;
  if (!ISSUERS.includes(String(iss)) || aud !== clientId || claims.nonce !== nonce) {
    throw new GoogleLoginError("ID token bukan untuk login ini.");
  }
  if (typeof exp !== "number" || exp * 1000 <= Date.now()) throw new GoogleLoginError("ID token kedaluwarsa.");
  if (typeof sub !== "string" || !sub || typeof email !== "string" || !email || claims.email_verified !== true) {
    throw new GoogleLoginError("Akun Google tanpa email yang terverifikasi.");
  }
  return { sub, email };
}
