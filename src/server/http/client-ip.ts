import { isIP } from "node:net";

/** 127.0.0.1 bisa terbaca sebagai ::ffff:127.0.0.1 bila server mendengarkan IPv6. */
const normalize = (address: string) => address.trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");

/**
 * IP pengunjung dari header yang diisi proxy. Bila header memuat beberapa alamat, hanya yang TERAKHIR
 * dipakai: itu yang ditambahkan proxy kita, sedangkan yang di depannya bisa ditulis sendiri oleh pengunjung.
 * Header kosong atau bukan IP: pakai alamat koneksi langsung (alamat proxy).
 */
export function clientIp(headerValue: string | null, socketAddress: string | undefined): string {
  const claimed = normalize(headerValue?.split(",").at(-1) ?? "");
  if (isIP(claimed)) return claimed;
  return normalize(socketAddress ?? "") || "tanpa-ip";
}
