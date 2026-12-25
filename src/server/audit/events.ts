/** Semua kejadian yang boleh dicatat di audit_logs. Kejadian baru ditambahkan di sini dulu. */
export type AuditEvent =
  | "account.created"
  | "login.success"
  | "login.failed"
  | "logout"
  | "claim.started"
  | "claim.approved"
  | "claim.rejected"
  | "profile.updated"
  | "photo.updated"
  | "photo.deleted"
  | "whatsapp.visibility_changed"
  | "admin.member_linked"
  | "admin.member_unlinked"
  | "admin.account_blocked"
  | "admin.role_changed"
  | "admin.audit_viewed";
