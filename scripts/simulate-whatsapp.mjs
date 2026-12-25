// `npm run dev:whatsapp -- "VERIF 7K3M-9QXT" 081234567890`: pura-pura menjadi Meta yang meneruskan pesan WhatsApp,
// supaya verifikasi bisa dicoba di laptop tanpa bot. Hanya mengirim ke server di laptop ini.
import { createHmac } from "node:crypto";

const [text, phone = ""] = process.argv.slice(2);
const secret = process.env.WHATSAPP_APP_SECRET;
const from = phone.replace(/\D/g, "").replace(/^0/, "62").replace(/^8/, "628");

if (!text || !from) {
  console.error('Cara pakai: npm run dev:whatsapp -- "VERIF XXXX-XXXX" 081234567890');
  process.exit(1);
}
if (!secret) {
  console.error("WHATSAPP_APP_SECRET belum diisi di .env.");
  process.exit(1);
}

const body = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { messages: [{ from, type: "text", text: { body: text } }] } }] }],
});
const signature = createHmac("sha256", secret).update(body).digest("hex");

try {
  const response = await fetch("http://127.0.0.1:8787/api/webhooks/whatsapp", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${signature}` },
    body,
  });
  console.log(
    response.ok
      ? "Pesan diterima server. Lihat hasilnya di halaman verifikasi."
      : `Server menjawab ${response.status}. Lihat alasannya di terminal backend.`,
  );
  if (!response.ok) process.exitCode = 1;
} catch {
  console.error("Server belum jalan. Jalankan `npm run dev` dulu.");
  process.exitCode = 1;
}
