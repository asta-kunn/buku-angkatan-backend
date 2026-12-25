// `npm run dev`: menjalankan server di laptop, dan memulainya ulang tiap kali kode disimpan.
// Secret dibaca dari .env. Tampilannya dijalankan dari repo buku-angkatan (`npm run dev:backend`).
import { spawn } from "node:child_process";
import { join } from "node:path";
import { context } from "esbuild";
import { bundle, root } from "./bundle.mjs";

// Di laptop alamatnya selalu ini, jadi isian .env untuk staging tidak ikut terpakai.
const env = {
  ...process.env,
  SITE_ORIGIN: "http://localhost:5173",
  HOST: "127.0.0.1",
  PORT: "8787",
  CLIENT_IP_HEADER: "",
  CACHE_DIR: join(root, ".cache"),
};

let server;
let restarting = Promise.resolve();
let stopping = false;

/** Tunggu proses lama benar-benar berhenti dulu, supaya port-nya sudah bebas. */
async function restart() {
  const old = server;
  server = undefined;
  if (old && old.exitCode === null && old.signalCode === null) {
    const exited = new Promise((resolve) => old.once("exit", resolve));
    old.kill();
    await exited;
  }
  if (stopping) return;
  const current = spawn(process.execPath, ["--env-file-if-exists=.env", "--enable-source-maps", bundle.outfile], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  server = current;
  current.once("exit", (code) => {
    if (server !== current || stopping) return;
    console.error(`Server berhenti (kode ${code}). Betulkan .env lalu jalankan ulang, atau simpan perbaikan kode.`);
  });
}

const bundler = await context({
  ...bundle,
  logLevel: "warning",
  plugins: [
    {
      name: "mulai-ulang",
      setup(build) {
        build.onEnd((result) => {
          if (result.errors.length === 0) restarting = restarting.then(restart);
        });
      },
    },
  ],
});
await bundler.watch();

async function stop() {
  if (stopping) return;
  stopping = true;
  await restarting;
  server?.kill();
  await bundler.dispose();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
