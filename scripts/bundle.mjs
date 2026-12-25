// Pengaturan esbuild, dipakai build.mjs dan dev.mjs.
// Hasilnya satu berkas berisi server beserta paketnya, jadi mesin tujuan cukup punya Node.
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));

export const bundle = {
  absWorkingDir: root,
  entryPoints: ["src/server/main.ts"],
  outfile: "dist/server.cjs",
  bundle: true,
  platform: "node",
  target: "node22",
  // CommonJS, karena sebagian paket Node masih memakai require().
  format: "cjs",
  sourcemap: true,
  logLevel: "info",
};
