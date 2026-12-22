# Radar Serangan Siber Malaysia

Paparan langsung (*live view*) trend serangan siber yang melibatkan Malaysia, dalam Bahasa Melayu ringkas, gaya *war-room* gelap, mesra telefon. Tiada iklan.

Aplikasi ini dideploy di **Vercel** (percuma pun cukup):

| Fail | Peranan |
| --- | --- |
| `public/index.html` | Halaman paparan (HTML + CSS + JS sebaris). Peta dunia (d3 + topojson + world-atlas dari `cdn.jsdelivr.net`), carta 24 jam, lencana status, kotak "Apa patut buat". |
| `api/data.js` | Vercel Function `GET /api/data`. Membaca token pelayan `CF_API_TOKEN`, memanggil logik Radar, dan membalas JSON dengan cache pinggir 15 minit (`s-maxage=900`). |
| `api/_radar.js` | Logik bersama (awalan `_` = bukan endpoint): panggilan Cloudflare Radar, kiraan status, data contoh, dan sandaran "data baik terakhir" dalam ingatan. |
| `scripts/local-dev.mjs` | Pelayan tempatan ringkas (`npm run dev`) yang menghidangkan halaman + `/api/data` yang sama, tanpa Vercel CLI. |
| `vercel.json` | Output statik ialah `public/`; Function `api/data.js` dibenarkan berjalan hingga 30 saat. **Tiada cron** — lihat nota bawah. |

## Kenapa tiada Cron/KV seperti versi Cloudflare dulu?

