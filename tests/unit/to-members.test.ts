import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanCell, SheetFormatError } from "../../src/worker/sheet/columns";
import { csvToMembers, toContactUrl } from "../../src/worker/sheet/to-members";

const sheet = readFileSync(new URL("../fixtures/sheet.csv", import.meta.url), "utf8");
const members = csvToMembers(sheet);
const byNumber = (n: string) => members.find((m) => m.number === n)!;

describe("cleanCell", () => {
  it.each(["", "  ", "N/A", "n/a", "NA", "-", undefined])("mengosongkan %j", (v) => expect(cleanCell(v)).toBe(""));
  it("memangkas spasi", () => expect(cleanCell("  EY ")).toBe("EY"));
});

describe("toContactUrl", () => {
  it.each([
    ["081234567890", "https://wa.me/6281234567890"],
    ["85211112222", "https://wa.me/6285211112222"],
    ["wa.me/6281299998888?s=p", "https://wa.me/6281299998888"],
    ["+62 812-3456-7890", "https://wa.me/6281234567890"],
    ["wa.me/6282200001111\\", "https://wa.me/6282200001111"],
  ])("WhatsApp %s", (v, url) => expect(toContactUrl("whatsapp", v)).toBe(url));
  it.each(["12345", "nomor saya", "1234567890123456789"])("WhatsApp tidak valid %s", (v) =>
    expect(toContactUrl("whatsapp", v)).toBeNull(),
  );
  it.each([
    ["https://id.linkedin.com/in/abc", "https://www.linkedin.com/in/abc"],
    ["www.linkedin.com/in/abc?utm=x", "https://www.linkedin.com/in/abc"],
    ["http://linkedin.com/in/abc-123/", "https://www.linkedin.com/in/abc-123"],
    ["https://www.linkedin.com/in/r%C3%AFzki?originalSubdomain=id", "https://www.linkedin.com/in/r%C3%AFzki"],
  ])("LinkedIn %s", (v, url) => expect(toContactUrl("linkedin", v)).toBe(url));
  it.each([
    ["linkedin budi", "budi"],
    ["Budi Santoso", "Budi Santoso"],
    ["Budi Santoso | Analyst", "Budi Santoso"],
  ])("LinkedIn berupa nama %j menjadi pencarian", (v, keywords) =>
    expect(toContactUrl("linkedin", v)).toBe(
      `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords })}`,
    ),
  );
  it.each(["linkedin", "x", "linkedin.com", "linkedin.com/feed", "budi@mail.com", "https://evil.com/budi"])(
    "LinkedIn tidak bisa dibaca %j",
    (v) => expect(toContactUrl("linkedin", v)).toBeNull(),
  );
  it("WhatsApp dari link api.whatsapp.com", () =>
    expect(toContactUrl("whatsapp", "https://api.whatsapp.com/send?phone=6281234567890&text=hai")).toBe(
      "https://wa.me/6281234567890",
    ));
  it("Instagram ditulis huruf kecil", () =>
    expect(toContactUrl("instagram", "@Budi.Santoso")).toBe("https://instagram.com/budi.santoso"));
  it.each([
    ["@contoh_x", "https://instagram.com/contoh_x"],
    ["instagram.com/abc.def", "https://instagram.com/abc.def"],
    ["https://www.instagram.com/abc/?hl=id", "https://instagram.com/abc"],
  ])("Instagram %s", (v, url) => expect(toContactUrl("instagram", v)).toBe(url));
  it.each(["ig budi", "javascript:alert(1)", '"><script>', "@"])("Instagram tidak valid %j", (v) =>
    expect(toContactUrl("instagram", v)).toBeNull(),
  );
  it("isian jahil tidak pernah menghasilkan tautan ke situs lain", () => {
    const hosts = { instagram: "instagram.com", linkedin: "www.linkedin.com", whatsapp: "wa.me" } as const;
    const tricky = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)//linkedin.com/x",
      "data:text/html,<script>",
      "https://evil.com/linkedin.com/in/x",
      "linkedin.com.evil.com/in/x",
      "linkedin.com/@evil.com",
      "linkedin.com/\\evil.com",
      "linkedin.com//evil.com/x",
      "linkedin.com/in/x#@evil.com",
      'linkedin.com/in/x"onmouseover=alert(1)',
      "instagram.com/../../evil.com",
      "instagram.com/@evil.com",
      "@a.b@evil.com",
      "<img src=x onerror=alert(1)>",
      "wa.me/+62 812 3456 7890 https://evil.com",
      "62812javascript:3456",
    ];
    for (const kind of ["instagram", "linkedin", "whatsapp"] as const)
      for (const value of tricky) {
        const url = toContactUrl(kind, value);
        if (!url) continue;
        const parsed = new URL(url);
        expect(parsed.protocol, url).toBe("https:");
        expect(parsed.hostname, url).toBe(hosts[kind]);
        if (parsed.pathname.startsWith("/search/")) expect([...parsed.searchParams.keys()], url).toEqual(["keywords"]);
        expect(parsed.username + parsed.password, url).toBe("");
        expect(url, url).not.toMatch(/[<>"'\s]/);
      }
  });
  it("semua tautan dari sheet contoh berawalan https ke situs yang benar", () => {
    for (const m of members)
      for (const link of m.links) expect(link.url).toMatch(/^https:\/\/(wa\.me|www\.linkedin\.com|instagram\.com)\//);
  });
});

describe("csvToMembers", () => {
  it("melewati judul dan baris tanpa nomor, menyimpan nomor kosong", () => {
    expect(members.map((m) => m.number)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(members.filter((m) => m.fullName).length).toBe(4);
  });
  it("menyusun pendidikan, tempat kerja, dan tautan", () => {
    expect(byNumber("2")).toEqual({
      number: "2",
      fullName: "Contoh Satu Dua",
      nickname: "Satu",
      group: "2",
      education: ["S1 Akuntansi, Universitas Contoh"],
      company: "PT Contoh, Tbk.",
      links: [
        { kind: "instagram", url: "https://instagram.com/contoh.satu" },
        { kind: "linkedin", url: "https://www.linkedin.com/in/contoh-satu" },
        { kind: "whatsapp", url: "https://wa.me/6281234567890" },
      ],
    });
    expect(byNumber("4").education).toEqual(["S1 Teknik, Institut Contoh", "S2 Komputasi, University of Example"]);
    expect(byNumber("4").links).toEqual([
      {
        kind: "linkedin",
        url: `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords: "empat" })}`,
        search: true,
      },
      { kind: "whatsapp", url: "https://wa.me/6281299998888" },
    ]);
  });
  it("isian N/A dan - tidak tampil", () => {
    expect(byNumber("5")).toMatchObject({ education: [], company: "", nickname: "" });
  });
  it("nomor tanpa nama dianggap kosong walau kolom lain terisi", () => {
    expect(byNumber("6")).toMatchObject({ fullName: "", nickname: "", group: "", education: [] });
  });
  it("isian kontak mentah tidak ikut terkirim", () => {
    expect(JSON.stringify(members)).not.toMatch(/081234567890|ig empat|linkedin empat/);
  });
  it("kolom dikenali dari judulnya walau urutannya diubah", () => {
    const moved = csvToMembers("Nickname,Whatsapp No,No,Full Name\nBudi,081211112222,9,Budi Santoso");
    expect(moved).toEqual([
      {
        number: "9",
        fullName: "Budi Santoso",
        nickname: "Budi",
        group: "",
        education: [],
        company: "",
        links: [{ kind: "whatsapp", url: "https://wa.me/6281211112222" }],
      },
    ]);
  });
  it("menolak sheet tanpa kolom wajib", () => {
    expect(() => csvToMembers("Nomor,Nama\n1,Budi")).toThrow(SheetFormatError);
    expect(() => csvToMembers("Nomor,Nama\n1,Budi")).toThrow('"No", "Full Name"');
  });
  it("sheet tanpa baris judul ditolak", () => {
    expect(() => csvToMembers("")).toThrow(SheetFormatError);
  });
  it("sheet hanya berisi judul menjadi daftar kosong", () => {
    expect(csvToMembers("No,Full Name\n")).toEqual([]);
  });
});
