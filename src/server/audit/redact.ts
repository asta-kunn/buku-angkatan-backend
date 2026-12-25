import { hidePhoneNumbers } from "../../worker/faq/answer-text";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type AuditDetail = { [key: string]: Json };

const HIDDEN = "[disembunyikan]";
const SECRET_NAME = /phone|whatsapp_?number|nomor_?hp|code|kode|otp|token|cookie|secret|password|sandi|authorization/i;
/** Nomor HP tanpa awalan (812-3456-7890), yang tidak dikenali penyaring FAQ. */
const BARE_MOBILE_NUMBER = /(?<!\d)8(?:[\s.-]?\d){8,11}(?!\d)/g;

export const redactText = (text: string): string => hidePhoneNumbers(text).replace(BARE_MOBILE_NUMBER, HIDDEN);

/**
 * Pengaman terakhir bila pemanggil keliru menaruh nomor HP, kode, token, atau cookie di `detail`.
 * Isinya ditutup, bukan ditolak, supaya kekeliruan itu tidak ikut membatalkan perubahan data pengguna.
 */
export function redactDetail(detail: AuditDetail): AuditDetail {
  const clean = (value: Json): Json => {
    if (typeof value === "string") return redactText(value);
    if (typeof value === "number") return redactText(String(value)) === String(value) ? value : HIDDEN;
    if (Array.isArray(value)) return value.map(clean);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([name, inner]) => [name, SECRET_NAME.test(name) ? HIDDEN : clean(inner)]),
      );
    }
    return value;
  };
  return clean(detail) as AuditDetail;
}
