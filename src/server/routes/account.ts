import type { Hono } from "hono";
import { API_ACCOUNT_PATH, type AccountResponse } from "../../shared/account";
import { API_LOGOUT_PATH } from "../../shared/session";
import { jsonResponse, methodNotAllowed } from "../../worker/http/responses";
import { ACCOUNT_SESSION_SECONDS, deleteSession, findUser } from "../account/sessions";
import { recordAudit } from "../audit/record-audit";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { cookieHeader, readCookie } from "../http/cookies";
import { requestInfo, type AppBindings, type AppContext } from "../http/request-info";

/** Terpisah dari cookie pengelola ("sesi"), jadi kedua cara masuk tidak saling menimpa. */
const ACCOUNT_COOKIE = "akun";

const isSecure = (config: ServerConfig) => config.siteOrigin.startsWith("https:");

/** Cookie sesi akun. Token kosong = hapus cookie. */
export const accountCookie = (config: ServerConfig, token: string) =>
  cookieHeader(ACCOUNT_COOKIE, token, {
    maxAge: token ? ACCOUNT_SESSION_SECONDS : 0,
    sameSite: "Strict",
    secure: isSecure(config),
  });

export const readAccountToken = (config: ServerConfig, c: AppContext) =>
  readCookie(c.req.header("Cookie"), ACCOUNT_COOKIE, isSecure(config)) || null;

/**
 * GET /api/me: akun yang sedang masuk.
 * POST /api/keluar: dijawab src/worker seperti biasa (memeriksa Origin, menghapus cookie pengelola), lalu sesi akun
 * ikut dicabut.
 */
export function addAccountRoutes(
  app: Hono<AppBindings>,
  config: ServerConfig,
  db: Database,
  toWorker: (c: AppContext) => Promise<Response>,
) {
  app.get(API_ACCOUNT_PATH, async (c) => {
    const token = readAccountToken(config, c);
    try {
      const account = token ? ((await findUser(db, token))?.account ?? null) : null;
      return jsonResponse({ account } satisfies AccountResponse);
    } catch (error) {
      console.error("Akun tidak bisa dibaca:", error instanceof Error ? error.message : error);
      return jsonResponse({ error: "Akun belum bisa dimuat." }, 503);
    }
  });
  app.all(API_ACCOUNT_PATH, () => methodNotAllowed("GET, HEAD"));

  app.post(API_LOGOUT_PATH, async (c) => {
    const answer = await toWorker(c);
    const token = readAccountToken(config, c);
    if (!answer.ok || !token) return answer;
    try {
      await db.transaction(async (tx) => {
        const userId = await deleteSession(tx, token);
        if (!userId) return;
        const actor = { type: "user", userId } as const;
        await recordAudit(tx, { event: "logout", outcome: "success", actor, request: requestInfo(config, c) });
      });
    } catch (error) {
      // Cookie tetap dihapus: di komputer bersama itu yang paling penting. Sesinya habis sendiri nanti.
      console.error("Sesi akun tidak bisa dicabut:", error instanceof Error ? error.message : error);
    }
    const response = new Response(answer.body, answer);
    response.headers.append("Set-Cookie", accountCookie(config, ""));
    return response;
  });
}
