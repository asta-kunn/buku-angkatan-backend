/** Kunci server yang lebih pendek dari ini ditolak, supaya kunci yang mudah ditebak tidak pernah berlaku. */
export const MIN_KEY_LENGTH = 24;

const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/**
 * Bandingkan kunci tanpa membocorkan panjang atau isinya lewat lama waktu proses:
 * keduanya di-hash dulu, lalu dibandingkan byte demi byte tanpa berhenti di beda pertama.
 * `minLength`: kunci server yang lebih pendek dari ini selalu ditolak (bawaan MIN_KEY_LENGTH).
 */
export async function keysMatch(
  given: string | null,
  expected: string | undefined,
  minLength = MIN_KEY_LENGTH,
): Promise<boolean> {
  if (!given || !expected || expected.length < minLength) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
