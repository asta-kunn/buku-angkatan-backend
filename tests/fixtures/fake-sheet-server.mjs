// Pengganti Google Sheets untuk tes browser, supaya tes tidak bergantung pada data asli dan internet.
//   GET /sheet.csv              tab data angkatan contoh (fixtures/sheet.csv)
//   GET /faq.csv                tab FAQ contoh (fixtures/faq.csv)
//   GET /set-mode?mode=normal   normal | failing (500) | private (halaman login HTML) | updated (nomor 1 terisi)
//                               | faq-broken (hanya tab FAQ: kolom wajib hilang)
//   GET /request-count          berapa kali /sheet.csv diminta
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_SHEET_PORT ?? 4011);
const original = readFileSync(new URL("./sheet.csv", import.meta.url), "utf8");
const faq = readFileSync(new URL("./faq.csv", import.meta.url), "utf8");
const updated = original.replace(/^1,,,,,,,,,,,,,$/m, "1,Contoh Baru Satu,Baru,2,,,,,,,,,,");
if (updated === original) throw new Error("Baris nomor 1 di sheet.csv harus kosong untuk mode updated.");

let mode = "normal";
let requestCount = 0;

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/set-mode") {
    mode = url.searchParams.get("mode") ?? "normal";
    return res.end(mode);
  }
  if (url.pathname === "/request-count") return res.end(String(requestCount));
  if (url.pathname === "/faq.csv") {
    if (mode === "failing") return res.writeHead(500).end("rusak");
    if (mode === "private") return res.writeHead(200, { "Content-Type": "text/html" }).end("<html>Masuk</html>");
    const body = mode === "faq-broken" ? "Topik,Isi\nx,y\n" : faq;
    return res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" }).end(body);
  }
  if (url.pathname !== "/sheet.csv") return res.writeHead(404).end();

  requestCount++;
  if (mode === "failing") return res.writeHead(500).end("rusak");
  if (mode === "private") return res.writeHead(200, { "Content-Type": "text/html" }).end("<html>Masuk</html>");
  res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8" }).end(mode === "updated" ? updated : original);
}).listen(PORT, "127.0.0.1", () => console.log(`Sheet tiruan siap di http://127.0.0.1:${PORT}/sheet.csv`));
