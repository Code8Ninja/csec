# Radar Serangan Siber Malaysia

Paparan langsung (*live view*) trend serangan siber yang melibatkan Malaysia, dalam Bahasa Melayu ringkas, gaya *war-room* gelap, mesra telefon.

Semuanya dalam **satu Cloudflare Worker** (JavaScript, tanpa kerangka, tiada pangkalan data):

| Fail | Peranan |
| --- | --- |
| `worker.js` | Cron Trigger setiap 15 minit → ambil Cloudflare Radar → simpan ke Workers KV. `GET /api/data` membaca KV sahaja. Fail statik lain dihidangkan dari `./public`. |
| `public/index.html` | Halaman paparan (HTML + CSS + JS sebaris). Peta dunia (d3 + topojson + world-atlas dari `cdn.jsdelivr.net`), carta 24 jam, lencana status, kotak "Apa patut buat". |
| `wrangler.jsonc` | Konfigurasi Worker: `main`, `assets`, binding KV `RADAR_KV`, Cron `*/15 * * * *`. |

## Data & maksudnya (penting)

| Bahagian | Panggilan Radar | Maksud sebenar |
| --- | --- | --- |
| Carta L3/L4 | `GET /radar/attacks/layer3/timeseries?location=MY&direction=TARGET&dateRange=1d&aggInterval=1h&metric=BYTES&normalization=MIN0_MAX` | Serangan rangkaian (DDoS) yang **menyasarkan Malaysia** (`direction=TARGET`). Bagi L3/L4, lokasi ditentukan oleh lokasi pusat data Cloudflare (bukan IP sumber) kerana IP sumber boleh dipalsukan. |
| Carta L7 | `GET /radar/attacks/layer7/timeseries?location=MY&dateRange=1d&aggInterval=1h&normalization=MIN0_MAX` | Endpoint siri masa L7 **tiada** parameter `direction`; `location=MY` bermaksud lokasi **sumber**. Jadi carta ini ialah serangan web yang **berasal dari Malaysia** — dilabel begitu pada halaman, bukan "menyasarkan Malaysia". |
| Negara asal L7 ke atas Malaysia | `GET /radar/attacks/layer7/top/locations/origin?location=MY&dateRange=1d&limit=10` | Mengikut glosari Cloudflare Radar, graf *Origin Location* bagi lokasi terpilih = dari mana serangan yang **menyasarkan** lokasi itu datang. Spesifikasi OpenAPI (versi `2027-04-01.air`) masih tidak menyenaraikan `location` pada endpoint ini, jadi Worker menyemak kewarasan (membandingkan dengan senarai global); jika penapis diabaikan, Worker jatuh ke sandaran: `GET /radar/attacks/layer7/top/attacks?...&limitDirection=TARGET&normalization=PERCENTAGE`, ditapis `targetCountryAlpha2 === "MY"`. |

Nota lain:

- Nilai L7/L3 daripada Radar ialah nilai **ternormalisasi/peratus**, bukan bilangan serangan. Carta menunjukkan nilai 0–1 (normalisasi `MIN0_MAX`, 1 = paras tertinggi dalam 24 jam); negara asal menunjukkan peratus seperti dilaporkan.
- Peta: arka menggambarkan **agregat trend 24 jam**, bukan serangan langsung individu.
- Lencana status: **"Naik"** jika nilai terkini > 1.5 × median 24 jam (diutamakan L3 sasaran-MY, sandaran L7), jika tidak **"Biasa"**. Ini **bukan** tahap ancaman rasmi.
- Jika satu panggilan API gagal, bahagian itu mengekalkan data baik terakhir dan ditanda `stale` (halaman memaparkan banner "DATA MUNGKIN LAPUK" beserta masa data terakhir yang baik).
- Jika `CF_API_TOKEN` tiada, Worker menyimpan **data contoh** dan halaman memaparkan banner **"DATA CONTOH"**.
- Token tidak pernah dihantar ke pelayar: pelawat hanya memanggil `GET /api/data`.

## Keperluan

- Akaun Cloudflare (percuma pun cukup) + `npx wrangler` (v4).
- Token API Cloudflare dengan kebenaran **Account → Radar → Read** (buat di *My Profile → API Tokens → Create Token → Custom token*).

## Arahan deploy (tepat)

```bash
# 1. Log masuk (jika belum)
npx wrangler login

# 2. Cipta ruang nama KV (salin `id` dari output)
npx wrangler kv namespace create RADAR_KV
# Output contoh:
#   [[kv_namespaces]]
#   binding = "RADAR_KV"
#   id = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
# (Pilihan: `npx wrangler kv namespace create RADAR_KV --binding RADAR_KV --update-config`
#  akan mengemas kini wrangler.jsonc secara automatik — semak hasilnya.)

# 3. Tampal `id` itu ke dalam wrangler.jsonc (ganti REPLACE_WITH_YOUR_KV_NAMESPACE_ID)

# 4. Simpan token Radar sebagai secret Worker (tidak masuk ke kod/Git)
npx wrangler secret put CF_API_TOKEN

# 5. Deploy
npx wrangler deploy
```

