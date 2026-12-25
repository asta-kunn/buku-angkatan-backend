import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileKv } from "../../src/server/cache/file-kv";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "buku-angkatan-kv-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

describe("FileKv", () => {
  it("menyimpan, membaca, dan menghapus; kunci yang belum ada menjawab null", async () => {
    const kv = await FileKv.open(dir);
    expect(await kv.get("directory:v1", "json")).toBeNull();
    await kv.put("directory:v1", JSON.stringify({ nama: "Contoh" }));
    expect(await kv.get("directory:v1", "json")).toEqual({ nama: "Contoh" });
    expect(await kv.get("directory:v1")).toBe('{"nama":"Contoh"}');
    await kv.delete("directory:v1");
    await kv.delete("directory:v1");
    expect(await kv.get("directory:v1", "json")).toBeNull();
  });

  it("isi tetap ada setelah dibuka ulang, sisa tulisan yang terputus dibersihkan", async () => {
    await (await FileKv.open(dir)).put("faq:v1", '"lama"');
    await writeFile(join(dir, "faq%3Av1.json.abc.tmp"), "setengah");
    const kv = await FileKv.open(dir);
    expect(await kv.get("faq:v1", "json")).toBe("lama");
    expect(await readdir(dir)).toEqual(["faq%3Av1.json"]);
  });

  it("kunci tidak bisa menunjuk berkas di luar folder", async () => {
    const kv = await FileKv.open(dir);
    await kv.put("../../luar", "1");
    expect(await readdir(dir)).toEqual(["..%2F..%2Fluar.json"]);
  });

  it("expirationTtl: hilang setelah waktunya, dan berkasnya dibersihkan", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const kv = await FileKv.open(dir);
    await kv.put("sementara", "1", { expirationTtl: 900 });
    await kv.put("tetap", "1");
    vi.advanceTimersByTime(899_000);
    expect(await kv.get("sementara")).toBe("1");
    vi.advanceTimersByTime(1_000);
    expect(await kv.get("sementara")).toBeNull();
    await kv.removeExpired();
    expect(await readdir(dir)).toEqual(["tetap.json"]);
  });

  it("berkas rusak dianggap kosong dan bisa ditimpa", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(join(dir, "faq%3Av1.json"), '{"value":');
    const kv = await FileKv.open(dir);
    expect(await kv.get("faq:v1", "json")).toBeNull();
    await kv.put("faq:v1", "1");
    expect(await kv.get("faq:v1", "json")).toBe(1);
  });

  it("baca dan tulis serentak pada kunci yang sama tidak gagal dan tidak pernah terbaca setengah", async () => {
    const kv = await FileKv.open(dir);
    const big = (n: number) => JSON.stringify({ n, isi: "x".repeat(50_000) });
    await kv.put("k", big(0));
    const reads: Promise<unknown>[] = [];
    const writes: Promise<void>[] = [];
    for (let n = 1; n <= 30; n++) {
      writes.push(kv.put("k", big(n)));
      reads.push(kv.get("k", "json"));
    }
    await Promise.all(writes);
    expect((await Promise.all(reads)).map((v) => (v as { n: number }).n)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 1),
    );
    expect(JSON.parse(await readFile(join(dir, "k.json"), "utf8")).value).toBe(big(30));
    expect(await readdir(dir)).toEqual(["k.json"]);
  });
});
