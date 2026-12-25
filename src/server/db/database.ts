import { Pool } from "pg";
import type { DbConnection } from "./connection";

const MAX_CONNECTIONS = 5;
/** Database yang mati harus cepat ketahuan, bukan membuat permintaan menggantung. */
const CONNECT_TIMEOUT_MS = 3_000;
const QUERY_TIMEOUT_MS = 10_000;

export type Database = DbConnection & {
  /** Jalankan `work` dalam satu transaksi: disimpan bila selesai, dibatalkan seluruhnya bila ada galat. */
  transaction<T>(work: (tx: DbConnection) => Promise<T>): Promise<T>;
  /** Tutup semua koneksi. Dipanggil sekali, saat server berhenti. */
  close(): Promise<void>;
};

/** Koneksi baru dibuka saat pertama dipakai, jadi server tetap bisa dimulai walau database mati. */
export function openDatabase(connectionString: string): Database {
  const pool = new Pool({
    connectionString,
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    statement_timeout: QUERY_TIMEOUT_MS,
  });
  // Tanpa pendengar ini, koneksi menganggur yang terputus akan mematikan seluruh server.
  pool.on("error", (error) => console.error("Koneksi database terputus:", error.message));

  return {
    query: (text, values) => pool.query(text, values),

    async transaction(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      const onError = (error: Error) => (broken = error);
      client.on("error", onError);
      try {
        await client.query("BEGIN");
        const result = await work(client);
        // Bila galat query ditelan oleh `work`, Postgres menjawab COMMIT dengan ROLLBACK tanpa galat.
        const { command } = await client.query("COMMIT");
        if (command !== "COMMIT") throw new Error("Transaksi dibatalkan database karena ada query yang gagal.");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError: Error) => (broken = rollbackError));
        throw error;
      } finally {
        client.off("error", onError);
        // Koneksi yang rusak dibuang, tidak dikembalikan ke pool.
        client.release(broken);
      }
    },

    close: () => pool.end(),
  };
}
