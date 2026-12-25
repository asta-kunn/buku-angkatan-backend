import type { LoginRequest } from "../../shared/session";
import { emptyResponse, jsonResponse, methodNotAllowed } from "../http/responses";
import { keysMatch } from "../security/keys-match";
import { clearFailures, lockedForSeconds, recordFailure } from "../security/login-limit";
import {
  clearedSessionCookie,
  createSessionToken,
  loginConfigured,
  MIN_PASSWORD_LENGTH,
  sessionCookie,
} from "../security/session";

/** Isi permintaan masuk lebih dari ini ditolak tanpa dibaca lebih jauh. */
const MAX_BODY_LENGTH = 1024;

/**
 * Hanya permintaan dari halaman situs ini sendiri. Browser selalu mengirim Origin pada POST lewat fetch;
 * permintaan dari situs lain (atau tanpa Origin) ditolak. Cookie SameSite=Strict menjadi lapisan kedua.
 */
const fromThisSite = (request: Request) => request.headers.get("Origin") === new URL(request.url).origin;

async function readPassword(request: Request): Promise<string | null> {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_LENGTH) return null;
  try {
    const body = JSON.parse(text) as Partial<LoginRequest> | null;
    return typeof body?.password === "string" ? body.password : null;
  } catch {
    return null;
  }
}

/**
 * POST /api/masuk { password }: sandi benar → 204 dengan cookie sesi.
 * Salah → 401. Terlalu sering salah → 429 dengan Retry-After (lihat security/login-limit.ts).
 */
export async function handleLogin(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (!fromThisSite(request)) return jsonResponse({ error: "Permintaan ditolak." }, 403);
  if (!loginConfigured(env)) return jsonResponse({ error: "Login belum diatur di server." }, 503);

  const locked = await lockedForSeconds(request, env);
  if (locked > 0) {
    return jsonResponse({ error: "Terlalu banyak percobaan.", retryAfterSeconds: locked }, 429, {
      "Retry-After": String(locked),
    });
  }

  const password = await readPassword(request);
  if (!(await keysMatch(password, env.ADMIN_PASSWORD, MIN_PASSWORD_LENGTH))) {
    await recordFailure(request, env);
    return jsonResponse({ error: "Sandi salah." }, 401);
  }

  await clearFailures(request, env);
  const token = await createSessionToken(env);
  if (!token) return jsonResponse({ error: "Login belum diatur di server." }, 503);
  return emptyResponse(204, { "Set-Cookie": sessionCookie(new URL(request.url), token) });
}

/** POST /api/keluar: hapus cookie sesi di browser ini. */
export function handleLogout(request: Request): Response {
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (!fromThisSite(request)) return jsonResponse({ error: "Permintaan ditolak." }, 403);
  return emptyResponse(204, { "Set-Cookie": clearedSessionCookie(new URL(request.url)) });
}
