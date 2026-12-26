# Backend di EC2: staging dan produksi

```
Pengguna, Google, Meta
   ↓
Cloudflare Pages                 tampilan, dan Worker yang meneruskan /api
   ↓  membawa kunci rahasia
Caddy di EC2                     satu untuk keduanya, mengurus HTTPS
   ├── buku-angkatan-app         staging,  database pcpm41_stg
   └── buku-angkatan-prod-app    produksi, database pcpm41
```

|                 | Staging                                     | Produksi                          |
| --------------- | ------------------------------------------- | --------------------------------- |
| Branch          | `uat`                                       | `main`                            |
| Folder di EC2   | `~/buku-angkatan`                           | `~/buku-angkatan-prod`            |
| Alamat pengguna | `https://dev-rifqi.buku-angkatan.pages.dev` | `https://buku-angkatan.pages.dev` |
| Alamat backend  | `buku-angkatan-stg.duckdns.org`             | dibuat di bagian Produksi         |
| Status          | sudah jalan                                 | belum dipasang                    |

Alamat DuckDNS hanya dipakai Cloudflare. Selain `/api/status`, semua permintaan tanpa kunci rahasia dijawab 403.

Perintah bertanda **laptop** dijalankan di PowerShell, di folder utama repo ini. Yang bertanda **EC2** dijalankan setelah `ssh ec2`.

## GitHub Actions

Alurnya ada di [ci-deploy.yml](../.github/workflows/ci-deploy.yml): periksa, rakit, kirim lewat SSH, jalankan, lalu tunggu `/api/status` menjawab `{"database":"ok"}`. Isi `.env` tetap di EC2, tidak disimpan di GitHub.

Persiapan, sekali saja:

1. Buat kunci SSH khusus deploy, jangan memakai kunci pribadi. Tekan Enter dua kali saat ditanya passphrase. **Laptop:**

   ```
   ssh-keygen -t ed25519 -C github-actions -f $HOME\.ssh\buku-angkatan-deploy
   scp $HOME\.ssh\buku-angkatan-deploy.pub ec2:deploy.pub
   ssh ec2 "(echo; tr -d '\r' < deploy.pub) >> .ssh/authorized_keys && rm deploy.pub"
   ```

2. Di GitHub, buka Settings > Secrets and variables > Actions > New repository secret, lalu isi tiga secret:

   | Nama              | Isi                                                                                                                                                                                     |
   | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `EC2_HOST`        | IP publik EC2 saja, tanpa `ubuntu@` dan tanpa spasi                                                                                                                                     |
   | `EC2_SSH_KEY`     | Seluruh isi berkas `buku-angkatan-deploy` (yang tanpa `.pub`)                                                                                                                           |
   | `EC2_KNOWN_HOSTS` | Satu baris: IP EC2, spasi, lalu hasil `ssh ec2 "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub"`. Gunanya menolak server palsu. `ssh-keyscan` bawaan Windows gagal dengan server ini |

3. Buka tab Actions, pilih "CI dan deploy", lalu Run workflow di branch `uat`.

- Kunci deploy ini bisa membuka seluruh VM, termasuk Postgres. Beri akses tulis ke repo hanya kepada orang yang boleh memegang server. Untuk mencabutnya, hapus baris `github-actions` di `~/.ssh/authorized_keys`.
- Port 22 harus bisa dijangkau GitHub, yang IP-nya berganti-ganti. Kalau SSH nanti dibatasi ke IP tertentu, deploy ini berhenti bekerja dan perlu jalur lain, misalnya AWS SSM.
- Migrasi tidak dijalankan otomatis. Jalankan `npm run db:migrate` atau `npm run db:migrate:prod` dari laptop sebelum push.

## Produksi

Kerjakan berurutan. Sebelum mulai, RAM VM sebaiknya dinaikkan ke 2 GB dan IP-nya dibuat tetap (Elastic IP).

### 1. Database

`pcpm41` awalnya dimiliki `pcpm41_app`. [pcpm41.sql](pcpm41.sql) memisahkan pemilik dan user server seperti di staging. Berkas ini berhenti tanpa mengubah apa pun bila `pcpm41` sudah berisi tabel.

**Laptop:**

```
scp deploy/pcpm41.sql ec2:
```

**EC2:**

```
docker exec -i rifqi-postgres sh -c 'psql -U "${POSTGRES_USER:-postgres}" -d postgres' < ~/pcpm41.sql
docker exec -it rifqi-postgres sh -c 'psql -U "${POSTGRES_USER:-postgres}" -d pcpm41'
```

Di psql, jalankan `\password pcpm41_owner`. Lalu isi `MIGRATION_DATABASE_URL_PROD` di `.env` laptop, buka tunnel (`ssh -L 5433:localhost:5432 ec2`), dan jalankan `npm run db:migrate:prod`.

### 2. Folder dan .env

**Laptop:**

```
ssh ec2 "mkdir -p buku-angkatan-prod"
scp deploy/.env.example ec2:buku-angkatan-prod/.env
```

**EC2:**

```
cd ~/buku-angkatan-prod
chmod 600 .env
nano .env
```

Yang berbeda dari staging:

| Isian                              | Produksi                                                             |
| ---------------------------------- | -------------------------------------------------------------------- |
| `SITE_ORIGIN`                      | `https://buku-angkatan.pages.dev`                                    |
| `DATABASE_URL`                     | `postgresql://pcpm41_app:PASSWORD@rifqi-postgres:5432/pcpm41`        |
| `REFRESH_KEY`, `ADMIN_PASSWORD`    | sama dengan yang sekarang dipakai situs online, atau buat baru       |
| `SESSION_SECRET`, `PHONE_HMAC_KEY` | buat baru. `PHONE_HMAC_KEY` tidak boleh diganti lagi setelah dipakai |
| `GOOGLE_...`                       | client Google terpisah                                               |
| `WHATSAPP_...`                     | nomor bot asli                                                       |
| `S3_BUCKET` dan kunci AWS          | bucket terpisah                                                      |

