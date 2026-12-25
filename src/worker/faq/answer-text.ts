import type { FaqBlock, FaqInline } from "../../shared/faq";

export const HIDDEN_PHONE = "[nomor HP disembunyikan]";

/*
 * Nomor HP tidak boleh tampil di FAQ, walau tidak sengaja ditulis di sheet. Yang disembunyikan:
 * - tautan WhatsApp (wa.me/..., api.whatsapp.com/...);
 * - nomor seluler Indonesia: diawali +62 8, 62 8, atau 08, boleh berspasi, titik, atau tanda hubung.
 */
const WHATSAPP_LINK = /\b(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com)\/\S*/gi;
const MOBILE_NUMBER = /(?<![\d+])(?:\+62|62|0)[\s.-]?8(?:[\s.-]?\d){7,11}(?!\d)/g;

export function hidePhoneNumbers(text: string): string {
  return text.replace(WHATSAPP_LINK, HIDDEN_PHONE).replace(MOBILE_NUMBER, HIDDEN_PHONE);
}

// Hanya alamat yang tertulis apa adanya yang menjadi tautan, jadi teks tautan selalu sama dengan tujuannya.
const LINK = /https:\/\/[^\s<>"'`]+|[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/;

/** Alamat https yang sah, atau null. Hanya https: http, javascript:, data:, dan sejenisnya tidak pernah jadi tautan. */
function toSafeHttpsUrl(text: string): string | null {
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Satu baris teks menjadi potongan biasa dan tautan. */
export function toInlines(line: string): FaqInline[] {
  const parts: FaqInline[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && !last.href) last.text += text;
    else parts.push({ text });
  };

  let cursor = 0;
  for (const match of line.matchAll(LINK)) {
    const start = match.index;
    const raw = match[0];
    const candidate = raw.startsWith("https://") ? raw.replace(TRAILING_PUNCTUATION, "") : raw;
    const href =
      candidate.includes("@") && !candidate.startsWith("https://") ? `mailto:${candidate}` : toSafeHttpsUrl(candidate);

    pushText(line.slice(cursor, start));
    if (href) parts.push({ text: candidate, href });
    else pushText(candidate);
    cursor = start + candidate.length;
  }
  pushText(line.slice(cursor));
  return parts;
}

const LIST_ITEM = /^\s*[-•*]\s+/;

/**
 * Isi sel Jawaban menjadi paragraf dan poin:
 * - setiap baris (Alt+Enter di Google Sheets) menjadi paragraf sendiri;
 * - baris berurutan yang diawali "- ", "• ", atau "* " menjadi satu daftar poin;
 * - baris kosong diabaikan.
 */
export function toAnswerBlocks(text: string): FaqBlock[] {
  const blocks: FaqBlock[] = [];
  for (const rawLine of hidePhoneNumbers(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (LIST_ITEM.test(line)) {
      const item = toInlines(line.replace(LIST_ITEM, ""));
      const last = blocks[blocks.length - 1];
      if (last?.kind === "list") last.items.push(item);
      else blocks.push({ kind: "list", items: [item] });
    } else {
      blocks.push({ kind: "paragraph", content: toInlines(line) });
    }
  }
  return blocks;
}
