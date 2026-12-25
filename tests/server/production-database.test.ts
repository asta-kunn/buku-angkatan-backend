import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate, PRODUCTION } from "../../scripts/migrate.mjs";
import { connectAs, startTestDatabase } from "./test-database";

/** deploy/pcpm41.sql tanpa perintah khusus psql (baris yang diawali garis miring terbalik). */
const setup = async () => (await readFile("deploy/pcpm41.sql", "utf8")).replace(/^\\.*$/gm, "");

let database: Awaited<ReturnType<typeof startTestDatabase>>;

beforeAll(async () => {
  database = await startTestDatabase();
  // Keadaan pcpm41 di server sebelum disiapkan: user website adalah pemiliknya.
  await database.pglite.exec(`
    UPDATE pg_database SET datname = 'pcpm41' WHERE datname = current_database();
    CREATE ROLE pcpm41_app LOGIN;
    ALTER DATABASE pcpm41 OWNER TO pcpm41_app;
    GRANT ALL ON SCHEMA public TO pcpm41_app;
  `);
}, 60_000);
afterAll(() => database?.stop());

it("pcpm41.sql menolak database yang sudah berisi tabel", async () => {
  await database.pglite.exec("CREATE TABLE lama (id int)");
  await expect(database.pglite.exec(await setup())).rejects.toThrow("sudah berisi tabel");
  await database.pglite.exec("ROLLBACK; DROP TABLE lama");
});

it("setelah pcpm41.sql dan migrasi, hak user website sama dengan di staging", async () => {
  await database.pglite.exec(await setup());
  const owner = await connectAs(database.url, PRODUCTION.owner);
  expect(await migrate(owner, PRODUCTION)).toEqual(["20261224000000000_initial-schema"]);
  await owner.end();

  const app = await connectAs(database.url, "pcpm41_app");
  await app.query("INSERT INTO users (google_sub, email) VALUES ('google-1', 'contoh@example.com')");
  await app.query("UPDATE users SET last_login_at = now()");
  await app.query("INSERT INTO audit_logs (event, outcome, actor_type) VALUES ('uji', 'success', 'system')");
  for (const sql of [
    "UPDATE audit_logs SET event = 'lain'",
    "DELETE FROM audit_logs",
    "DROP TABLE audit_logs",
    "CREATE TABLE lain (id int)",
    "SELECT * FROM migration_history.migrations",
  ]) {
    await expect(app.query(sql), sql).rejects.toThrow(/permission denied|must be owner/);
  }
  await app.end();
});
