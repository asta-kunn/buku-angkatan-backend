import { createHmac, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import type { Member } from "../../shared/directory";
import { emptyResponse, methodNotAllowed, textResponse } from "../../worker/http/responses";
import { decideClaim, type IncomingMessage } from "../claims/decide-claim";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import type { AppBindings } from "../http/request-info";

export const WHATSAPP_WEBHOOK_PATH = "/api/webhooks/whatsapp";

const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** Header X-Hub-Signature-256 dibuat Meta dari isi mentah dan App Secret. Tanpa ini siapa pun bisa mengaku-aku nomor. */
function signedByMeta(body: Buffer, header: string | undefined, appSecret: string): boolean {
  const signature = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1];
  if (!signature) return false;
  return sameBytes(Buffer.from(signature, "hex"), createHmac("sha256", appSecret).update(body).digest());
}

type Payload = {
  entry?: { changes?: { value?: { messages?: { from?: unknown; type?: unknown; text?: { body?: unknown } }[] } }[] }[];
};

/** Hanya pesan teks. Kiriman lain (status terkirim, gambar, dan sebagainya) dilewati. */
function incomingMessages(payload: Payload | null): IncomingMessage[] {
  const messages = (payload?.entry ?? []).flatMap((e) => (e.changes ?? []).flatMap((c) => c.value?.messages ?? []));
  return messages.flatMap(({ from, type, text }) => {
    if (type !== "text" || typeof text?.body !== "string") return [];
    return [{ from: typeof from === "string" && /^\d{8,15}$/.test(from) ? from : null, text: text.body }];
  });
}

/**
 * GET: pemeriksaan sekali dari Meta saat alamat ini didaftarkan. POST: pesan yang masuk ke nomor bot.
 * Jawaban selain 200 membuat Meta mengirim ulang, jadi 500 hanya untuk gangguan sementara.
 */
export function addWhatsAppWebhook(
  app: Hono<AppBindings>,
  config: ServerConfig,
  db: Database,
  readMembers: () => Promise<Member[]>,
) {
  const { whatsapp } = config;
  if (!whatsapp) return;

  app.get(WHATSAPP_WEBHOOK_PATH, (c) => {
    const token = Buffer.from(c.req.query("hub.verify_token") ?? "");
    const allowed = c.req.query("hub.mode") === "subscribe" && sameBytes(token, Buffer.from(whatsapp.verifyToken));
    return allowed ? textResponse(c.req.query("hub.challenge") ?? "") : textResponse("Ditolak", 403);
  });

  app.post(WHATSAPP_WEBHOOK_PATH, async (c) => {
    const body = Buffer.from(await c.req.raw.arrayBuffer());
    if (!signedByMeta(body, c.req.header("X-Hub-Signature-256"), whatsapp.appSecret)) return emptyResponse(401);
    let payload: Payload | null;
    try {
      payload = JSON.parse(body.toString("utf8")) as Payload | null;
    } catch {
      return emptyResponse(400);
    }
    try {
      for (const message of incomingMessages(payload)) {
        await decideClaim(db, message, readMembers, config.phoneHmacKey);
      }
    } catch (error) {
      console.error("Pesan WhatsApp belum bisa diproses:", error instanceof Error ? error.message : error);
      return emptyResponse(500);
    }
    return emptyResponse(200);
  });

  app.all(WHATSAPP_WEBHOOK_PATH, () => methodNotAllowed("GET, HEAD, POST"));
}
