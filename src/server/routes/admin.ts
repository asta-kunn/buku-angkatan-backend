import type { Hono } from "hono";
import {
  API_ADMIN_ACCOUNTS_PATH,
  API_ADMIN_HISTORY_PATH,
  blockPath,
  HISTORY_DAYS,
  HISTORY_KINDS,
  memberLinkPath,
  type AdminAccountsResponse,
  type BlockRequest,
  type HistoryFilter,
  type HistoryKind,
  type MemberLinkRequest,
} from "../../shared/admin";
import type { Member } from "../../shared/directory";
import { jsonResponse, methodNotAllowed } from "../../worker/http/responses";
import type { SignedInUser } from "../account/sessions";
import { linkMember, listAccounts, setBlocked, unlinkMember } from "../admin/accounts";
import { readHistory } from "../admin/history";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { RequestError } from "../http/request-error";
import { requestInfo, type AppBindings, type AppContext } from "../http/request-info";
import { signedInAnswer } from "./signed-in";

const MAX_SEARCH_LENGTH = 100;
/** Cukup untuk ID mana pun, dan masih muat di bigint. */
const ID = /^\d{1,18}$/;

function readId(c: AppContext): string {
  const id = c.req.param("id") ?? "";
  if (!ID.test(id)) throw new RequestError(404, "Akun tidak ditemukan.");
  return id;
}

const readBody = async <T>(c: AppContext) =>
  ((await c.req.json().catch(() => null)) ?? {}) as Partial<Record<keyof T, unknown>>;

function readFilter(c: AppContext): { filter: HistoryFilter; before: string | null } {
  const search = (c.req.query("cari") ?? "").trim();
  const kind = c.req.query("jenis") ?? "semua";
  const daysText = c.req.query("hari") ?? null;
  const before = c.req.query("sebelum") ?? null;
  const days = HISTORY_DAYS.find((option) => String(option) === daysText) ?? null;
  const valid =
    search.length <= MAX_SEARCH_LENGTH &&
    !/\p{Cc}/u.test(search) &&
    (kind === "semua" || Object.hasOwn(HISTORY_KINDS, kind)) &&
    (daysText === null || days !== null) &&
    (before === null || ID.test(before));
  if (!valid) throw new RequestError(400, "Pencarian tidak dikenal.");
  return { filter: { search, kind: kind as HistoryKind | "semua", days }, before };
}

/** Akun dan riwayat untuk pengelola. Perannya dibaca dari database di setiap permintaan. */
export function addAdminRoutes(
  app: Hono<AppBindings>,
  config: ServerConfig,
  db: Database,
  readMembers: () => Promise<Member[]>,
) {
  const answer = signedInAnswer(config, db, "Halaman pengelola");
  const asAdmin = (c: AppContext, work: (admin: SignedInUser) => Promise<Response>) =>
    answer(c, async (user) => {
      if (user.account.role !== "admin") throw new RequestError(403, "Khusus pengelola.");
      return work(user);
    });
  const accounts = async () => jsonResponse({ accounts: await listAccounts(db) } satisfies AdminAccountsResponse);

  app.get(API_ADMIN_ACCOUNTS_PATH, (c) => asAdmin(c, accounts));
  app.all(API_ADMIN_ACCOUNTS_PATH, () => methodNotAllowed("GET, HEAD"));

  app.put(memberLinkPath(":id"), (c) =>
    asAdmin(c, async (admin) => {
      const id = readId(c);
      const { memberNumber } = await readBody<MemberLinkRequest>(c);
      const request = requestInfo(config, c);
      if (memberNumber === null) await unlinkMember(db, admin, id, request);
      else if (typeof memberNumber === "string" && memberNumber.length <= 10) {
        await linkMember(db, admin, id, memberNumber, request, readMembers, config.phoneHmacKey);
      } else throw new RequestError(400, "Nomor punggung tidak dikenal.");
      return accounts();
    }),
  );
  app.all(memberLinkPath(":id"), () => methodNotAllowed("PUT"));

  app.put(blockPath(":id"), (c) =>
    asAdmin(c, async (admin) => {
      const id = readId(c);
      const { blocked } = await readBody<BlockRequest>(c);
      if (typeof blocked !== "boolean") throw new RequestError(400, "Permintaan tidak lengkap.");
      await setBlocked(db, admin, id, blocked, requestInfo(config, c));
      return accounts();
    }),
  );
  app.all(blockPath(":id"), () => methodNotAllowed("PUT"));

  app.get(API_ADMIN_HISTORY_PATH, (c) =>
    asAdmin(c, async (admin) => {
      const { filter, before } = readFilter(c);
      return jsonResponse(await readHistory(db, admin, filter, before, requestInfo(config, c)));
    }),
  );
  app.all(API_ADMIN_HISTORY_PATH, () => methodNotAllowed("GET, HEAD"));
}
