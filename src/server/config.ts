import { resolve } from "node:path";
import { MIN_KEY_LENGTH } from "../worker/security/keys-match";
import { MIN_PASSWORD_LENGTH, MIN_SESSION_SECRET_LENGTH } from "../worker/security/session";
import { MIN_PHONE_HMAC_KEY_LENGTH } from "./security/phone-fingerprint";

/** OAuth client dari Google Cloud. */
export type GoogleLoginConfig = { clientId: string; clientSecret: string };

/** Bot verifikasi. `appSecret` dan `verifyToken` dari aplikasi di Meta for Developers. */
export type WhatsAppConfig = { number: string; appSecret: string; verifyToken: string };

/** Bucket S3 untuk foto, dengan IAM user yang hanya bisa baca, tulis, dan hapus di bucket itu. */
export type PhotoStorageConfig = { bucket: string; region: string; accessKeyId: string; secretAccessKey: string };

const MIN_WHATSAPP_SECRET_LENGTH = 16;

/** Pengaturan server, sudah diperiksa. Dibaca sekali saat server dimulai. Contohnya di .env.example. */
export type ServerConfig = {
  /** Alamat situs yang dilihat browser, misalnya https://contoh.duckdns.org. */
  siteOrigin: string;
  host: string;
  port: number;
  /** Header berisi IP pengunjung yang diisi proxy, huruf kecil. undefined = pakai alamat koneksi langsung. */
  clientIpHeader: string | undefined;
  cacheDir: string;
  cacheTtlSeconds: string;
  sheetCsvUrl: string;
  faqCsvUrl: string;
  refreshKey: string;
  /** Login pengelola. Keduanya kosong = login mati, sama seperti di Worker. */
  adminPassword: string | undefined;
  sessionSecret: string | undefined;
  /** Alamat Postgres dengan user website, bukan pemilik tabel. */
  databaseUrl: string;
  /** Kunci untuk menyamarkan nomor HP di database. */
  phoneHmacKey: string;
  /** undefined = login Google mati. */
  googleLogin: GoogleLoginConfig | undefined;
  /** undefined = verifikasi WhatsApp mati. */
  whatsapp: WhatsAppConfig | undefined;
  /** undefined = foto tidak bisa diunggah atau dibuka. */
  photoStorage: PhotoStorageConfig | undefined;
};

/** Pesannya hanya menyebut nama variabel dan aturannya, tidak pernah nilainya. */
export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super("Pengaturan server belum benar:\n" + problems.map((p) => `- ${p}`).join("\n"));
    this.name = "ConfigError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const parseUrl = (value: string) => (URL.canParse(value) ? new URL(value) : null);

