-- Menyiapkan database produksi pcpm41 supaya hak aksesnya sama dengan pcpm41_stg. Dijalankan admin, sekali saja.
-- Sebelumnya pcpm41 dimiliki pcpm41_app. Setelah ini pemiliknya pcpm41_owner (untuk migrasi), dan pcpm41_app
-- (untuk server) hanya memakai tabelnya, sehingga audit log tidak bisa diubah dari website.
\set ON_ERROR_STOP on
\connect pcpm41

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm', 'S')) THEN
    RAISE EXCEPTION 'pcpm41 sudah berisi tabel. Periksa dulu isinya, tidak ada yang diubah.';
  END IF;
END $$;

CREATE ROLE pcpm41_owner LOGIN;
ALTER DATABASE pcpm41 OWNER TO pcpm41_owner;
REVOKE ALL ON DATABASE pcpm41 FROM PUBLIC, pcpm41_app;
GRANT CONNECT ON DATABASE pcpm41 TO pcpm41_app;

ALTER SCHEMA public OWNER TO pg_database_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC, pcpm41_app;
GRANT USAGE ON SCHEMA public TO pcpm41_app;
ALTER DEFAULT PRIVILEGES FOR ROLE pcpm41_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pcpm41_app;
ALTER DEFAULT PRIVILEGES FOR ROLE pcpm41_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO pcpm41_app;

COMMIT;
