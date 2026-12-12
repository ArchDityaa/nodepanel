#!/usr/bin/env bash
# NodePanel — hasilkan gambar preview sosial media (OpenGraph) 1200x630.
#   ./scripts/generate-og-image.sh   ->  public/og-image.png
# Butuh ImageMagick (`convert`) + font DejaVu (umum tersedia di Linux).
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="public/og-image.png"

BOLD="$(fc-match -f '%{file}' 'DejaVu Sans:bold' 2>/dev/null || echo /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf)"
REG="$(fc-match -f '%{file}' 'DejaVu Sans' 2>/dev/null || echo /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf)"
MONO="$(fc-match -f '%{file}' 'DejaVu Sans Mono' 2>/dev/null || echo /usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf)"

CREAM='#F6EFD8'
GOLD='#D9A441'
MUTED='#B9AE8E'

# Latar gradien gelap + bingkai tipis
convert -size 1200x630 gradient:'#23201A-#14120D' \
  -fill none -stroke 'rgba(246,239,216,0.18)' -strokewidth 3 \
  -draw 'rectangle 14,14 1186,616' \
  "$OUT"

# Logo heksagon (polygon) + node di tengah, kiri atas
convert "$OUT" \
  -fill none -stroke "$CREAM" -strokewidth 10 \
  -draw 'polygon 128,86 228,144 228,262 128,320 28,262 28,144' \
  -stroke "$GOLD" -strokewidth 7 \
  -draw 'line 128,150 128,256' \
  -draw 'line 82,203 174,256' \
  -draw 'line 174,203 82,256' \
  -fill "$GOLD" -stroke none \
  -draw 'circle 128,203 141,203' \
  "$OUT"

# Judul + tagline
convert "$OUT" \
  -font "$BOLD" -fill "$CREAM" -pointsize 104 \
  -annotate +288+238 'NodePanel' \
  -font "$REG" -fill "$MUTED" -pointsize 37 \
  -annotate +292+302 'Hosting Bot WhatsApp & Node.js' \
  -font "$REG" -fill "$CREAM" -pointsize 30 \
  -annotate +292+352 'Murah · Aman · Siap Online 24 Jam' \
  "$OUT"

# Chip fitur (teks pemisah titik, gaya mono)
convert "$OUT" \
  -font "$MONO" -fill "$GOLD" -pointsize 26 \
  -annotate +292+412 'QR PAIRING  ·  KONSOL MOBILE  ·  CPU/RAM TERISOLASI' \
  -font "$MONO" -fill "$MUTED" -pointsize 24 \
  -annotate +292+452 'BACKUP HARIAN  ·  MASA AKTIF OTOMATIS  ·  IMPOR ZIP' \
  "$OUT"

# Strip bawah
convert "$OUT" \
  -fill '#504B38' -stroke none -draw 'rectangle 14,528 1186,616' \
  -font "$MONO" -fill "$CREAM" -pointsize 28 \
  -annotate +292+578 'Masuk dari HP — bot online dalam hitungan menit' \
  "$OUT"

echo "[og] $OUT ($(identify -format '%wx%h' "$OUT" 2>/dev/null || echo '?'), $(du -h "$OUT" | cut -f1))"