/** Baca dan periksa semua variabel sekaligus, supaya semua kesalahan terlihat dalam satu kali jalan. */
export function readConfig(source: Record<string, string | undefined>): ServerConfig {
  const problems: string[] = [];
  const optional = (name: string) => source[name]?.trim() || undefined;
  const required = (name: string) => {
    const value = optional(name);
    if (!value) problems.push(`${name} wajib diisi.`);
    return value ?? "";
  };
  const atLeast = (name: string, value: string | undefined, length: number) => {
    if (value && value.length < length) problems.push(`${name} minimal ${length} karakter.`);
  };
  const wholeNumber = (name: string, fallback: number, max: number) => {
    const value = optional(name);
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || number < 1 || number > max) problems.push(`${name} harus angka 1 sampai ${max}.`);
    return number;
  };
  const sheetUrl = (name: string) => {
    const value = required(name);
    if (value && !/^https?:$/.test(parseUrl(value)?.protocol ?? "")) problems.push(`${name} bukan alamat yang benar.`);
    return value;
  };

  const siteOrigin = required("SITE_ORIGIN");
  const site = parseUrl(siteOrigin);
  const siteIsHttps = site?.protocol === "https:";
  if (siteOrigin && site?.origin !== siteOrigin) {
    problems.push("SITE_ORIGIN harus berupa alamat tanpa garis miring di akhir, misalnya https://contoh.duckdns.org.");
  } else if (site && !siteIsHttps && !(site.protocol === "http:" && LOCAL_HOSTS.has(site.hostname))) {
    problems.push("SITE_ORIGIN harus https (http hanya untuk localhost).");
  }

  const clientIpHeader = optional("CLIENT_IP_HEADER")?.toLowerCase();
  if (clientIpHeader && !/^[a-z0-9-]+$/.test(clientIpHeader)) {
    problems.push("CLIENT_IP_HEADER bukan nama header yang benar.");
  }
  if (siteIsHttps && !clientIpHeader) {
    // Tanpa ini semua pengunjung terlihat ber-IP proxy: satu orang salah sandi 5 kali mengunci semua orang.
    problems.push("CLIENT_IP_HEADER wajib diisi bila SITE_ORIGIN https, karena server berada di belakang proxy.");
  }

  const refreshKey = required("REFRESH_KEY");
  atLeast("REFRESH_KEY", refreshKey, MIN_KEY_LENGTH);

  const adminPassword = optional("ADMIN_PASSWORD");
  const sessionSecret = optional("SESSION_SECRET");
  atLeast("ADMIN_PASSWORD", adminPassword, MIN_PASSWORD_LENGTH);
  atLeast("SESSION_SECRET", sessionSecret, MIN_SESSION_SECRET_LENGTH);
  if (!adminPassword !== !sessionSecret) {
    problems.push("ADMIN_PASSWORD dan SESSION_SECRET harus diisi keduanya, atau dikosongkan keduanya.");
  }

  const databaseUrl = required("DATABASE_URL");
  const database = parseUrl(databaseUrl);
  if (databaseUrl && !(database && /^postgres(ql)?:$/.test(database.protocol) && database.pathname.length > 1)) {
    problems.push("DATABASE_URL harus berupa postgresql://user:password@host:port/nama_database.");
  }
  const phoneHmacKey = required("PHONE_HMAC_KEY");
  atLeast("PHONE_HMAC_KEY", phoneHmacKey, MIN_PHONE_HMAC_KEY_LENGTH);

  const clientId = optional("GOOGLE_CLIENT_ID");
  const clientSecret = optional("GOOGLE_CLIENT_SECRET");
  if (!clientId !== !clientSecret) {
    problems.push("GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET harus diisi keduanya, atau dikosongkan keduanya.");
  }
  if (clientId && !clientId.endsWith(".apps.googleusercontent.com")) {
    problems.push("GOOGLE_CLIENT_ID harus berakhiran .apps.googleusercontent.com.");
  }

  const number = optional("WHATSAPP_NUMBER");
  const appSecret = optional("WHATSAPP_APP_SECRET");
  const verifyToken = optional("WHATSAPP_VERIFY_TOKEN");
  const whatsapp = number && appSecret && verifyToken ? { number, appSecret, verifyToken } : undefined;
  if (!whatsapp && (number || appSecret || verifyToken)) {
    problems.push(
      "WHATSAPP_NUMBER, WHATSAPP_APP_SECRET, dan WHATSAPP_VERIFY_TOKEN harus diisi semuanya, atau dikosongkan semuanya.",
    );
  }
  if (number && !/^[1-9]\d{7,14}$/.test(number)) {
    problems.push("WHATSAPP_NUMBER harus angka saja dengan kode negara, misalnya 628...");
  }
  atLeast("WHATSAPP_APP_SECRET", appSecret, MIN_WHATSAPP_SECRET_LENGTH);
  atLeast("WHATSAPP_VERIFY_TOKEN", verifyToken, MIN_WHATSAPP_SECRET_LENGTH);

  const bucket = optional("S3_BUCKET");
  const region = optional("AWS_REGION");
  const accessKeyId = optional("AWS_ACCESS_KEY_ID");
  const secretAccessKey = optional("AWS_SECRET_ACCESS_KEY");
  const photoStorage =
    bucket && region && accessKeyId && secretAccessKey ? { bucket, region, accessKeyId, secretAccessKey } : undefined;
  if (!photoStorage && (bucket || region || accessKeyId || secretAccessKey)) {
    problems.push(
      "S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID, dan AWS_SECRET_ACCESS_KEY harus diisi semuanya, atau dikosongkan semuanya.",
    );
  }
  // Keduanya menjadi bagian alamat S3. Titik di nama bucket membuat sertifikat HTTPS-nya tidak cocok.
  if (bucket && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
    problems.push("S3_BUCKET bukan nama bucket yang benar.");
  if (region && !/^[a-z0-9-]+$/.test(region)) problems.push("AWS_REGION harus seperti ap-southeast-2.");

  const cacheDir = required("CACHE_DIR");
  const config: ServerConfig = {
    siteOrigin,
    host: optional("HOST") ?? "127.0.0.1",
    port: wholeNumber("PORT", 8787, 65_535),
    clientIpHeader,
    cacheDir: resolve(cacheDir),
    cacheTtlSeconds: String(wholeNumber("CACHE_TTL_SECONDS", 60, 86_400)),
    sheetCsvUrl: sheetUrl("SHEET_CSV_URL"),
    faqCsvUrl: sheetUrl("FAQ_CSV_URL"),
    refreshKey,
    adminPassword,
    sessionSecret,
    databaseUrl,
    phoneHmacKey,
    googleLogin: clientId && clientSecret ? { clientId, clientSecret } : undefined,
    whatsapp,
    photoStorage,
  };
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
