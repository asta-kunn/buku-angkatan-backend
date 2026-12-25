import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate, migrationUrlProblem, PRODUCTION, STAGING } from "../../scripts/migrate.mjs";
import { recordAudit, type AuditEntry } from "../../src/server/audit/record-audit";
import type { DbConnection } from "../../src/server/db/connection";
import { openDatabase, type Database } from "../../src/server/db/database";
import { fingerprintPhone } from "../../src/server/security/phone-fingerprint";
import { APP_USER, connectAs, execAsAdmin, prepareStagingRoles, startTestDatabase } from "./test-database";

const PHONE_KEY = "kunci-nomor-hp-uji-yang-lebih-dari-32-karakter";

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Client;
let db: Database;

beforeAll(async () => {
  database = await startTestDatabase();
  await prepareStagingRoles(database.pglite);
  const owner = await connectAs(database.url, STAGING.owner);
  expect(await migrate(owner, STAGING)).toEqual(["20261224000000000_initial-schema"]);
  expect(await migrate(owner, STAGING)).toEqual([]);
  await owner.end();
  app = await connectAs(database.url, APP_USER);
  db = openDatabase(database.url);
}, 60_000);
afterAll(async () => {
  await db?.close();
  await app?.end();
  await database?.stop();
});
beforeEach(() => execAsAdmin(database.pglite, "TRUNCATE audit_logs, users RESTART IDENTITY CASCADE"));