Selepas deploy, buka URL `https://radar-serangan-my.<subdomain-anda>.workers.dev`.

> Cron pertama berjalan dalam ~15 minit (atau serta-merta jika anda mencetuskan manual: `npx wrangler dev --test-scheduled` → `curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"`, atau di produksi tunggu kitaran seterusnya). Sebelum itu `/api/data` memulangkan `{"ok":false,"error":"no_data"}` dan halaman memaparkan mesej "Data belum tersedia".

Untuk menguji dengan data **contoh** tanpa token: langkau langkah 4 (jangan tetapkan secret). Cron akan menyimpan data contoh dan halaman memaparkan banner **DATA CONTOH**.

## Tukar daripada data contoh (olok-olok) kepada data sebenar

Data contoh hanya muncul apabila Worker **tidak nampak** `CF_API_TOKEN`. Untuk hidupkan data sebenar:

1. Buat token di <https://dash.cloudflare.com/profile/api-tokens> → *Create Token* → *Custom token* → kebenaran **Account → Radar → Read** (token ini tidak perlu akses lain).
2. **Produksi:** `npx wrangler secret put CF_API_TOKEN` (tampal token bila diminta), kemudian `npx wrangler deploy` jika belum deploy.
3. **Tempatan:** salin `.dev.vars.example` → `.dev.vars` dan isi `CF_API_TOKEN=...`, kemudian jalankan semula `npx wrangler dev`. (`.dev.vars` sudah di-.gitignore — jangan sekali-kali commit token.)
4. Cetus kitaran seterusnya: produksi tunggu ≤15 minit (atau *Triggers → Cron Triggers → Run* di dashboard), tempatan: `curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"`.
5. Semak `curl https://<url-anda>/api/data | head -c 200` — patut tunjuk `"source":"live"` dan banner kuning "DATA CONTOH" hilang. Data contoh dalam KV ditimpa terus oleh data sebenar pada kitaran pertama.

Jika token salah/tamatan tamat, halaman **tidak** kembali ke "DATA CONTOH" — ia memaparkan data baik terakhir dengan banner merah "DATA MUNGKIN LAPUK" dan mesej ralat (cth. `HTTP 403: Invalid access token`) pada setiap bahagian, jadi masalah token mudah dikesan.

## Ujian tempatan

```bash
# Terminal 1 — jalankan Worker secara tempatan (mod lokal, tiada akaun diperlukan)
npx wrangler dev --test-scheduled --port 8787

# Terminal 2 — cetuskan cron, kemudian baca data
curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"
curl -s http://localhost:8787/api/data | head -c 600
# Buka http://localhost:8787 dalam pelayar
```

Dengan token sebenar secara tempatan, letak dalam `.dev.vars` (fail ini di-.gitignore):

```
CF_API_TOKEN=token_anda_di_sini
```

## Struktur data dalam KV (`radar:my:latest`)

```jsonc
{
  "generatedAt": "2026-12-21T23:45:00.000Z",
  "source": "live",              // atau "sample"
  "stale": false,
  "staleSince": null,
  "errors": [],                  // senarai ralat bahagian jika ada
  "sections": {
    "l3": { "label":"...", "timestamps":[], "values":[], "normalization":"MIN0_MAX", "units":[], "startTime":"...", "endTime":"...", "lastUpdated":"...", "note":"...", "error":null },
    "l7": { "...": "sama seperti l3" },
    "origins": { "label":"...", "rows":[{"code":"US","name":"United States","value":18.4}], "method":"locations|pairs|sample", "normalization":"PERCENTAGE", "units":["requests"], "note":"...", "lastUpdated":"...", "error":null }
  },
  "status": { "l3": {"level":"Biasa|Naik","latest":0.3,"median":0.2,"ratio":1.5}, "l7": {} }
}
```

`GET /api/data` hanya memulangkan kandungan ini dengan `ok: true`.

## Had & tanggungjawab

- Data Radar meliputi trafik yang diperhatikan oleh Cloudflare sahaja, bukan semua serangan di Internet.
- Lencana "Biasa/Naik" hanyalah penunjuk trend automatik, **bukan** penilaian ancaman rasmi.
- Kredit wajib: **Data: Cloudflare Radar (CC BY-NC 4.0)** — kegunaan komersial data Radar memerlukan kebenaran berasingan.
- Tiada iklan.
- Peta memerlukan akses pelayar ke `cdn.jsdelivr.net` (d3, topojson-client, world-atlas). Jika CDN disekat, senarai negara asal dan carta masih berfungsi; peta memaparkan nota sandaran.
