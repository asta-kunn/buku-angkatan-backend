CREATE TABLE users (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  google_sub        text        NOT NULL UNIQUE,       -- ID akun Google, bukan email
  email             text        NOT NULL,
  role              text        NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  member_number     text        UNIQUE,                -- nomor punggung, kosong sampai terverifikasi
  member_phone_hmac text,                              -- nomor HP saat verifikasi, untuk mendeteksi baris sheet bergeser
  verified_at       timestamptz,
  blocked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_login_at     timestamptz,
  CHECK ((member_number IS NULL) = (verified_at IS NULL))
);

CREATE TABLE sessions (
  token_hash bytea       PRIMARY KEY,                  -- SHA-256 dari token; token asli hanya ada di cookie
  user_id    bigint      NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx    ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE member_claims (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       bigint      NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash     bytea       NOT NULL,
  status        text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  reason        text,
  member_number text,
  phone_hmac    text,
  request_id    text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  decided_at    timestamptz
);
-- Satu permintaan aktif per akun, dan satu kode aktif hanya milik satu akun.
CREATE UNIQUE INDEX member_claims_one_pending_idx ON member_claims (user_id)   WHERE status = 'pending';
CREATE UNIQUE INDEX member_claims_code_idx        ON member_claims (code_hash) WHERE status = 'pending';

CREATE TABLE profiles (
  user_id       bigint      PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  bio           text        NOT NULL DEFAULT '' CHECK (char_length(bio) <= 160),
  photo_key     text,                                  -- nama file di S3, bukan URL
  show_whatsapp boolean     NOT NULL DEFAULT false,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  event          text        NOT NULL,
  outcome        text        NOT NULL CHECK (outcome IN ('success', 'failure')),
  reason         text,
  actor_type     text        NOT NULL CHECK (actor_type IN ('user', 'admin', 'system')),
  actor_user_id  bigint,                               -- sengaja tanpa foreign key: riwayat tetap ada bila akun dihapus
  target_user_id bigint,
  member_number  text,
  phone_hmac     text,
  phone_last4    text,
  ip             inet,
  user_agent     text,
  request_id     text,
  detail         jsonb       NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_logs_time_idx   ON audit_logs (occurred_at DESC);
CREATE INDEX audit_logs_member_idx ON audit_logs (member_number, occurred_at DESC);
CREATE INDEX audit_logs_actor_idx  ON audit_logs (actor_user_id, occurred_at DESC);
CREATE INDEX audit_logs_target_idx ON audit_logs (target_user_id, occurred_at DESC);
CREATE INDEX audit_logs_phone_idx  ON audit_logs (phone_hmac, occurred_at DESC);

-- Website hanya boleh menambah dan membaca log. Nama user website berbeda per environment,
-- jadi diambil dari hak akses bawaan yang sudah diatur saat database dibuat.
DO $$
DECLARE r text;
BEGIN
  FOR r IN SELECT DISTINCT grantee FROM information_schema.role_table_grants
           WHERE table_schema = 'public' AND table_name = 'audit_logs' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE ALL ON audit_logs FROM %I', r);
    EXECUTE format('GRANT SELECT, INSERT ON audit_logs TO %I', r);
  END LOOP;
END $$;
