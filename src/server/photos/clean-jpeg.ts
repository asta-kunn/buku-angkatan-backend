const SOF_BASELINE = 0xc0;
const SOF_PROGRESSIVE = 0xc2;
const START_OF_SCAN = 0xda;
const END_OF_IMAGE = Buffer.from([0xff, 0xd9]);

/** Bagian yang dibutuhkan untuk menggambar: ukuran, tabel Huffman dan kuantisasi, jarak restart, JFIF, Adobe. */
const KEPT = new Set([SOF_BASELINE, SOF_PROGRESSIVE, 0xc4, 0xdb, 0xdd, 0xe0, 0xee]);

/**
 * Periksa bahwa isi berkas benar-benar JPEG persegi berukuran `side`, lalu susun ulang tanpa data tambahan seperti
 * EXIF (lokasi pengambilan foto) dan tanpa isi di belakang gambar. null bila bukan.
 *
 * Browser sudah membuang data itu saat mengecilkan foto. Ini menjaga unggahan yang tidak lewat halaman kita.
 */
export function cleanJpeg(input: Buffer, side: number): Buffer | null {
  if (input.length < 4 || input.readUInt16BE(0) !== 0xffd8) return null;
  const kept = [input.subarray(0, 2)];
  let sizeMatches = false;

  for (let at = 2; at + 4 <= input.length;) {
    if (input[at] !== 0xff) return null;
    const marker = input[at + 1]!;
    const end = at + 2 + input.readUInt16BE(at + 2);
    if (end <= at + 3 || end > input.length) return null;

    if (marker === START_OF_SCAN) {
      const finish = input.indexOf(END_OF_IMAGE, end);
      if (!sizeMatches || finish < 0) return null;
      return Buffer.concat([...kept, input.subarray(at, finish + 2)]);
    }
    if (marker === SOF_BASELINE || marker === SOF_PROGRESSIVE) {
      if (end - at < 9) return null;
      sizeMatches = input.readUInt16BE(at + 5) === side && input.readUInt16BE(at + 7) === side;
      if (!sizeMatches) return null;
    }
    if (KEPT.has(marker)) kept.push(input.subarray(at, end));
    at = end;
  }
  return null;
}
