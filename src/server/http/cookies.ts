type CookieOptions = { maxAge: number; sameSite: "Strict" | "Lax"; secure: boolean };

/** Awalan __Host- membuat browser menolak cookie yang dikirim lewat http atau untuk domain lain. */
const fullName = (name: string, secure: boolean) => (secure ? `__Host-${name}` : name);

/** Isi header Set-Cookie. Cookie tidak pernah bisa dibaca JavaScript halaman. */
export function cookieHeader(name: string, value: string, { maxAge, sameSite, secure }: CookieOptions): string {
  const parts = [`${fullName(name, secure)}=${value}`, `Max-Age=${maxAge}`, "Path=/", "HttpOnly"];
  parts.push(`SameSite=${sameSite}`);
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function readCookie(header: string | undefined, name: string, secure: boolean): string | null {
  const wanted = fullName(name, secure);
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === wanted) return part.slice(at + 1).trim();
  }
  return null;
}
