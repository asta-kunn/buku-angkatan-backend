// Merakit server menjadi dist/server.cjs.
import { build } from "esbuild";
import { bundle } from "./bundle.mjs";

await build(bundle);
