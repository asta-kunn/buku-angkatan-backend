import { jsonResponse } from "../../worker/http/responses";
import type { DbConnection } from "../db/connection";

export const STATUS_PATH = "/api/status";

/**
 * GET /api/status: apakah database bisa dipakai. Terbuka untuk umum, jadi jawabannya tanpa rincian.
 * Statusnya tetap 200 saat database mati, karena servernya sendiri hidup dan API dari sheet tetap jalan.
 */
export function createStatusHandler(db: DbConnection) {
  // Pemeriksaan yang berbarengan memakai satu query, supaya alamat ini tidak bisa menghabiskan koneksi database.
  let checking: Promise<boolean> | undefined;
  const check = async () => {
    try {
      await db.query("select 1");
      return true;
    } catch (error) {
      console.error("Database tidak bisa dipakai:", error instanceof Error ? error.message : error);
      return false;
    }
  };

  return async () => {
    checking ??= check().finally(() => (checking = undefined));
    return jsonResponse({ database: (await checking) ? "ok" : "error" });
  };
}
