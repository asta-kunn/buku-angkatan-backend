import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, readConfig } from "../../src/server/config";

const VALID = {
  SITE_ORIGIN: "https://contoh.duckdns.org",
  CLIENT_IP_HEADER: "X-Real-IP",
  CACHE_DIR: "cache-uji",
  SHEET_CSV_URL: "https://sheet.example/data.csv",
  FAQ_CSV_URL: "https://sheet.example/faq.csv",
  REFRESH_KEY: "kunci-uji-yang-panjangnya-cukup",
  ADMIN_PASSWORD: "sandi-uji-pengelola-2026",
  SESSION_SECRET: "rahasia-sesi-uji-yang-panjangnya-lebih-dari-32",
  DATABASE_URL: "postgresql://uji:uji@localhost:5432/uji",
  PHONE_HMAC_KEY: "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter",
};

const GOOGLE_ID = "uji.apps.googleusercontent.com";

function problemsOf(overrides: Record<string, string | undefined>): string[] {
  try {
    readConfig({ ...VALID, ...overrides });
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe("readConfig", () => {
  it("membaca pengaturan lengkap dan mengisi nilai bawaan", () => {
    expect(readConfig(VALID)).toMatchObject({
      siteOrigin: "https://contoh.duckdns.org",
      clientIpHeader: "x-real-ip",
      host: "127.0.0.1",
      port: 8787,
      cacheTtlSeconds: "60",
      cacheDir: resolve("cache-uji"),
    });
  });

  it.each([
    "SITE_ORIGIN",
    "CLIENT_IP_HEADER",
    "CACHE_DIR",
    "SHEET_CSV_URL",
    "FAQ_CSV_URL",
    "REFRESH_KEY",
    "DATABASE_URL",
    "PHONE_HMAC_KEY",
  ])("%s kosong ditolak dengan menyebut namanya", (name) => {
    expect(problemsOf({ [name]: undefined }).join()).toContain(name);
    expect(problemsOf({ [name]: "  " }).join()).toContain(name);
  });

  it.each([
    ["REFRESH_KEY", "pendek-rahasia"],
    ["ADMIN_PASSWORD", "pendek-rahasia"],
    ["SESSION_SECRET", "pendek-rahasia"],
    ["SHEET_CSV_URL", "bukan-alamat-rahasia"],
    ["PHONE_HMAC_KEY", "pendek-rahasia"],
    ["DATABASE_URL", "mysql://uji:rahasia@localhost/uji"],
    ["DATABASE_URL", "postgresql://uji:rahasia@localhost"],
    ["GOOGLE_CLIENT_ID", "bukan-client-id"],
    ["PORT", "80a"],
    ["PORT", "70000"],
    ["CACHE_TTL_SECONDS", "-5"],
    ["CLIENT_IP_HEADER", "x real ip"],
  ])("%s yang salah ditolak tanpa menampilkan nilainya", (name, value) => {
    // GOOGLE_CLIENT_ID tanpa pasangannya adalah kesalahan lain, dites terpisah.
    const problems = problemsOf({ GOOGLE_CLIENT_ID: GOOGLE_ID, GOOGLE_CLIENT_SECRET: "secret-uji", [name]: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    expect(problems[0]).not.toContain(value);
  });

  it("menyebut semua kesalahan sekaligus", () => {
    expect(problemsOf({ REFRESH_KEY: "", CACHE_DIR: "", SITE_ORIGIN: "" })).toHaveLength(3);
  });

  it.each(["https://contoh.id/", "https://contoh.id/halaman", "contoh.id", "http://contoh.id", "ftp://localhost"])(
    "SITE_ORIGIN %s ditolak",
    (value) => {
      expect(problemsOf({ SITE_ORIGIN: value })).toHaveLength(1);
    },
  );

  it("http hanya untuk localhost, dan di sana header IP tidak wajib", () => {
    expect(problemsOf({ SITE_ORIGIN: "http://localhost:5173", CLIENT_IP_HEADER: undefined })).toEqual([]);
  });

  it("login pengelola boleh mati, tetapi tidak setengah diatur", () => {
    expect(problemsOf({ ADMIN_PASSWORD: undefined, SESSION_SECRET: undefined })).toEqual([]);
    expect(problemsOf({ SESSION_SECRET: undefined })).toHaveLength(1);
  });

  it("verifikasi WhatsApp boleh mati, tetapi tidak setengah diatur", () => {
    const whatsapp = {
      WHATSAPP_NUMBER: "628999000111",
      WHATSAPP_APP_SECRET: "app-secret-meta-uji",
      WHATSAPP_VERIFY_TOKEN: "token-verifikasi-uji",
    };
    expect(readConfig(VALID).whatsapp).toBeUndefined();
    expect(readConfig({ ...VALID, ...whatsapp }).whatsapp?.number).toBe("628999000111");
    for (const name of Object.keys(whatsapp)) {
      expect(problemsOf({ ...whatsapp, [name]: undefined })).toHaveLength(1);
    }
    expect(problemsOf({ ...whatsapp, WHATSAPP_NUMBER: "0899-900" })).toHaveLength(1);
    expect(problemsOf({ ...whatsapp, WHATSAPP_APP_SECRET: "pendek" })).toHaveLength(1);
  });

  it("penyimpanan foto boleh mati, tetapi tidak setengah diatur", () => {
    const s3 = {
      S3_BUCKET: "foto-uji",
      AWS_REGION: "ap-southeast-2",
      AWS_ACCESS_KEY_ID: "KUNCI-UJI",
      AWS_SECRET_ACCESS_KEY: "rahasia-s3-uji",
    };
    expect(readConfig(VALID).photoStorage).toBeUndefined();
    expect(readConfig({ ...VALID, ...s3 }).photoStorage).toEqual({
      bucket: "foto-uji",
      region: "ap-southeast-2",
      accessKeyId: "KUNCI-UJI",
      secretAccessKey: "rahasia-s3-uji",
    });
    for (const name of Object.keys(s3)) expect(problemsOf({ ...s3, [name]: undefined })).toHaveLength(1);
    expect(problemsOf({ ...s3, S3_BUCKET: "situs-lain.example/x" })).toHaveLength(1);
    expect(problemsOf({ ...s3, AWS_REGION: "x.example/" })).toHaveLength(1);
  });

  it("login Google boleh mati, tetapi tidak setengah diatur", () => {
    expect(readConfig(VALID).googleLogin).toBeUndefined();
    expect(problemsOf({ GOOGLE_CLIENT_ID: GOOGLE_ID })).toHaveLength(1);
    expect(problemsOf({ GOOGLE_CLIENT_SECRET: "secret-uji" })).toHaveLength(1);
    expect(readConfig({ ...VALID, GOOGLE_CLIENT_ID: GOOGLE_ID, GOOGLE_CLIENT_SECRET: "secret-uji" })).toMatchObject({
      googleLogin: { clientId: GOOGLE_ID, clientSecret: "secret-uji" },
    });
  });
});
