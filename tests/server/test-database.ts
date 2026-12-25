import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Client } from "pg";
import { STAGING } from "../../scripts/migrate.mjs";

export const APP_USER = "pcpm41_stg_app";

type QueryQueue = {
  enqueue(handlerId: number, message: Uint8Array, onData: (data: Uint8Array) => void): Promise<number>;
};

/** Potongan satu query berparameter: Parse, Bind, Describe, Execute, Close. Penutupnya Sync. */
const QUERY_PARTS = new Set([..."PBDEC"].map((letter) => letter.charCodeAt(0)));

/**
 * Semua koneksi PGlite berbagi satu sesi, dan pglite-socket mengantrekan tiap potongan query sendiri-sendiri.
 * Akibatnya query serentak bisa menerima hasil milik koneksi lain, atau hasil kosong. Di sini potongannya
 * dikumpulkan dulu supaya satu query dikirim utuh. Postgres asli tidak butuh ini: tiap koneksi punya sesi sendiri.
 */
function keepQueriesWhole(socket: PGLiteSocketServer): void {
  const queue = (socket as unknown as { queryQueue: QueryQueue }).queryQueue;
  const enqueue = queue.enqueue.bind(queue);
  const waiting = new Map<number, Uint8Array[]>();
  queue.enqueue = async (handlerId, message, onData) => {
    const parts = [...(waiting.get(handlerId) ?? []), message];
    if (QUERY_PARTS.has(message[0]!)) {
      waiting.set(handlerId, parts);
      return 0;
    }
    waiting.delete(handlerId);
    return enqueue(handlerId, new Uint8Array(Buffer.concat(parts)), onData);
  };
}

/** Postgres di dalam memori (PGlite) yang disambung lewat jaringan seperti database sungguhan. Tanpa Docker. */
export async function startTestDatabase() {
  const pglite = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: pglite, host: "127.0.0.1", port: 0, maxConnections: 10 });
  keepQueriesWhole(socket);
  await socket.start();
  const url = `postgresql://postgres:uji@${socket.getServerConn()}/${STAGING.database}`;
  let stopped: Promise<void> | undefined;
  return {
    url,
    pglite,
    stop: () => (stopped ??= socket.stop().then(() => pglite.close())),
  };
}

/**
 * Role dan hak akses bawaan, sama dengan buat_pcpm41_stg.sql yang dijalankan admin di server.
 * PGlite hanya punya satu database, jadi database itu diberi nama seperti di staging.
 */
export async function prepareStagingRoles(pglite: PGlite): Promise<void> {
  await pglite.exec(`
    UPDATE pg_database SET datname = '${STAGING.database}' WHERE datname = current_database();
    CREATE ROLE ${STAGING.owner} LOGIN;
    CREATE ROLE ${APP_USER} LOGIN;
    ALTER DATABASE ${STAGING.database} OWNER TO ${STAGING.owner};
    REVOKE ALL ON DATABASE ${STAGING.database} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${STAGING.database} TO ${APP_USER};
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO ${APP_USER};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${STAGING.owner} IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_USER};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${STAGING.owner} IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO ${APP_USER};
  `);
}

/**
 * PGlite selalu login sebagai superuser, jadi role yang diuji dipasang dengan SET ROLE.
 * Semua koneksi PGlite berbagi satu sesi: role ini berlaku untuk semuanya, sampai ada SET ROLE berikutnya.
 */
export async function connectAs(url: string, role: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query(`SET ROLE ${role}`);
  return client;
}

/** Jalankan SQL sebagai superuser, lalu kembalikan role ke user website. */
export async function execAsAdmin(pglite: PGlite, sql: string): Promise<void> {
  await pglite.exec("RESET ROLE");
  try {
    await pglite.exec(sql);
  } finally {
    await pglite.exec(`SET ROLE ${APP_USER}`);
  }
}
