import { createHmac } from "node:crypto";

/** PHONE_HMAC_KEY yang lebih pendek dari ini ditolak saat server dimulai. */
export const MIN_PHONE_HMAC_KEY_LENGTH = 32;

/** Pengganti nomor HP di database: cukup untuk mencocokkan nomor yang sama, tanpa menyimpan nomornya. */
export type PhoneFingerprint = { hmac: string; last4: string };

/**
 * HMAC dipakai, bukan hash biasa: nomor HP hanya sekitar 10 angka, jadi hash tanpa kunci mudah ditebak balik.
 * Penulisan yang berbeda (0812..., 812..., +62 812-...) menghasilkan sidik yang sama.
 */
export function fingerprintPhone(phone: string, key: string): PhoneFingerprint {
  const digits = phone.replace(/\D/g, "").replace(/^0/, "62").replace(/^8/, "628");
  if (!/^\d{8,15}$/.test(digits)) throw new Error("Nomor HP tidak sah.");
  return { hmac: createHmac("sha256", key).update(digits).digest("hex"), last4: digits.slice(-4) };
}
