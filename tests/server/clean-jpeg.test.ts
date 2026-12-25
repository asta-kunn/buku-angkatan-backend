import { describe, expect, it } from "vitest";
import { cleanJpeg } from "../../src/server/photos/clean-jpeg";
import { jpeg, segment } from "./fake-jpeg";

describe("cleanJpeg", () => {
  it("JPEG berukuran tepat diterima tanpa perubahan", () => {
    expect(cleanJpeg(jpeg(200), 200)).toEqual(jpeg(200));
  });

  it("EXIF, komentar, dan isi di belakang gambar dibuang", () => {
    const exif = segment(0xe1, Buffer.from("Exif\0\0GPS -6.2,106.8"));
    const comment = segment(0xfe, Buffer.from("rahasia"));
    const dirty = Buffer.concat([jpeg(200, exif, comment), Buffer.from("<script>GPS</script>")]);
    expect(cleanJpeg(dirty, 200)).toEqual(jpeg(200));
  });

  it.each([
    ["ukuran lain", jpeg(199)],
    ["PNG", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")],
    ["HTML", Buffer.from("<html><script>alert(1)</script></html>")],
    ["kosong", Buffer.alloc(0)],
    ["hanya pembuka", Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
    ["panjang bagian nol", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])],
    ["panjang bagian melewati berkas", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0])],
    ["terpotong", jpeg(200).subarray(0, -2)],
    [
      "tanpa ukuran",
      Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xda, Buffer.alloc(4)), Buffer.from([0xff, 0xd9])]),
    ],
  ])("%s ditolak", (_name, input) => {
    expect(cleanJpeg(input, 200)).toBeNull();
  });
});
