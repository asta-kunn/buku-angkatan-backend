import { describe, expect, it } from "vitest";
import { keysMatch } from "../../src/worker/security/keys-match";

const KEY = "abcdefghijklmnopqrstuvwxyz012345";

describe("keysMatch", () => {
  it("menerima kunci yang sama persis", async () => expect(await keysMatch(KEY, KEY)).toBe(true));
  it.each([null, "", "salah", KEY + "x", KEY.slice(0, -1), KEY.toUpperCase()])("menolak %j", async (v) =>
    expect(await keysMatch(v, KEY)).toBe(false),
  );
  it("batas panjang bisa diatur (sandi pengelola: 16)", async () => {
    const password = "0123456789abcdef";
    expect(await keysMatch(password, password)).toBe(false);
    expect(await keysMatch(password, password, 16)).toBe(true);
    expect(await keysMatch(password.slice(1), password.slice(1), 16)).toBe(false);
  });
  it("menolak semua bila kunci server belum diatur atau terlalu pendek", async () => {
    expect(await keysMatch("apa saja", undefined)).toBe(false);
    expect(await keysMatch("pendek", "pendek")).toBe(false);
  });
});
