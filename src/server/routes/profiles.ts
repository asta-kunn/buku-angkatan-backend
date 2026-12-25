import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type { Member } from "../../shared/directory";
import {
  API_MY_PHOTO_PATH,
  API_MY_PROFILE_PATH,
  API_PHOTOS_PATH,
  API_PROFILES_PATH,
  BIO_MAX_LENGTH,
  bioLength,
  PHOTO_SIZES,
  type MyProfileResponse,
  type PhotoSize,
  type ProfilesResponse,
  type ProfileUpdate,
} from "../../shared/profile";
import { emptyResponse, jsonResponse, methodNotAllowed } from "../../worker/http/responses";
import { findUser, type SignedInUser } from "../account/sessions";
import type { ServerConfig } from "../config";
import type { Database } from "../db/database";
import { requestInfo, type AppBindings, type AppContext } from "../http/request-info";
import { cleanJpeg } from "../photos/clean-jpeg";
import type { PhotoFiles, PhotoStore } from "../photos/photo-store";
import { isPhotoInUse, listProfiles, myProfile, saveProfile, setPhoto } from "../profiles/profiles";
import { readAccountToken } from "./account";

const PHOTO_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Kesalahan yang boleh dijelaskan ke pengguna. */
class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readUpdate(c: AppContext): Promise<ProfileUpdate> {
  const body = (await c.req.json().catch(() => null)) as Partial<Record<keyof ProfileUpdate, unknown>> | null;
  if (typeof body?.bio !== "string" || typeof body.showWhatsapp !== "boolean") {
    throw new RequestError(400, "Isian profil tidak lengkap.");
  }
  const bio = body.bio
    .replace(/\r\n?/g, "\n")
    // Karakter kendali tidak terlihat, dan sebagian ditolak Postgres. Baris baru boleh.
    .replace(/[^\P{Cc}\n]/gu, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (bioLength(bio) > BIO_MAX_LENGTH) throw new RequestError(400, `Bio maksimal ${BIO_MAX_LENGTH} huruf.`);
  return { bio, showWhatsapp: body.showWhatsapp };
}

async function readPhoto(c: AppContext): Promise<PhotoFiles> {
  const form = await c.req.formData().catch(() => null);
  const read = async (size: PhotoSize) => {
    const file = form?.get(size);
    const jpeg = file instanceof File ? cleanJpeg(Buffer.from(await file.arrayBuffer()), PHOTO_SIZES[size]) : null;
    if (!jpeg) throw new RequestError(400, "Foto tidak bisa dibaca. Coba foto lain.");
    return jpeg;
  };
  return { besar: await read("besar"), kecil: await read("kecil") };
}

/**
 * Profil dan foto. Semuanya hanya untuk akun yang sudah terverifikasi; admin boleh melihat tanpa verifikasi.
 * `photos` null = penyimpanan foto belum diatur, sedangkan bio dan izin WhatsApp tetap jalan.
 */
export function addProfileRoutes(
  app: Hono<AppBindings>,
  config: ServerConfig,
  db: Database,
  photos: PhotoStore | null,
  readMembers: () => Promise<Member[]>,
) {
  const answer = async (c: AppContext, work: (user: SignedInUser) => Promise<Response>) => {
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
      console.error("Profil gagal:", error instanceof Error ? error.message : error);
      return jsonResponse({ error: "Profil sedang tidak bisa dipakai." }, 503);
    }
  };
  const asViewer = (c: AppContext, work: () => Promise<Response>) =>
    answer(c, async ({ account }) => {
      if (!account.memberNumber && account.role !== "admin") throw new RequestError(403, "Belum terverifikasi.");
      return work();
    });
  const asMember = (c: AppContext, work: (user: SignedInUser) => Promise<Response>) =>
    answer(c, async (user) => {
      if (!user.account.memberNumber) throw new RequestError(403, "Belum terverifikasi.");
      return work(user);
    });
  const store = () => {
    if (!photos) throw new RequestError(501, "Penyimpanan foto belum diatur di server.");
    return photos;
  };
  const mine = async (user: SignedInUser) =>
    jsonResponse({ profile: await myProfile(db, user.id) } satisfies MyProfileResponse);

  /** Berkas yang tertinggal tidak bisa dibuka siapa pun, jadi kegagalan di sini cukup dicatat. */
  const discard = async (photo: string | null) => {
    if (!photo) return;
    await photos?.remove(photo).catch((error: Error) => {
      console.error(`Berkas foto ${photo} belum terhapus dari S3:`, error.message);
    });
  };

  app.get(API_PROFILES_PATH, (c) =>
    asViewer(c, async () => {
      const profiles = await listProfiles(db, readMembers, config.phoneHmacKey);
      return jsonResponse({ profiles } satisfies ProfilesResponse);
    }),
  );
  app.all(API_PROFILES_PATH, () => methodNotAllowed("GET, HEAD"));

  app.get(API_MY_PROFILE_PATH, (c) => asMember(c, mine));
  app.put(API_MY_PROFILE_PATH, (c) =>
    asMember(c, async (user) => {
      const profile = await saveProfile(db, user, await readUpdate(c), requestInfo(config, c));
      return jsonResponse({ profile } satisfies MyProfileResponse);
    }),
  );
  app.all(API_MY_PROFILE_PATH, () => methodNotAllowed("GET, HEAD, PUT"));

  app.put(API_MY_PHOTO_PATH, (c) =>
    asMember(c, async (user) => {
      const target = store();
      const files = await readPhoto(c);
      const photo = randomUUID();
      let previous: string | null;
      try {
        await target.save(photo, files);
        previous = await setPhoto(db, user, photo, requestInfo(config, c));
      } catch (error) {
        await discard(photo);
        throw error;
      }
      await discard(previous);
      return mine(user);
    }),
  );
  app.delete(API_MY_PHOTO_PATH, (c) =>
    asMember(c, async (user) => {
      await discard(await setPhoto(db, user, null, requestInfo(config, c)));
      return mine(user);
    }),
  );
  app.all(API_MY_PHOTO_PATH, () => methodNotAllowed("PUT, DELETE"));

  const PHOTO_PATH = `${API_PHOTOS_PATH}/:photo/:size`;
  app.get(PHOTO_PATH, (c) =>
    asViewer(c, async () => {
      const { photo, size } = c.req.param();
      const known = PHOTO_ID.test(photo!) && Object.hasOwn(PHOTO_SIZES, size!) && (await isPhotoInUse(db, photo!));
      const file = known ? await store().read(photo!, size as PhotoSize) : null;
      if (!file) throw new RequestError(404, "Foto tidak ada.");
      const headers = {
        "Content-Type": "image/jpeg",
        // Isi sebuah ID tidak pernah berubah. "private": tidak boleh disimpan di luar browser ini.
        "Cache-Control": "private, max-age=604800, immutable",
      };
      return new Response(file, emptyResponse(200, headers));
    }),
  );
  app.all(PHOTO_PATH, () => methodNotAllowed("GET, HEAD"));
}
