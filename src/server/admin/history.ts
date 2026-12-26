import {
  HISTORY_KINDS,
  type AuditEvent,
  type HistoryAccount,
  type HistoryFilter,
  type HistoryRecord,
  type HistoryResponse,
} from "../../shared/admin";
import type { SignedInUser } from "../account/sessions";
import { recordAudit } from "../audit/record-audit";
import { reportCode } from "../claims/claim-code";
import type { Database } from "../db/database";
import type { RequestInfo } from "../http/request-info";

const PAGE_SIZE = 50;

/** Isi pencarian bisa berarti lebih dari satu hal: "123456" adalah nomor punggung atau kode laporan. */
function searchTerms(search: string) {
  const code = /^([0-9a-f]{4})-?([0-9a-f]{2})$/i.exec(search);
  const onlyDigits = /^\d+$/.test(search);
  return {
    memberNumber: onlyDigits ? search : null,
    // Lihat reportCode(): kode laporan adalah awal ID permintaan.
    requestPrefix: code ? (code[1]! + code[2]!).toLowerCase() : null,
    email: search && !onlyDigits ? search : null,
  };
}

const eventsOf = (kind: HistoryFilter["kind"]): AuditEvent[] =>
  kind === "semua"
    ? Object.entries(HISTORY_KINDS).flatMap(([name, events]) => (name === "dibuka" ? [] : [...events]))
    : [...HISTORY_KINDS[kind]];

type Row = {
  id: string;
  occurred_at: Date;
  event: AuditEvent;
  outcome: HistoryRecord["outcome"];
  reason: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  target_user_id: string | null;
  target_email: string | null;
  member_number: string | null;
  phone_last4: string | null;
  ip: string | null;
  request_id: string | null;
  detail: Record<string, unknown>;
};

const accountOf = (id: string | null, email: string | null): HistoryAccount | null => (id ? { id, email } : null);

/**
 * Satu halaman riwayat, terbaru dulu. `before`: ID catatan terakhir dari halaman sebelumnya.
 * Membuka riwayat ikut dicatat (sekali per pencarian, bukan per halaman); tanpa catatan itu, isinya tidak dikirim.
 */
export function readHistory(
  db: Database,
  admin: SignedInUser,
  filter: HistoryFilter,
  before: string | null,
  request: RequestInfo,
): Promise<HistoryResponse> {
  const { memberNumber, requestPrefix, email } = searchTerms(filter.search);
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<Row>(
      // Mencari nomor punggung juga menemukan kejadian lain dari klaim yang sama, misalnya saat kodenya dibuat:
      // saat itu nomornya belum diketahui.
      `SELECT a.id::text, a.occurred_at, a.event, a.outcome, a.reason,
         a.actor_user_id::text, actor.email AS actor_email, a.target_user_id::text, target.email AS target_email,
         a.member_number, a.phone_last4, host(a.ip) AS ip, a.request_id, a.detail
       FROM audit_logs a
         LEFT JOIN users actor ON actor.id = a.actor_user_id
         LEFT JOIN users target ON target.id = a.target_user_id
       WHERE a.event = ANY($1::text[])
         AND ($2::int IS NULL OR a.occurred_at > now() - make_interval(days => $2::int))
         AND ($3::bigint IS NULL OR a.id < $3::bigint)
         AND (
           ($4::text IS NULL AND $5::text IS NULL AND $6::text IS NULL)
           OR a.member_number = $4
           OR a.request_id IN (SELECT request_id FROM audit_logs WHERE member_number = $4)
           OR starts_with(a.request_id, $5)
           OR strpos(lower(actor.email), lower($6)) > 0
           OR strpos(lower(target.email), lower($6)) > 0
         )
       ORDER BY a.id DESC LIMIT $7`,
      [eventsOf(filter.kind), filter.days, before, memberNumber, requestPrefix, email, PAGE_SIZE + 1],
    );
    if (!before) {
      await recordAudit(tx, {
        event: "admin.audit_viewed",
        outcome: "success",
        actor: { type: "admin", userId: admin.id },
        request,
        detail: { ...filter },
      });
    }
    return {
      hasMore: rows.length > PAGE_SIZE,
      records: rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id,
        at: row.occurred_at.toISOString(),
        event: row.event,
        outcome: row.outcome,
        reason: row.reason,
        actor: accountOf(row.actor_user_id, row.actor_email),
        target: accountOf(row.target_user_id, row.target_email),
        memberNumber: row.member_number,
        phoneLast4: row.phone_last4,
        ip: row.ip,
        reportCode: row.event.startsWith("claim.") && row.request_id ? reportCode(row.request_id) : null,
        detail: row.detail,
      })),
    };
  });
}
