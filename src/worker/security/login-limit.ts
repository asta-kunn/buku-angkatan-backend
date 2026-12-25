/**
 * Batas salah sandi: 5 kali salah dari satu alamat IP mengunci login dari IP itu selama 15 menit,
 * dihitung dari salah yang terakhir. Penghitung disimpan di KV (IP disimpan sebagai hash, bukan aslinya).
 * KV tidak seketika sama di semua server Cloudflare, jadi batasnya bisa sedikit longgar; sandi yang
 * panjang dan acak tetap pengaman utamanya.
 */

export const MAX_FAILURES = 5;
export const LOCK_SECONDS = 15 * 60;

type Failures = { count: number; until: number };

async function keyFor(request: Request): Promise<string> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "tanpa-ip";
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip)));
  return "login-gagal:" + Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Sisa detik terkunci, atau 0 bila boleh mencoba. */
export async function lockedForSeconds(request: Request, env: Env): Promise<number> {
  const failures = await env.DIRECTORY_CACHE.get<Failures>(await keyFor(request), "json");
  if (!failures || failures.count < MAX_FAILURES) return 0;
  return Math.max(0, failures.until - nowSeconds());
}

export async function recordFailure(request: Request, env: Env): Promise<void> {
  const key = await keyFor(request);
  const previous = await env.DIRECTORY_CACHE.get<Failures>(key, "json");
  const active = previous && previous.until > nowSeconds() ? previous.count : 0;
  const failures: Failures = { count: active + 1, until: nowSeconds() + LOCK_SECONDS };
  await env.DIRECTORY_CACHE.put(key, JSON.stringify(failures), { expirationTtl: LOCK_SECONDS });
}

export async function clearFailures(request: Request, env: Env): Promise<void> {
  await env.DIRECTORY_CACHE.delete(await keyFor(request));
}
