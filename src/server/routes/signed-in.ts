import { jsonResponse } from "../../worker/http/responses";
import { findUser, type SignedInUser } from "../account/sessions";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { RequestError } from "../http/request-error";
import type { AppContext } from "../http/request-info";
import { readAccountToken } from "./account";

/**
 * Pembungkus alamat yang butuh login Google. Permintaan yang mengubah data ditolak bila datang dari situs lain.
 * Hanya pesan RequestError yang sampai ke pengguna; galat lain dicatat di log server. `name` dipakai di pesannya.
 */
export const signedInAnswer =
  (config: ServerConfig, db: Database, name: string) =>
  async (c: AppContext, work: (user: SignedInUser) => Promise<Response>): Promise<Response> => {
    const writing = c.req.method !== "GET" && c.req.method !== "HEAD";
    if (writing && c.req.header("Origin") !== config.siteOrigin) {
      return jsonResponse({ error: "Permintaan ditolak." }, 403);
    }
    try {
      const token = readAccountToken(config, c);
      const user = token ? await findUser(db, token) : null;
      if (!user) return jsonResponse({ error: "Belum masuk." }, 401);
      return await work(user);
    } catch (error) {
      if (error instanceof RequestError) return jsonResponse({ error: error.message }, error.status);
      console.error(`${name} gagal:`, error instanceof Error ? error.message : error);
      return jsonResponse({ error: `${name} sedang tidak bisa dipakai.` }, 503);
    }
  };