const addUser = "INSERT INTO users (google_sub, email) VALUES ($1, $2) RETURNING id";
const count = async (table: "users" | "audit_logs") =>
  (await database.pglite.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
const lastLog = async () =>
  (await database.pglite.query<Record<string, unknown>>("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1")).rows[0]!;

const entry: AuditEntry = { event: "account.created", outcome: "success", actor: { type: "system" } };

describe("alamat migrasi", () => {
  it.each([
    undefined,
    "",
    "bukan-alamat",
    "mysql://u:RAHASIA@localhost/pcpm41_stg",
    "postgresql://u:RAHASIA@localhost/pcpm41",
    "postgresql://u:RAHASIA@localhost/pcpm41_stg_lain",
    "postgresql://u:RAHASIA@localhost/rifqi_db",
    "postgresql://u:RAHASIA@localhost",
  ])("%s ditolak tanpa menampilkan isinya", (url) => {
    expect(migrationUrlProblem(url, STAGING)).toContain("MIGRATION_DATABASE_URL");
    expect(migrationUrlProblem(url, STAGING)).not.toContain("RAHASIA");
  });

  it("pcpm41_stg diterima", () => {
    expect(migrationUrlProblem("postgresql://pcpm41_stg_owner:x@localhost:5433/pcpm41_stg", STAGING)).toBeNull();
  });

  it("alamat staging dan produksi tidak bisa tertukar", () => {
    const production = "postgresql://pcpm41_owner:x@localhost:5433/pcpm41";
    expect(migrationUrlProblem(production, PRODUCTION)).toBeNull();
    expect(migrationUrlProblem(production, STAGING)).toContain("pcpm41_stg");
    expect(migrationUrlProblem("postgresql://pcpm41_stg_owner:x@localhost:5433/pcpm41_stg", PRODUCTION)).toBe(
      "MIGRATION_DATABASE_URL_PROD harus menuju database pcpm41.",
    );
  });

  it("migrasi produksi ditolak di database staging", async () => {
    await expect(migrate(app, PRODUCTION)).rejects.toThrow("bukan pcpm41.");
  });

  it("selain pemilik tabel ditolak", async () => {
    await expect(migrate(app, STAGING)).rejects.toThrow(STAGING.owner);
  });

  it("database lain ditolak walau alamatnya terlihat benar", async () => {
    const other = await startTestDatabase();
    const client = await connectAs(other.url, "postgres");
    await expect(migrate(client, STAGING)).rejects.toThrow("bukan pcpm41_stg");
    await client.end();
    await other.stop();
  });
});

describe("hak akses user website", () => {
  it("semua tes di berkas ini berjalan sebagai user website, bukan superuser", async () => {
    for (const connection of [app, db] as DbConnection[]) {
      expect((await connection.query('SELECT current_user AS "user"')).rows).toEqual([{ user: APP_USER }]);
    }
  });

  it("bisa membaca dan mengubah tabel biasa", async () => {
    const { rows } = await app.query(addUser, ["google-1", "contoh@example.com"]);
    await app.query("INSERT INTO profiles (user_id, bio) VALUES ($1, $2)", [rows[0].id, "Contoh"]);
    await app.query("UPDATE profiles SET show_whatsapp = true WHERE user_id = $1", [rows[0].id]);
    await app.query("DELETE FROM users WHERE id = $1", [rows[0].id]);
    expect(await count("users")).toBe(0);
  });

  it("audit_logs hanya bisa ditambah dan dibaca", async () => {
    await recordAudit(app, entry);
    expect((await app.query("SELECT event FROM audit_logs")).rows).toEqual([{ event: "account.created" }]);
    for (const sql of [
      "UPDATE audit_logs SET event = 'logout'",
      "DELETE FROM audit_logs",
      "TRUNCATE audit_logs",
      "DROP TABLE audit_logs",
      "ALTER TABLE audit_logs ADD COLUMN x int",
      `GRANT ALL ON audit_logs TO ${APP_USER}; DELETE FROM audit_logs`,
    ]) {
      await expect(app.query(sql), sql).rejects.toThrow(/permission denied|must be owner/);
    }
    expect(await count("audit_logs")).toBe(1);
  });

  it("tidak bisa membuat tabel atau melihat daftar migrasi", async () => {
    await expect(app.query("CREATE TABLE lain (id int)")).rejects.toThrow("permission denied");
    await expect(app.query("SELECT * FROM migration_history.migrations")).rejects.toThrow("permission denied");
  });
});

describe("transaksi", () => {
  it("perubahan data dan catatannya tersimpan bersama", async () => {
    const id = await db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(addUser, ["google-1", "contoh@example.com"]);
      await recordAudit(tx, { ...entry, actor: { type: "user", userId: rows[0]!.id } });
      return rows[0]!.id;
    });
    expect(await count("users")).toBe(1);
    expect(String((await lastLog()).actor_user_id)).toBe(id);
  });

  it("galat setelah mencatat membatalkan keduanya", async () => {
    const failing = db.transaction(async (tx) => {
      await tx.query(addUser, ["google-1", "contoh@example.com"]);
      await recordAudit(tx, entry);
      throw new Error("gagal di tengah");
    });
    await expect(failing).rejects.toThrow("gagal di tengah");
    expect([await count("users"), await count("audit_logs")]).toEqual([0, 0]);
  });

  it("catatan yang gagal membatalkan perubahan data", async () => {
    const failing = db.transaction(async (tx) => {
      await tx.query(addUser, ["google-1", "contoh@example.com"]);
      await recordAudit(tx, { ...entry, outcome: "salah" as "success" });
    });
    await expect(failing).rejects.toThrow("audit_logs_outcome_check");
    expect([await count("users"), await count("audit_logs")]).toEqual([0, 0]);
  });

  it("query gagal yang ditelan tidak dianggap berhasil", async () => {
    const swallowed = db.transaction(async (tx) => {
      await tx.query(addUser, ["google-1", "contoh@example.com"]);
      await tx.query("SELECT 1 / 0").catch(() => {});
    });
    await expect(swallowed).rejects.toThrow("Transaksi dibatalkan");
    expect(await count("users")).toBe(0);
  });

  it("query yang mengantre di belakang transaksi menerima hasilnya sendiri", async () => {
    for (let round = 0; round < 20; round++) {
      const waiting = await db.transaction(async (tx) => {
        await tx.query("SELECT 1");
        const queries = [1, 2, 3].map((n) => db.query<{ n: number }>("SELECT $1::int AS n", [n]));
        // Beri waktu supaya ketiganya sampai di database sebelum transaksi ditutup.
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { queries };
      });
      const results = await Promise.all(waiting.queries);
      expect(results.map(({ rows }) => rows)).toEqual([[{ n: 1 }], [{ n: 2 }], [{ n: 3 }]]);
    }
  });

  it("nilai dikirim sebagai parameter, bukan bagian dari SQL", async () => {
    const nasty = "'); DROP TABLE users; --";
    await db.query(addUser, [nasty, "contoh@example.com"]);
    expect((await db.query<{ google_sub: string }>("SELECT google_sub FROM users")).rows).toEqual([
      { google_sub: nasty },
    ]);
  });
});