Pelan **Hobby Vercel hanya membenarkan Cron sekali sehari** — jadual lebih kerap (contohnya setiap 15 minit) akan menyebabkan deploy gagal (lihat <https://vercel.com/docs/cron-jobs/usage-and-pricing>). Jadi struktur Vercel ialah:

- Function dipanggil **apabila diperlukan**, dan jawapannya dicache di pinggir Vercel selama **15 minit** — sama seperti kitaran 15 minit dahulu, tanpa cron.
- Pelawat pertama selepas cache tamat akan menunggu beberapa saat sementara Function mengambil data baharu daripada Radar; pelawat lain menerima jawapan cache.
- Jika satu panggilan Radar gagal, bahagian itu menggunakan **data baik terakhir dalam ingatan Function** (jika instance masih panas) dan ditanda "lapuk"; jika tiada, halaman menunjukkan mesej tiada data dengan ralat yang jujur.
- Halaman sendiri memuat semula `/api/data` setiap 5 minit.

## Data & maksudnya (penting)

| Bahagian | Panggilan Radar | Maksud sebenar |
| --- | --- | --- |
| Carta L3/L4 | `GET /radar/attacks/layer3/timeseries?location=MY&direction=TARGET&dateRange=1d&aggInterval=1h&metric=BYTES&normalization=MIN0_MAX` | Serangan rangkaian (DDoS) yang **menyasarkan Malaysia** (`direction=TARGET`). Bagi L3/L4, lokasi ditentukan oleh lokasi pusat data Cloudflare (bukan IP sumber) kerana IP sumber boleh dipalsukan. |
| Carta L7 | `GET /radar/attacks/layer7/timeseries?location=MY&dateRange=1d&aggInterval=1h&normalization=MIN0_MAX` | Endpoint siri masa L7 **tiada** parameter `direction`; `location=MY` bermaksud lokasi **sumber**. Jadi carta ini ialah serangan web yang **berasal dari Malaysia** — dilabel begitu pada halaman, bukan "menyasarkan Malaysia". |
| Negara asal L7 ke atas Malaysia | `GET /radar/attacks/layer7/top/locations/origin?location=MY&dateRange=1d&limit=10` | Mengikut glosari Cloudflare Radar, graf *Origin Location* bagi lokasi terpilih = dari mana serangan yang **menyasarkan** lokasi itu datang. Spesifikasi OpenAPI (versi `2027-04-01.air`) masih tidak menyenaraikan `location` pada endpoint ini, jadi Function menyemak kewarasan (membandingkan dengan senarai global); jika penapis diabaikan, ia jatuh ke sandaran: `GET /radar/attacks/layer7/top/attacks?...&limitDirection=TARGET&normalization=PERCENTAGE`, ditapis `targetCountryAlpha2 === "MY"`. |

Nota lain:

- Nilai L7/L3 daripada Radar ialah nilai **ternormalisasi/peratus**, bukan bilangan serangan. Carta menunjukkan nilai 0–1 (normalisasi `MIN0_MAX`, 1 = paras tertinggi dalam 24 jam); negara asal menunjukkan peratus seperti dilaporkan.
- Peta: arka menggambarkan **agregat trend 24 jam**, bukan serangan langsung individu.
- Lencana status: **"Naik"** jika nilai terkini > 1.5 × median 24 jam (diutamakan L3 sasaran-MY, sandaran L7), jika tidak **"Biasa"**. Ini **bukan** tahap ancaman rasmi.
- Jika `CF_API_TOKEN` tiada, Function menjana **data contoh** dan halaman memaparkan banner **"DATA CONTOH"**.
- Token tidak pernah dihantar ke pelayar: pelawat hanya memanggil `GET /api/data`.

## Keperluan

- Akaun Vercel (percuma cukup) yang disambung ke GitHub.
- Token API Cloudflare dengan kebenaran **Account → Radar → Read** (buat di <https://dash.cloudflare.com/profile/api-tokens> → *Create Token → Custom token*).

## Deploy ke Vercel (dashboard)

1. Buka <https://vercel.com/new> → import repo `Code8Ninja/csec`. Pilih branch **`arena/6eac607e-csec`** (atau merge branch itu ke `main` dahulu, kemudian import seperti biasa).
2. Framework Preset: **Other**. Output Directory dibiarkan dari `vercel.json` (`public`). Jangan tambah build command — projek ini tiada langkah binaan.
3. Klik **Deploy**. Siap tanpa token pun laman akan dibuka, cuma ia akan memaparkan **DATA CONTOH**.
4. Untuk data sebenar: projek → **Settings → Environment Variables** → tambah:
   - Key: `CF_API_TOKEN`
   - Value: token Radar anda
   - Environments: Production (dan Preview jika mahu)
   - Type: Sensitive
5. **Redeploy** (tab Deployments → ⋯ → Redeploy) supaya Function membaca env baharu. (Jawapan cache pinggir lama juga tamat dalam ≤15 minit.)
6. Sahkan: buka `https://<projek-anda>.vercel.app/api/data` — patut tunjuk `"source":"live"` dan banner "DATA CONTOH" hilang pada halaman utama.

## Deploy melalui CLI (pilihan)

```bash
npx vercel link                              # kaitkan folder ini dengan projek Vercel
npx vercel env add CF_API_TOKEN production   # tampal token bila diminta
npx vercel deploy --prod                     # deploy ke produksi
```

## Tukar daripada data contoh (olok-olok) kepada data sebenar

Data contoh hanya muncul apabila Function **tidak nampak** `CF_API_TOKEN`. Untuk hidupkan data sebenar: buat token Radar (kebenaran di atas), letakkan sebagai env var `CF_API_TOKEN` di Vercel seperti langkah 4–5 di atas, kemudian tunggu cache pinggir tamat (≤15 minit) atau redeploy. Semak `/api/data` mesti tunjuk `"source":"live"`.

Jika token salah/telah tamat tempoh, halaman **tidak** kembali ke "DATA CONTOH" — bahagian yang gagal memaparkan mesej ralat (cth. `HTTP 403: Invalid access token`) dan data baik terakhir jika ada, jadi masalah token mudah dikesan. Putar semula token di dashboard Cloudflare dan kemas kini env var Vercel bila perlu.

## Ujian tempatan

```bash
cp .env.example .env.local   # isi CF_API_TOKEN anda (fail ini di-.gitignore)
npm run dev                  # http://localhost:8787
# atau dengan Vercel CLI: npx vercel dev
curl -s http://localhost:8787/api/data | head -c 600
```

Tanpa `.env.local`, `npm run dev` berjalan dalam mod **DATA CONTOH**.

## Struktur respons `GET /api/data`

```jsonc
{
  "ok": true,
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

Jika semua panggilan Radar gagal dan tiada data baik dalam ingatan, respons ialah HTTP 200 dengan `ok:false`, `error:"radar_unavailable"`, dan setiap bahagian mengandungi `error` berserta nilai kosong — halaman memaparkan "Tiada data" dengan ralat tersebut dan tidak mengada-adakan nombor.

## Had & tanggungjawab

- Data Radar meliputi trafik yang diperhatikan oleh Cloudflare sahaja, bukan semua serangan di Internet.
- Lencana "Biasa/Naik" hanyalah penunjuk trend automatik, **bukan** penilaian ancaman rasmi.
- Kredit wajib: **Data: Cloudflare Radar (CC BY-NC 4.0)** — kegunaan komersial data Radar memerlukan kebenaran berasingan.
- Tiada iklan.
- Peta memerlukan akses pelayar ke `cdn.jsdelivr.net` (d3, topojson-client, world-atlas). Jika CDN disekat, senarai negara asal dan carta masih berfungsi; peta memaparkan nota sandaran.
- Sandaran "data baik terakhir" hanya dalam ingatan instance Function; ia tidak kekal merentasi semua instance/deploy. Cache pinggir 15 minit ialah lapisan sandaran utama.
