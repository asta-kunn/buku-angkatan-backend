import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { migrate, PRODUCTION, STAGING } from "../../scripts/migrate.mjs";
import { setRole } from "../../scripts/set-admin.mjs";
import { APP_USER, connectAs, prepareStagingRoles, startTestDatabase } from "./test-database";

const EMAIL = "contoh@example.com";

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let owner: Client;

beforeAll(async () => {
  database = await startTestDatabase();
  await prepareStagingRoles(database.pglite);
  owner = await connectAs(database.url, STAGING.owner);
  await migrate(owner, STAGING);
}, 60_000);
afterAll(async () => {
  await owner?.end();
  await database?.stop();
});
beforeEach(async () => {
  await owner.query(`SET ROLE ${STAGING.owner}`);
  await owner.query("TRUNCATE audit_logs, users RESTART IDENTITY CASCADE");
  await addUser("google-1", EMAIL);
  await addUser("google-2", "lain@example.com");
});

const addUser = (sub: string, email: string) =>
  owner.query("INSERT INTO users (google_sub, email) VALUES ($1, $2)", [sub, email]);
const roles = async () =>
  (await owner.query<{ role: string }>("SELECT role FROM users ORDER BY id")).rows.map((row) => row.role);
const logs = async () =>
  (await owner.query("SELECT event, actor_type, target_user_id::int AS target, detail FROM audit_logs ORDER BY id"))
    .rows;

it("memberi lalu mencabut peran admin, hanya untuk akun itu, dan keduanya tercatat", async () => {
  expect(await setRole(owner, STAGING, "Contoh@Example.com", "admin")).toBe(true);
  expect(await roles()).toEqual(["admin", "user"]);
  expect(await setRole(owner, STAGING, EMAIL, "user")).toBe(true);
  expect(await roles()).toEqual(["user", "user"]);
  const log = { event: "admin.role_changed", actor_type: "system", target: 1 };
  expect(await logs()).toEqual([
    { ...log, detail: { from: "user", to: "admin" } },
    { ...log, detail: { from: "admin", to: "user" } },
  ]);
});

it("peran yang sudah sesuai tidak dicatat dua kali", async () => {
  await setRole(owner, STAGING, EMAIL, "admin");
  expect(await setRole(owner, STAGING, EMAIL, "admin")).toBe(false);
  expect(await logs()).toHaveLength(1);
});

it("akun yang belum ada, ganda, atau diblokir ditolak tanpa mengubah apa pun", async () => {
  await expect(setRole(owner, STAGING, "belum@example.com", "admin")).rejects.toThrow("belum ada");
  await addUser("google-3", EMAIL.toUpperCase());
  await expect(setRole(owner, STAGING, EMAIL, "admin")).rejects.toThrow("lebih dari satu");
  await owner.query("UPDATE users SET blocked_at = now() WHERE google_sub = 'google-2'");
  await expect(setRole(owner, STAGING, "lain@example.com", "admin")).rejects.toThrow("diblokir");
  expect(await roles()).toEqual(["user", "user", "user"]);
  expect(await logs()).toEqual([]);
});

it("database yang salah dan user selain pemiliknya ditolak", async () => {
  await expect(setRole(owner, PRODUCTION, EMAIL, "admin")).rejects.toThrow("bukan pcpm41.");
  await owner.query(`SET ROLE ${APP_USER}`);
  await expect(setRole(owner, STAGING, EMAIL, "admin")).rejects.toThrow(STAGING.owner);
});
