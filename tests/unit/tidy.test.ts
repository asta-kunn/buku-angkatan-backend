import { describe, expect, it } from "vitest";
import { campusName, campusNamer } from "../../src/worker/sheet/campus-names";
import { csvToMembers } from "../../src/worker/sheet/to-members";
import {
  companyKey,
  fixNameCase,
  fixTitleCase,
  tidyCell,
  tidyGroup,
  tidyNickname,
  unifySpellings,
} from "../../src/worker/sheet/tidy";

describe("tidyCell", () => {
  it.each(["-", "--", "–", "—", ".", "?", "n/a", "NA", "None", "null", "tidak ada", "Belum ada", "kosong"])(
    "%j berarti kosong",
    (v) => expect(tidyCell(v)).toBe(""),
  );
  it("spasi ganda, tab, dan baris baru menjadi satu spasi", () =>
    expect(tidyCell("  Bank \t Contoh\nJakarta  ")).toBe("Bank Contoh Jakarta"));
  it("isian biasa tetap", () => expect(tidyCell("Tidak Ada Kepanjangan Ltd")).toBe("Tidak Ada Kepanjangan Ltd"));
});

describe("huruf besar-kecil", () => {
  it.each([
    ["BUDI SANTOSO", "Budi Santoso"],
    ["budi santoso", "Budi Santoso"],
    ["SITI NUR'AINI", "Siti Nur'Aini"],
    ["McDonald Budi", "McDonald Budi"],
    ["Budi santoso", "Budi santoso"],
  ])("nama %j", (v, out) => expect(fixNameCase(v)).toBe(out));
  it.each([
    ["hukum", "Hukum"],
    ["EKONOMI DAN STUDI PEMBANGUNAN", "Ekonomi dan Studi Pembangunan"],
    ["upn veteran jakarta", "UPN Veteran Jakarta"],
    ["Ilmu Ekonomi & Studi Pembangunan", "Ilmu Ekonomi & Studi Pembangunan"],
  ])("judul %j", (v, out) => expect(fixTitleCase(v)).toBe(out));
  it.each([
    ["bank bjb", "Bank BJB"],
    ["tiket.com", "Tiket.com"],
    ["pt bank contoh (persero) tbk", "PT Bank Contoh (Persero) Tbk"],
    ["KSEI", "KSEI"],
    ["DPR RI", "DPR RI"],
    ["LPPOM MUI", "LPPOM MUI"],
  ])("tempat kerja %j (huruf besar semua dibiarkan, biasanya singkatan)", (v, out) =>
    expect(fixTitleCase(v, { keepUpper: true })).toBe(out),
  );
});

describe("penyeragaman ejaan", () => {
  it("memakai tulisan yang paling sering, bila seri yang terlengkap", () => {
    const company = unifySpellings(
      [
        "PT Bank Contoh (Persero) Tbk",
        "Bank Contoh",
        "PT Bank Contoh (Persero) Tbk",
        "Pertamina",
        "Pertamina (Persero)",
      ],
      companyKey,
    );
    expect(company("Bank Contoh")).toBe("PT Bank Contoh (Persero) Tbk");
    expect(company("Pertamina")).toBe("Pertamina (Persero)");
    expect(company("Lain")).toBe("Lain");
    expect(company("")).toBe("");
  });
  it("kampus: singkatan, nama pendek, dan salah ketik menjadi nama baku", () => {
    expect(campusName("Diponegoro")).toBe("Universitas Diponegoro");
    expect(campusName("UGM")).toBe("Universitas Gadjah Mada");
    expect(campusName("Universitas Padjajaran")).toBe("Universitas Padjadjaran");
    expect(campusName("Universitas brawjiya")).toBe("Universitas Brawijaya");
    expect(campusName("Insitut Teknologi Sepuluh Nopember (ITS)")).toBe("Institut Teknologi Sepuluh Nopember");
    expect(campusName("Institut Pertanian Bogor")).toBe("IPB University");
    expect(campusName("Unsoed")).toBe("Universitas Jenderal Soedirman");
    expect(campusName("Telkom University")).toBe("Telkom University");
    expect(campusName("universitas contoh raya")).toBe("Universitas Contoh Raya");
  });
  it("kampus yang tidak ada di daftar ikut ejaan orang lain", () => {
    const campus = campusNamer(["Universitas Contoh Raya", "Universitas Contoh Raya", "Contoh Raya"]);
    expect(campus("Contoh Raya")).toBe("Universitas Contoh Raya");
    expect(campus("Universitas Telkom Purwokerto")).toBe("Universitas Telkom Purwokerto");
  });
});

describe("panggilan dan grup", () => {
  it.each([
    ["Aa/Bb", "Aa / Bb"],
    ["aa / bb", "Aa / Bb"],
    ["Aa, Bb Cc", "Aa / Bb Cc"],
    ["Budi", "Budi"],
  ])("panggilan %j", (v, out) => expect(tidyNickname(v)).toBe(out));
  it.each([
    ["3", "3"],
    ["03", "3"],
    ["Grup 3", "3"],
    ["group 12", "12"],
    ["3.0", "3"],
    ["Merah", "Merah"],
  ])("grup %j", (v, out) => expect(tidyGroup(v)).toBe(out));
});

describe("csvToMembers merapikan isi sheet tanpa mengubah sheet", () => {
  const csv = [
    "No,Full Name,Nickname,Group No,S1 Major,Universitas contoh,S2 Major,S2 University,Company,LinkedIn",
    "1,BUDI SANTOSO,budi/bud,Grup 3,hukum,Diponegoro,-,tidak ada,bank bjb,Budi Santoso",
    "2,Siti Aminah,Siti,3,Hukum,Universitas Diponegoro,,,PT Bank BJB Tbk,",
    "3,Ani,,,Hukum,UGM,,,PT Bank BJB Tbk,",
  ].join("\n");
  const [budi, siti, ani] = csvToMembers(csv);
  it("judul kolom kampus yang tertimpa isian tetap terbaca dari posisinya", () => {
    expect(budi!.education).toEqual(["S1 Hukum, Universitas Diponegoro"]);
    expect(siti!.education).toEqual(["S1 Hukum, Universitas Diponegoro"]);
    expect(ani!.education).toEqual(["S1 Hukum, Universitas Gadjah Mada"]);
  });
  it("nama, panggilan, grup, dan tempat kerja dirapikan", () => {
    expect(budi).toMatchObject({
      fullName: "Budi Santoso",
      nickname: "Budi / Bud",
      group: "3",
      company: "PT Bank BJB Tbk",
    });
  });
  it("LinkedIn berupa nama menjadi pencarian yang ditandai", () => {
    expect(budi!.links).toEqual([
      {
        kind: "linkedin",
        url: "https://www.linkedin.com/search/results/people/?keywords=Budi+Santoso",
        search: true,
      },
    ]);
  });
  it("kolom di kanan jurusan yang sudah dikenali tidak dipakai sebagai kampus", () => {
    const [m] = csvToMembers("No,Full Name,S1 Major,Company\n1,Budi,Hukum,Bank Contoh");
    expect(m).toMatchObject({ education: ["S1 Hukum"], company: "Bank Contoh" });
  });
});
