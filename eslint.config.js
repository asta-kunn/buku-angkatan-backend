import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const forbid = (group, message) => ({ "no-restricted-imports": ["error", { patterns: [{ group, message }] }] });

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{js,mjs,ts}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    // src/worker masih dipakai situs online di Cloudflare, jadi tidak boleh bergantung pada kode khusus Node.
    files: ["src/worker/**/*.ts"],
    rules: forbid(["**/server", "**/server/**"], "src/worker hanya boleh memakai src/shared."),
  },
  {
    files: ["src/shared/**/*.ts"],
    rules: forbid(
      ["**/server", "**/server/**", "**/worker", "**/worker/**"],
      "src/shared tidak boleh bergantung pada server atau worker.",
    ),
  },
]);
