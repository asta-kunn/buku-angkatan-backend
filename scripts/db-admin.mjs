// `npm run db:admin -- nama@gmail.com`: jadikan akun itu admin di pcpm41_stg. Tambahkan `cabut` untuk mencabutnya.
// `npm run db:admin:prod -- nama@gmail.com`: sama, di pcpm41. Alamat database sama dengan yang dipakai migrasi.
import pg from "pg";
import { migrationUrlProblem, PRODUCTION, STAGING } from "./migrate.mjs";
import { setRole } from "./set-admin.mjs";

const [environment, email, action, ...rest] = process.argv.slice(2);
const target = environment === "production" ? PRODUCTION : STAGING;
const url = process.env[target.variable];
const usage = !email?.includes("@") || (action !== undefined && action !== "cabut") || rest.length > 0;
const problem = usage ? "Cara pakai: npm run db:admin -- nama@gmail.com [cabut]" : migrationUrlProblem(url, target);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const role = action === "cabut" ? "user" : "admin";
const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
// Koneksi yang terputus di tengah jalan sudah dilaporkan lewat query yang gagal.
client.on("error", () => {});
try {
  await client.connect();
  const changed = await setRole(client, target, email, role);
  const state = role === "admin" ? "admin" : "bukan admin";
  console.log(`${email} ${changed ? "sekarang" : "memang sudah"} ${state} di ${target.database}.`);
} catch (error) {
  console.error("Gagal:", error.message || error.code);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
