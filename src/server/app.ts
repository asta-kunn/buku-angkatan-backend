import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { API_MY_PHOTO_PATH } from "../shared/profile";
import { API_LOGIN_PATH } from "../shared/session";
import { jsonResponse, methodNotAllowed } from "../worker/http/responses";
import type { ServerConfig } from "./config";
import type { Database } from "./db/database";
import { visitorIp, type AppBindings, type AppContext } from "./http/request-info";
import type { WorkerBridge } from "./http/worker-bridge";
import { createPhotoStore } from "./photos/photo-store";
import { addAccountRoutes } from "./routes/account";
import { addAdminRoutes } from "./routes/admin";
import { addClaimRoutes } from "./routes/claims";
import { addGoogleLogin } from "./routes/google-login";
import { addProfileRoutes } from "./routes/profiles";
import { createStatusHandler, STATUS_PATH } from "./routes/status";
import { addWhatsAppWebhook, WHATSAPP_WEBHOOK_PATH } from "./routes/whatsapp-webhook";

/** Hampir semua API hanya menerima JSON kecil. */
export const MAX_BODY_BYTES = 16 * 1024;
/** Meta bisa menggabungkan banyak pesan dalam satu kiriman. */
const MAX_WEBHOOK_BYTES = 3 * 1024 * 1024;
/** Dua ukuran foto sekaligus, yang sudah dikecilkan browser. */
const MAX_PHOTO_BYTES = 1024 * 1024;

/** Fitur baru didaftarkan di sini sebelum baris terakhir. Selebihnya dijawab src/worker, termasuk 404. */
export function createApp(config: ServerConfig, bridge: WorkerBridge, db: Database) {
  const app = new Hono<AppBindings>();

  app.onError((error) => {
    console.error("Permintaan gagal:", error);
    return jsonResponse({ error: "Terjadi gangguan di server." }, 500);
  });
  const limitBody = (maxSize: number) =>
    bodyLimit({ maxSize, onError: () => jsonResponse({ error: "Isi permintaan terlalu besar." }, 413) });
  const small = limitBody(MAX_BODY_BYTES);
  const large = new Map([
    [WHATSAPP_WEBHOOK_PATH, limitBody(MAX_WEBHOOK_BYTES)],
    [API_MY_PHOTO_PATH, limitBody(MAX_PHOTO_BYTES)],
  ]);
  app.use((c, next) => (large.get(c.req.path) ?? small)(c, next));

  const toWorker = (c: AppContext) => bridge.handle(c.req.raw, visitorIp(config, c));

  // Login diproses satu per satu. Hitungan salah sandi dibaca lalu ditulis, jadi percobaan
  // yang dikirim serentak bisa lolos dari batas 5 kali bila diproses bersamaan.
  let previousLogin: Promise<unknown> = Promise.resolve();
  app.post(API_LOGIN_PATH, (c) => {
    const current = previousLogin.then(() => toWorker(c));
    previousLogin = current.catch(() => undefined);
    return current;
  });

  app.get(STATUS_PATH, createStatusHandler(db));
  app.all(STATUS_PATH, () => methodNotAllowed("GET, HEAD"));

  addGoogleLogin(app, config, db);
  addAccountRoutes(app, config, db, toWorker);
  addClaimRoutes(app, config, db);
  addWhatsAppWebhook(app, config, db, bridge.members);
  const photos = config.photoStorage ? createPhotoStore(config.photoStorage) : null;
  addProfileRoutes(app, config, db, photos, bridge.members);
  addAdminRoutes(app, config, db, bridge.members);

  app.all("*", toWorker);
  return app;
}
