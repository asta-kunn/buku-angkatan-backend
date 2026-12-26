// Menjalankan berkas SQL di migrations/ ke database staging atau produksi. Dipakai db-migrate.mjs dan tesnya.
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";

/** @typedef {{ database: string, owner: string, variable: string }} MigrationTarget */

/** @type {MigrationTarget} */
export const STAGING = {
  database: "pcpm41_stg",
  owner: "pcpm41_stg_owner",
  variable: "MIGRATION_DATABASE_URL",
};
/**
 * Variabelnya sendiri, supaya produksi tidak pernah kena hanya karena isian staging lupa diganti.
 * @type {MigrationTarget}
 */
export const PRODUCTION = {
  database: "pcpm41",
  owner: "pcpm41_owner",
  variable: "MIGRATION_DATABASE_URL_PROD",
};

/**
 * Periksa alamat sebelum menyambung. Mengembalikan kalimat kesalahan tanpa isi alamatnya, atau null bila benar.
 * @param {string | undefined} url
 * @param {MigrationTarget} target
 * @returns {string | null}
 */
export function migrationUrlProblem(url, { database, variable }) {
  if (!url) return `${variable} wajib diisi.`;
  if (!URL.canParse(url) || !/^postgres(ql)?:$/.test(new URL(url).protocol)) {
    return `${variable} bukan alamat Postgres yang benar.`;
  }
  if (new URL(url).pathname !== `/${database}`) {
    return `${variable} harus menuju database ${database}.`;
  }
  return null;
}

/**
 * Pastikan koneksi menuju database yang dimaksud, sebagai pemiliknya.
 * @param {import("pg").Client} client
 * @param {MigrationTarget} target
 */
export async function assertTarget(client, target) {
  // Ditanyakan ke databasenya juga, karena alamat bisa menyesatkan (misalnya lewat tunnel atau PgBouncer).
  const { rows } = await client.query('SELECT current_database() AS database, current_user AS "user"');
  const { database, user } = rows[0];
  if (database !== target.database) {
    throw new Error(`Ditolak: database yang tersambung bukan ${target.database}.`);
  }
  if (user !== target.owner) {
    // Hak akses bawaan untuk user website hanya berlaku bila tabel dibuat oleh pemilik ini.
    throw new Error(`Ditolak: harus login sebagai ${target.owner}.`);
  }
}

/**
 * Jalankan migrasi yang belum pernah dijalankan, semuanya dalam satu transaksi.
 * @param {import("pg").Client} client koneksi yang sudah tersambung; pemanggil yang menutupnya
 * @param {MigrationTarget} target
 * @returns {Promise<string[]>} nama migrasi yang baru dijalankan
 */
export async function migrate(client, target) {
  await assertTarget(client, target);
  const done = await runner({
    dbClient: client,
    dir: fileURLToPath(new URL("../migrations", import.meta.url)),
    direction: "up",
    // Daftar migrasi di schema sendiri, supaya user website tidak mendapat hak mengubahnya.
    migrationsTable: "migrations",
    migrationsSchema: "migration_history",
    createMigrationsSchema: true,
    log: () => {},
  });
  return done.map((migration) => migration.name);
}
