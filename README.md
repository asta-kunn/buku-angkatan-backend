# Buku Angkatan: backend

Server API untuk [Buku Angkatan](https://buku-angkatan.pages.dev). Tampilannya ada di repo `buku-angkatan`.

Memakai Node.js, [Hono](https://hono.dev), dan TypeScript. Data angkatan dan FAQ dibaca dari Google Sheets; akun, profil, dan riwayat disimpan di PostgreSQL.

**Status:** belum dipakai situs online. API situs online masih kode Worker di repo `buku-angkatan`.

## Menjalankan di laptop

Butuh Node.js 22.12 atau lebih baru.

```
npm install
copy .env.example .env      lalu isi SHEET_CSV_URL, FAQ_CSV_URL, REFRESH_KEY,
                            DATABASE_URL, dan PHONE_HMAC_KEY
npm run dev                 server di http://127.0.0.1:8787
```

Untuk tampilannya, jalankan `npm run dev:backend` di repo `buku-angkatan`, lalu buka http://localhost:5173. Pakai `localhost`, bukan `127.0.0.1`, karena login hanya diterima dari alamat itu.

`npm run dev` mengatur sendiri `SITE_ORIGIN`, `CLIENT_IP_HEADER`, `HOST`, `PORT`, dan `CACHE_DIR`. Isian itu di `.env` hanya berlaku untuk `npm start`.

## Perintah

| Perintah                  | Kegunaan                                                            |
| ------------------------- | ------------------------------------------------------------------- |
| `npm run dev`             | Menjalankan server, dimulai ulang tiap kode disimpan                |
| `npm run dev:whatsapp`    | Pura-pura menerima pesan WhatsApp, lihat bagian Verifikasi WhatsApp |
| `npm run build`           | Merakit server menjadi satu berkas `dist/server.cjs`                |
| `npm start`               | Menjalankan hasil rakitan dengan pengaturan dari `.env`             |
| `npm run db:migrate`      | Menjalankan migrasi baru ke `pcpm41_stg`                            |
| `npm run db:migrate:prod` | Menjalankan migrasi baru ke `pcpm41` (produksi)                     |
| `npm run db:admin`        | Memberi atau mencabut peran admin, lihat bagian Pengelola           |
| `npm run check`           | Format, lint, tipe, dan tes sekaligus. Jalankan sebelum commit      |

`dist/server.cjs` sudah memuat semua paketnya, jadi di server cukup ada Node, tanpa `node_modules`.

## API

| Alamat                              | Kegunaan                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `GET /api/members`                  | Data angkatan. Nomor WhatsApp hanya untuk pengelola yang sudah masuk            |
| `GET /api/faq`                      | Daftar FAQ                                                                      |
| `POST /api/masuk`                   | Login pengelola                                                                 |
| `POST /api/keluar`                  | Keluar, untuk pengelola dan akun Google                                         |
| `GET /api/auth/google`              | Mulai login Google; Google mengembalikan browser ke `/api/auth/google/callback` |
| `GET /api/me`                       | Akun yang sedang masuk                                                          |
| `GET`, `POST /api/claims`           | Status verifikasi, dan meminta kode verifikasi                                  |
| `GET /api/profiles`                 | Foto, bio, dan nomor WhatsApp yang diizinkan. Hanya untuk akun terverifikasi    |
| `GET`, `PUT /api/me/profile`        | Bio dan izin tampil WhatsApp milik sendiri                                      |
| `PUT`, `DELETE /api/me/photo`       | Ganti atau hapus foto sendiri                                                   |
| `GET /api/photos/<id>/<ukuran>`     | Berkas foto, ukuran `besar` atau `kecil`. Hanya untuk akun terverifikasi        |
| `GET /api/admin/users`              | Semua akun. Bagian `/api/admin` hanya untuk akun berperan admin                 |
| `PUT /api/admin/users/<id>/member`  | Ikat akun ke nomor punggung, atau lepas                                         |
| `PUT /api/admin/users/<id>/blocked` | Blokir akun, atau buka lagi                                                     |
| `GET /api/admin/audit`              | Riwayat, bisa dicari dan disaring                                               |
| `/api/webhooks/whatsapp`            | Menerima pesan dari Meta                                                        |
| `GET /api/status`                   | Apakah database bisa dipakai: `ok` atau `error`                                 |
| `GET /segarkan?kunci=...`           | Membaca ulang Google Sheets sekarang                                            |

## Database

Tiap environment punya database sendiri dengan dua user:

|                                      | Staging                  | Produksi                      |
| ------------------------------------ | ------------------------ | ----------------------------- |
| Database                             | `pcpm41_stg`             | `pcpm41`                      |
| Pemilik tabel, hanya untuk migrasi   | `pcpm41_stg_owner`       | `pcpm41_owner`                |
| Dipakai server, lewat `DATABASE_URL` | `pcpm41_stg_app`         | `pcpm41_app`                  |
| Perintah migrasi                     | `npm run db:migrate`     | `npm run db:migrate:prod`     |
| Alamat migrasi di `.env` laptop      | `MIGRATION_DATABASE_URL` | `MIGRATION_DATABASE_URL_PROD` |

User server hanya bisa menambah dan membaca `audit_logs`, tidak bisa mengubah atau menghapusnya.

Menjalankan migrasi dari laptop:

```
ssh -L 5433:localhost:5432 ec2      biarkan terminal ini terbuka
npm run db:migrate                  di terminal lain
```

- Perubahan tabel ditulis sebagai berkas SQL baru di `migrations/`. Berkas yang sudah dijalankan jangan diubah.
- Kedua perintah menolak berjalan di database lain atau dengan user selain pemiliknya.
- GitHub Actions tidak menjalankan migrasi. Jalankan sendiri **sebelum** push kode yang membutuhkannya.
- Tes memakai Postgres di dalam memori (PGlite), jadi tidak butuh Docker atau tunnel.
- Bila database mati, `/api/members` dan `/api/faq` tetap menjawab.

## Login Google

1. Di Google Cloud, buka Google Auth Platform, lalu buat client jenis "Web application".
2. Isi "Authorized redirect URIs" dengan `http://localhost:5173/api/auth/google/callback` untuk laptop. Staging dan produksi memakai client sendiri, dengan `<SITE_ORIGIN>/api/auth/google/callback`.
3. Isi `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` di `.env`, lalu mulai ulang server.

- Akun dikenali dari ID akun Google (`sub`), bukan email. Akun baru dibuat saat pertama kali masuk, dengan status belum terverifikasi.
- Sesi disimpan di tabel `sessions` selama 30 hari. Yang disimpan hanya hash tokennya; token asli ada di cookie `__Host-akun` (di laptop: `akun`).
- Mengisi `users.blocked_at` langsung mengeluarkan akun itu dari semua perangkat.

## Pengelola

Pengelola adalah akun Google dengan peran `admin` (`users.role`). Perannya diberikan dari laptop, dengan tunnel yang sama seperti migrasi:

1. Orangnya masuk dulu ke situs dengan akun Google-nya, supaya akunnya ada di database.
2. Jalankan perintah ini. Untuk produksi, pakai `db:admin:prod`.

```
npm run db:admin -- nama@gmail.com          menjadikan admin
npm run db:admin -- nama@gmail.com cabut    mencabutnya
```

- Berlaku saat halaman dimuat ulang, tanpa perlu masuk lagi. Setiap perubahan dicatat di `audit_logs`.
- Admin mendapat menu Akun (`/pengelola/akun`) dan Riwayat (`/pengelola/riwayat`), dan bisa melihat profil dan foto tanpa verifikasi WhatsApp.
- Mengikat akun secara manual tidak memeriksa apa pun selain nomornya ada di sheet dan belum dipakai. Pastikan dulu orangnya.
- Memblokir menghapus semua sesi akun itu. Nomor punggungnya tetap terpakai sampai dilepas. Akun admin tidak bisa diblokir.
- Setiap tindakan admin dicatat, termasuk membuka riwayat.
- Ini terpisah dari sandi `/pengelola` (`ADMIN_PASSWORD`), yang membuka semua nomor WhatsApp.

## Verifikasi WhatsApp

1. `POST /api/claims` membuat kode yang berlaku 10 menit. Pengguna mengirimnya ke nomor bot lewat tautan `wa.me`.
2. Meta meneruskan pesan itu ke `/api/webhooks/whatsapp`. Tanda tangannya diperiksa dengan `WHATSAPP_APP_SECRET`.
3. Nomor pengirim dicocokkan dengan sheet. Bila cocok dengan tepat satu orang yang belum dipakai akun lain, akun terhubung ke nomor punggung itu.

Mencoba di laptop tanpa bot: isi ketiga `WHATSAPP_...` di `.env` dengan karangan, buka halaman verifikasi, lalu jalankan:

```
npm run dev:whatsapp -- "VERIF XXXX-XXXX" 081234567890
```

Nomornya harus ada di sheet yang dipakai. Nomor lengkap tidak disimpan di database, hanya sidik HMAC dan 4 angka terakhir di riwayat.

## Profil dan foto

- Yang bisa diubah sendiri hanya bio (maksimal 160 huruf), foto, dan izin tampil WhatsApp. Data lain tetap dari sheet.
- Browser memotong dan mengecilkan foto menjadi 512 px dan 200 px. Server memeriksa isinya, membuang EXIF, lalu menyimpannya di S3 sebagai `<id>/besar.jpg` dan `<id>/kecil.jpg`. Database hanya menyimpan ID-nya, dan ID berganti tiap foto diganti.
- Bucket tertutup untuk umum. Foto hanya dibuka lewat server ini, setelah login diperiksa.
- Nomor WhatsApp hanya dikirim bila pemiliknya mengizinkan **dan** nomor di sheet masih sama dengan saat verifikasi. Kalau baris sheet bergeser, nomor orang lain tidak ikut terbuka.
- Setiap perubahan dicatat di `audit_logs`, termasuk isi bio sebelum dan sesudahnya.
- Tanpa pengaturan S3, unggah foto dijawab 501 dan bagian lain tetap jalan.

## Susunan folder

```
src/
├── server/    server Node. Fitur baru ditulis di sini
│   ├── main.ts      titik masuk
│   ├── start.ts     mulai dan berhenti
│   ├── app.ts       daftar alamat; sisanya diteruskan ke src/worker
│   ├── config.ts    memeriksa pengaturan dari environment
│   ├── account/     login Google dan sesi akun
│   ├── admin/       daftar akun dan riwayat untuk pengelola
│   ├── claims/      kode verifikasi dan pencocokan nomor HP
│   ├── profiles/    bio, izin WhatsApp, dan foto yang terpasang
│   ├── photos/      pemeriksa berkas foto dan penyimpanan S3
│   ├── audit/       pencatat riwayat ke audit_logs
│   ├── db/          koneksi dan transaksi Postgres
│   ├── routes/      alamat API baru
│   ├── security/    penyamaran nomor HP
│   ├── cache/       data sheet terakhir, disimpan sebagai berkas di CACHE_DIR
│   └── http/        IP pengunjung, dan menjalankan src/worker dari Node
├── worker/    API yang sekarang, salinan dari repo buku-angkatan
└── shared/    bentuk data API, salinan dari repo buku-angkatan
migrations/    berkas SQL yang membentuk tabel
deploy/        Docker dan Caddy untuk staging dan produksi di EC2
tests/         unit/ (fungsi), worker/ (API sekarang), server/ (server lewat HTTP), fixtures/ (data rekaan)
```

- **`src/worker` dan `src/shared` harus sama dengan repo `buku-angkatan`** selama situs online masih memakai Worker. Ubah keduanya bersamaan. Setelah produksi pindah ke server ini, salinan di repo tampilan bisa dihapus.
- `src/worker` dan `src/shared` tidak boleh memakai `src/server`. ESLint menolaknya.
- Penamaan mengikuti `CONTRIBUTING.md` di repo `buku-angkatan`: nama kode berbahasa Inggris, teks dan komentar berbahasa Indonesia.
- Jangan memakai data asli di tes.

## Branch dan deploy

| Branch | Environment | Database     | Folder di EC2          |
| ------ | ----------- | ------------ | ---------------------- |
| `uat`  | staging     | `pcpm41_stg` | `~/buku-angkatan`      |
| `main` | produksi    | `pcpm41`     | `~/buku-angkatan-prod` |

Push ke salah satu branch menjalankan `npm run check`, lalu mengirim hasilnya ke EC2 ([ci-deploy.yml](.github/workflows/ci-deploy.yml)). Produksi baru ikut ter-deploy setelah variabel `DEPLOY_PRODUCTION` di GitHub diisi `true`. Persiapan server dan GitHub ada di [deploy/README.md](deploy/README.md).

## Di belakang proxy

Browser hanya mengenal satu alamat, dan proxy (Caddy atau Cloudflare) meneruskan `/api` ke server ini. Karena itu tidak ada CORS, dan cookie login tetap jalan.

- `SITE_ORIGIN` diisi alamat yang dilihat browser. Header `Host` dan `X-Forwarded-Proto` sengaja diabaikan karena bisa dipalsukan.
- `CLIENT_IP_HEADER` diisi nama header berisi IP pengunjung. Proxy harus menimpa header itu, bukan meneruskan isian pengunjung. IP ini dipakai untuk batas salah sandi.
