/**
 * Secret untuk login pengelola (/login). Sengaja tidak wajib: tanpa keduanya situs tetap berjalan,
 * nomor WhatsApp tetap tersembunyi, dan /api/masuk menjawab "Login belum diatur".
 * Tidak ada di worker-configuration.d.ts karena berkas itu dibuat ulang `npm run types` dari secret wajib saja.
 */
interface Env {
  /** Sandi pengelola, minimal 16 karakter. */
  ADMIN_PASSWORD?: string;
  /** Kunci tanda tangan cookie sesi, minimal 32 karakter acak. Ganti untuk mengeluarkan semua perangkat. */
  SESSION_SECRET?: string;
}
