import { describe, expect, it } from "vitest";
import { parseCsv } from "../../src/worker/sheet/parse-csv";

describe("parseCsv", () => {
  it("membaca kutip, koma di dalam kutip, kutip ganda, dan CRLF", () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3')).toEqual([
      ["a", "b, c", 'd "e"'],
      ["1", "2", "3"],
    ]);
  });
  it("membaca baris baru di dalam sel berkutip", () => {
    expect(parseCsv('"x\ny",z')).toEqual([["x\ny", "z"]]);
  });
  it("mengabaikan BOM di awal berkas", () => {
    expect(parseCsv("\uFEFFNo,Nama")).toEqual([["No", "Nama"]]);
  });
  it("sel kosong tetap terhitung", () => {
    expect(parseCsv("1,,\n")).toEqual([["1", "", ""], [""]]);
  });
});