describe("recordAudit", () => {
  it("menyimpan semua kolom, nomor HP hanya berupa sidik dan 4 angka terakhir", async () => {
    const phone = fingerprintPhone("0812-3456-7890", PHONE_KEY);
    await recordAudit(db, {
      event: "claim.approved",
      outcome: "success",
      reason: "cocok",
      actor: { type: "user", userId: "7" },
      targetUserId: "8",
      memberNumber: "12",
      phone,
      request: { id: "permintaan-1", ip: "203.0.113.77", userAgent: "x".repeat(2_000) },
      detail: { langkah: 2 },
    });
    const row = await lastLog();
    expect(row).toMatchObject({
      event: "claim.approved",
      outcome: "success",
      reason: "cocok",
      actor_type: "user",
      member_number: "12",
      phone_hmac: phone.hmac,
      phone_last4: "7890",
      ip: "203.0.113.77",
      request_id: "permintaan-1",
      detail: { langkah: 2 },
    });
    expect([String(row.actor_user_id), String(row.target_user_id)]).toEqual(["7", "8"]);
    expect(row.user_agent).toHaveLength(512);
  });

  it("nomor HP, kode, token, dan cookie yang keliru ditulis di detail atau alasan ditutup", async () => {
    await recordAudit(db, {
      ...entry,
      reason: "nomor +62 812-3456-7890 tidak cocok",
      detail: {
        catatan: "hubungi 081234567890 atau 812 3456 7890",
        angka: 81234567890,
        daftar: ["https://wa.me/6281234567890"],
        dalam: { claim_code: "KODE-RAHASIA", session_token: "TOKEN-RAHASIA", Cookie: "COOKIE-RAHASIA" },
        waktu: "2026-12-24 10:00:00",
        alamat: "203.0.113.77",
      },
    });
    const row = await lastLog();
    const digits = JSON.stringify([row.reason, row.detail]).replace(/[\s.-]/g, "");
    expect(digits).not.toMatch(/81234567890|RAHASIA/);
    expect(row.detail).toMatchObject({ waktu: "2026-12-24 10:00:00", alamat: "203.0.113.77" });
  });

  it("IP yang tidak dikenal disimpan kosong, bukan menggagalkan catatan", async () => {
    for (const ip of ["tanpa-ip", "fe80::1%eth0"]) {
      await recordAudit(db, { ...entry, request: { id: "r", ip, userAgent: null } });
      expect((await lastLog()).ip).toBeNull();
    }
  });
});

describe("fingerprintPhone", () => {
  it("penulisan berbeda dari nomor yang sama menghasilkan sidik yang sama", () => {
    const expected = fingerprintPhone("6281234567890", PHONE_KEY);
    for (const phone of ["081234567890", "81234567890", "+62 812-3456-7890"]) {
      expect(fingerprintPhone(phone, PHONE_KEY)).toEqual(expected);
    }
    expect(expected.last4).toBe("7890");
    expect(expected.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintPhone("6281234567890", PHONE_KEY + "x").hmac).not.toBe(expected.hmac);
  });

  it("isian yang bukan nomor ditolak tanpa menampilkan isinya", () => {
    expect(() => fingerprintPhone("08123", PHONE_KEY)).toThrow(/^Nomor HP tidak sah\.$/);
  });
});
