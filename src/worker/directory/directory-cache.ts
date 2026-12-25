import type { Member } from "../../shared/directory";
import { createSheetCache } from "../cache/sheet-cache";
import { SheetFormatError } from "../sheet/columns";
import { csvToMembers } from "../sheet/to-members";

/**
 * Cache tab data angkatan. Bentuk yang disimpan sama dengan DirectoryResponse.
 * Sheet tanpa satu nomor pun dianggap galat: lebih mungkin salah tab atau sheet terhapus,
 * jadi data lama tetap dipakai.
 */
export const directoryCache = createSheetCache<{ members: Member[] }>({
  key: "directory:v1",
  urlName: "SHEET_CSV_URL",
  parse: (csv) => {
    const members = csvToMembers(csv);
    if (members.length === 0) throw new SheetFormatError("Sheet tidak berisi nomor apa pun.");
    return { members };
  },
});
