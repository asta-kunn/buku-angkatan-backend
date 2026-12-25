// `npm run db:migrate`: jalankan migrasi baru ke pcpm41_stg, alamatnya dari MIGRATION_DATABASE_URL (boleh di .env).
// `npm run db:migrate:prod`: ke pcpm41, alamatnya dari MIGRATION_DATABASE_URL_PROD.
import pg from "pg";
import { migrate, migrationUrlProblem, PRODUCTION, STAGING } from "./migrate.mjs";

const target = process.argv[2] === "production" ? PRODUCTION : STAGING;
const url = process.env[target.variable];
const problem = migrationUrlProblem(url, target);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
// Koneksi yang terputus di tengah jalan sudah dilaporkan lewat query yang gagal.
client.on("error", () => {});
try {
  await client.connect();
  const names = await migrate(client, target);
  console.log(
    names.length > 0
      ? `Migrasi ${target.database} selesai: ${names.join(", ")}`
      : `Tidak ada migrasi baru untuk ${target.database}.`,
  );
} catch (error) {
  console.error("Migrasi gagal:", error.message || error.code);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
