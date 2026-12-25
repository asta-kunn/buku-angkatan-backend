import type { Hono } from "hono";
import { API_CLAIMS_PATH, type ClaimResponse } from "../../shared/claim";
import { jsonResponse, methodNotAllowed } from "../../worker/http/responses";
import { findUser } from "../account/sessions";
import { latestClaim, startClaim } from "../claims/claims";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { requestInfo, type AppBindings, type AppContext } from "../http/request-info";
import { readAccountToken } from "./account";

/** GET /api/claims: klaim terakhir. POST /api/claims: minta kode verifikasi. Keduanya butuh login Google. */
export function addClaimRoutes(app: Hono<AppBindings>, config: ServerConfig, db: Database) {
  const answer = async (c: AppContext, start: boolean) => {
    const { whatsapp } = config;
    if (!whatsapp) return jsonResponse({ error: "Verifikasi WhatsApp belum diatur di server." }, 501);
    const token = readAccountToken(config, c);
    try {
      const user = token ? await findUser(db, token) : null;
      if (!user) return jsonResponse({ error: "Belum masuk." }, 401);
      const claim = start
        ? await startClaim(db, user.id, requestInfo(config, c), config, whatsapp)
        : await latestClaim(db, user.id, config, whatsapp);
      return jsonResponse({ claim } satisfies ClaimResponse);
    } catch (error) {
      console.error("Klaim gagal:", error instanceof Error ? error.message : error);
      return jsonResponse({ error: "Verifikasi belum bisa dimuat." }, 503);
    }
  };

  app.get(API_CLAIMS_PATH, (c) => answer(c, false));
  app.post(API_CLAIMS_PATH, (c) => {
    if (c.req.header("Origin") !== config.siteOrigin) return jsonResponse({ error: "Permintaan ditolak." }, 403);
    return answer(c, true);
  });
  app.all(API_CLAIMS_PATH, () => methodNotAllowed("GET, HEAD, POST"));
}
