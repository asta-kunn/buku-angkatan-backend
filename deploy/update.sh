#!/bin/bash
# Menjalankan server.cjs yang baru dikirim ke folder ini, lalu memastikan server dan databasenya hidup.
# Dipakai GitHub Actions. Bisa juga dijalankan sendiri di EC2: bash ~/buku-angkatan/update.sh
set -euo pipefail
cd "$(dirname "$0")"

docker network inspect buku-angkatan-caddy >/dev/null 2>&1 || docker network create buku-angkatan-caddy
docker compose up -d --build

answer="tidak ada jawaban"
for _ in $(seq 30); do
  answer=$(docker compose exec -T app wget -qO- http://127.0.0.1:8787/api/status 2>/dev/null </dev/null) || answer="tidak ada jawaban"
  if [[ $answer == *'"database":"ok"'* ]]; then
    echo "Server siap: $answer"
    exit 0
  fi
  sleep 1
done

# Log tidak ditampilkan di sini, karena halaman GitHub Actions bisa dibaca orang lain.
echo "Server belum siap: $answer. Periksa di EC2: cd $PWD && docker compose logs --tail 50 app"
exit 1
