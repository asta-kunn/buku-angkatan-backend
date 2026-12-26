// Memberi atau mencabut peran admin (pengelola). Dipakai db-admin.mjs dan tesnya.
import { assertTarget } from "./migrate.mjs";

/**
 * Akunnya harus sudah pernah masuk dengan Google, karena baris di `users` baru dibuat saat itu.
 * Perubahan dan catatannya di audit_logs tersimpan bersama atau batal bersama.
 * @param {import("pg").Client} client koneksi yang sudah tersambung; pemanggil yang menutupnya
 * @param {import("./migrate.mjs").MigrationTarget} target
 * @param {string} email
 * @param {"user" | "admin"} role
 * @returns {Promise<boolean>} false bila perannya memang sudah begitu
 */
export async function setRole(client, target, email, role) {
  await assertTarget(client, target);
  await client.query("BEGIN");
  try {
    const { rows } = await client.query(
      `SELECT id::text, role, member_number, blocked_at IS NOT NULL AS blocked
       FROM users WHERE lower(email) = lower($1) FOR UPDATE`,
      [email],
    );
    if (rows.length === 0) throw new Error("akun belum ada. Masuk dulu ke situs dengan akun Google itu, lalu ulangi.");
    // Email tidak unik di database: pengenal akun adalah google_sub. Jangan menebak akun mana yang dimaksud.
    if (rows.length > 1) throw new Error("ada lebih dari satu akun dengan email itu.");
    const user = rows[0];
    if (role === "admin" && user.blocked) throw new Error("akun itu sedang diblokir.");

    const changed = user.role !== role;
    if (changed) {
      await client.query("UPDATE users SET role = $2 WHERE id = $1", [user.id, role]);
      await client.query(
        `INSERT INTO audit_logs (event, outcome, actor_type, target_user_id, member_number, detail)
         VALUES ('admin.role_changed', 'success', 'system', $1, $2, $3)`,
        [user.id, user.member_number, JSON.stringify({ from: user.role, to: role })],
      );
    }
    await client.query("COMMIT");
    return changed;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
