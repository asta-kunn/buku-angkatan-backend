import { faqCache } from "../faq/faq-cache";
import { cachedJsonResponse } from "./cached-json";

/** GET /api/faq: daftar pertanyaan yang ditampilkan (FaqResponse). */
export const handleFaq = (request: Request, env: Env, ctx: ExecutionContext): Promise<Response> =>
  cachedJsonResponse(request, () => faqCache.get(env, ctx), "FAQ belum bisa dimuat dari Google Sheets.");
