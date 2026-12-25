import { API_MEMBERS_PATH } from "../shared/directory";
import { API_FAQ_PATH } from "../shared/faq";
import { API_LOGIN_PATH, API_LOGOUT_PATH } from "../shared/session";
import { textResponse } from "./http/responses";
import { handleFaq } from "./routes/faq";
import { handleMembers } from "./routes/members";
import { handleRefresh } from "./routes/refresh";
import { handleLogin, handleLogout } from "./routes/session";

/**
 * Pintu masuk Worker. Hanya alamat di "run_worker_first" (wrangler.jsonc) yang sampai ke sini;
 * berkas tampilan dilayani langsung oleh Cloudflare.
 */
export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === API_MEMBERS_PATH) return handleMembers(request, env, ctx);
    if (pathname === API_FAQ_PATH) return handleFaq(request, env, ctx);
    if (pathname === API_LOGIN_PATH) return handleLogin(request, env);
    if (pathname === API_LOGOUT_PATH) return handleLogout(request);
    if (pathname === "/segarkan") return handleRefresh(request, env);
    return textResponse("Tidak ada", 404);
  },
} satisfies ExportedHandler<Env>;
