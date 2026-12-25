import type { Access } from "../../shared/directory";
import { directoryCache } from "../directory/directory-cache";
import { viewFor } from "../directory/viewer-view";
import { hasSession } from "../security/session";
import { cachedJsonResponse } from "./cached-json";

/**
 * GET /api/members: data seluruh nomor (DirectoryResponse).
 * Pengunjung biasa mendapat data tanpa nomor WhatsApp; pengelola yang sudah masuk mendapat kontak lengkap.
 */
export async function handleMembers(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const access: Access = (await hasSession(request, env)) ? "pengelola" : "publik";
  return cachedJsonResponse(
    request,
    async () => viewFor(await directoryCache.get(env, ctx), access),
    "Data belum bisa dimuat dari Google Sheets.",
    access,
  );
}
