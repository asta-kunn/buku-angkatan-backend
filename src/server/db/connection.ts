/**
 * Koneksi atau transaksi yang sedang berjalan. Fungsi yang mengubah data menerima ini, bukan membuka koneksi sendiri,
 * supaya beberapa perubahan bisa berhasil atau batal bersama.
 *
 * Nilai selalu dikirim lewat `values` ($1, $2, ...), tidak pernah dirangkai ke teks SQL.
 */
export type DbConnection = {
  query<Row extends Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: Row[] }>;
};
