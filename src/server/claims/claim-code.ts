import { createHash, createHmac } from "node:crypto";

/** Tanpa huruf dan angka yang mirip (0/O, 1/I/L), karena kadang diketik ulang. */
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

/**
 * Kode dihitung dari ID klaim dan kunci server, bukan disimpan. Jadi halaman yang dimuat ulang bisa menampilkan kode
 * yang sama, sedangkan isi database saja tidak cukup untuk mengetahuinya.
 */
export function claimCode(requestId: string, key: string): string {
  const bytes = createHmac("sha256", key).update(`kode-klaim:${requestId}`).digest();
  const letters = Array.from(bytes.subarray(0, CODE_LENGTH), (byte) => LETTERS[byte % LETTERS.length]);
  return letters.join("");
}

export const hashCode = (code: string) => createHash("sha256").update(code).digest();

/** Pesan yang dikirim pengguna, misalnya "VERIF 7K3M-9QXT". */
export const claimMessage = (code: string) => `VERIF ${code.slice(0, 4)}-${code.slice(4)}`;

/** Kode di dalam pesan masuk, atau null. Huruf kecil, spasi, dan tanda hubung yang berbeda tetap diterima. */
export function codeInMessage(text: string): string | null {
  const match = /\bVERIF[\s:]+([A-Z2-9]{4})[\s-]*([A-Z2-9]{4})\b/i.exec(text);
  return match ? (match[1]! + match[2]!).toUpperCase() : null;
}

/** Awal ID klaim, cukup pendek untuk disebutkan lewat telepon: "7F3A-91". */
export const reportCode = (requestId: string) => `${requestId.slice(0, 4)}-${requestId.slice(4, 6)}`.toUpperCase();