### 3. Caddy untuk dua alamat

Sampai langkah ini, staging masih dilayani Caddy lama di `~/buku-angkatan`. Pastikan staging sudah pernah di-deploy lewat GitHub Actions, karena Caddy baru mencari nama container yang dibuat deploy itu.

1. Di https://www.duckdns.org, tambahkan alamat baru untuk produksi. Isi "current ip" dengan IP EC2, karena DuckDNS mengisinya dengan IP laptop.
2. **Laptop:**

   ```
   ssh ec2 "mkdir -p buku-angkatan-caddy"
   scp deploy/caddy/compose.yaml deploy/caddy/Caddyfile ec2:buku-angkatan-caddy/
   scp deploy/caddy/.env.example ec2:buku-angkatan-caddy/.env
   ```

3. **EC2.** `STG_PROXY_KEY` disalin dari `PROXY_KEY` di `~/buku-angkatan/.env`; `PROD_PROXY_KEY` dibuat baru dengan `openssl rand -hex 32`.

   ```
   cd ~/buku-angkatan-caddy
   chmod 600 .env
   nano .env
   docker compose config --quiet
   ```

4. **EC2.** Ganti Caddy lama. Staging terputus beberapa detik; sertifikatnya dipakai ulang.

   ```
   docker rm -f buku-angkatan-caddy-1
   docker compose up -d
   ```

   Periksa `https://buku-angkatan-stg.duckdns.org/api/status`. Setelah itu `API_DOMAIN`, `PROXY_KEY`, dan `Caddyfile` di `~/buku-angkatan` tidak dipakai lagi.

### 4. Nyalakan deploy

Di GitHub, buka Settings > Secrets and variables > Actions > Variables, tambahkan `DEPLOY_PRODUCTION` berisi `true`. Lalu jalankan workflow di branch `main`, dan periksa `/api/status` di alamat produksi.

### 5. Sambungkan tampilan

Situs online masih memakai API Worker di repo `buku-angkatan`. Penerus di `src/proxy` repo itu baru mengenal alamat staging, jadi perlu ditambah alamat produksi dan `PROXY_KEY` untuk production sebelum pengguna memakai backend ini.

## Sehari-hari

- **Versi baru:** push ke `uat` atau `main`.
- **Kembali ke versi sebelumnya:** `git revert`, lalu push.
- **Setelah mengubah `.env`:** `docker compose up -d` di folder yang sama.
- **Setelah mengubah `deploy/caddy/Caddyfile`:** kirim dengan `scp`, lalu `docker compose restart` di `~/buku-angkatan-caddy`.
- **IP EC2 berubah:** perbarui "current ip" di DuckDNS, serta secret `EC2_HOST` dan `EC2_KNOWN_HOSTS`.
- **Container `rifqi-postgres` dibuat ulang** (bukan sekadar restart): jalankan `docker network connect buku-angkatan-db rifqi-postgres`.
- **Mematikan:** `docker compose down` di folder yang bersangkutan. Jangan tambahkan `-v`.

| Gejala                        | Periksa                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Tidak tersambung atau timeout | IP di DuckDNS, serta port 80 dan 443 di security group                                                                                     |
| Galat sertifikat              | `docker compose logs caddy`. Biasanya DuckDNS atau port 80 dan 443 belum benar saat Caddy dimulai                                          |
| `502`                         | `docker compose logs app`                                                                                                                  |
| `{"database":"error"}`        | Password di `DATABASE_URL`, dan apakah `rifqi-postgres` tersambung ke jaringan `buku-angkatan-db`. Rinciannya di `docker compose logs app` |
| `variable ... is missing`     | Isian itu di `.env` masih kosong                                                                                                           |

## Memasang di VM baru

Hanya bila EC2 diganti. Buka port 80 dan 443 untuk semua alamat (0.0.0.0/0) di security group, pasang Docker, lalu:

```
docker network create buku-angkatan-db
docker network connect buku-angkatan-db rifqi-postgres
docker network create buku-angkatan-caddy
docker volume create buku-angkatan_caddy-data
```

Setelah itu isi `.env` di `~/buku-angkatan`, `~/buku-angkatan-prod`, dan `~/buku-angkatan-caddy`, jalankan Caddy, dan deploy kedua branch.

## Menyambungkan Cloudflare, Google, dan Meta ke staging

1. Isi secret `PROXY_KEY` dengan nilai yang sama seperti di server. **Laptop**, di repo `buku-angkatan`:

   ```
   npx wrangler pages secret put PROXY_KEY --project-name buku-angkatan --env preview
   ```

2. Push branch `dev-rifqi` repo `buku-angkatan`, lalu tunggu GitHub Actions selesai. Secret baru berlaku mulai deploy berikutnya.
3. Buka https://dev-rifqi.buku-angkatan.pages.dev/api/me. Jawabannya harus `{"account":null}`. Kalau "Server sedang tidak bisa dihubungi", biasanya `PROXY_KEY` belum diisi atau berbeda.
4. Google Cloud > Google Auth Platform > Clients: tambahkan redirect URI `https://dev-rifqi.buku-angkatan.pages.dev/api/auth/google/callback`.
5. Meta for Developers > WhatsApp > Configuration: ganti Callback URL menjadi `https://dev-rifqi.buku-angkatan.pages.dev/api/webhooks/whatsapp`, dengan Verify token dari `WHATSAPP_VERIFY_TOKEN` di server.
