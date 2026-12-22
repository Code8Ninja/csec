/**
 * Radar Serangan Siber Malaysia — logik data untuk Vercel.
 *
 * Fail ini (`api/_radar.js`, awalan `_` bermaksud BUKAN endpoint) mengandungi
 * semua logik pengambilan data Cloudflare Radar. Endpoint-nya ialah
 * `api/data.js` yang memanggil `getRadarData(process.env.CF_API_TOKEN)`.
 *
 * Kenapa tiada KV/cron seperti versi Cloudflare Worker dulu:
 *  - Vercel Hobby hanya membenarkan Cron sekali sehari (lebih kerap = deploy gagal),
 *    jadi Function ini dipanggil apabila diperlukan dan jawapannya dicache di
 *    pinggir Vercel selama 15 minit (header `s-maxage=900` dalam api/data.js).
 *  - Data baik terakhir disimpan dalam ingatan proses ("last good") sebagai
 *    sandaran jika Radar gagal semasa instance Function masih panas. Jika
 *    instance sejuk dan Radar gagal, bahagian itu melaporkan tiada data dengan
 *    mesej ralat — halaman memaparkan keadaan itu dengan jujur.
 *  - Token `CF_API_TOKEN` hanya dibaca di pelayan; tidak pernah dihantar ke pelayar.
 *  - Jika token tiada, data contoh dijana dan ditanda source: "sample"
 *    (paparan: "DATA CONTOH").
 *
 * Rujukan semantik Radar (disemak pada dokumentasi rasmi):
 *  - L3 timeseries: `direction=TARGET` + `location=MY` => serangan yang menyasarkan Malaysia.
 *  - L7 timeseries: TIADA parameter `direction`; `location=MY` => lokasi SUMBER serangan. Dilabel dengan jujur.
 *  - L7 top/locations/origin?location=MY => negara asal serangan yang menyasarkan Malaysia (glosari Radar).
 *    Skema OpenAPI tidak menyenaraikan `location` di sini, jadi kita semak sama ada penapis itu benar-benar
 *    digunakan (bandingkan dengan senarai global); jika diabaikan, kita jatuh ke pendekatan pasangan serangan.
 *  - L7 top/attacks => pasangan (asal, sasaran) dengan nilai % daripada semua permintaan L7 yang dimitigasi global.
 */

const RADAR_API = 'https://api.cloudflare.com/client/v4/radar';
const LOCATION = 'MY';

const L3_LABEL = 'Serangan L3/L4 (DDoS) yang menyasarkan Malaysia';
const L3_NOTE =
  'Tapisan direction=TARGET dengan location=MY: lokasi sasaran ialah Malaysia. Bagi L3/L4, lokasi ditentukan oleh lokasi pusat data Cloudflare (bukan IP klien) kerana IP sumber boleh dipalsukan.';
const L7_LABEL = 'Serangan L7 (aplikasi web) yang berasal dari Malaysia';
const L7_NOTE =
  'Endpoint siri masa L7 Cloudflare Radar hanya menapis mengikut lokasi sumber (tiada pilihan sasaran). Jadi carta ini menunjukkan serangan yang BERASAL dari Malaysia — bukan serangan ke atas Malaysia.';
const ORIGINS_LABEL = 'Negara asal serangan L7 ke atas Malaysia (24 jam)';

// Sandaran dalam ingatan: bahagian baik terakhir yang berjaya dimuat turun.
let lastGood = { sections: {}, generatedAt: null };

/* ------------------------------------------------------------------ */
/* Panggilan API Radar                                                 */
/* ------------------------------------------------------------------ */

async function radarGet(path, params, token) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, String(x)));
    else if (v !== undefined && v !== null) qs.append(k, String(v));
  }
  let res;
  try {
    res = await fetch(`${RADAR_API}${path}?${qs}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    throw new Error(`Ralat rangkaian (${(err && err.name) || 'ralat'})`);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* badan bukan JSON */
  }
  if (!res.ok || !body || body.success === false || body.result === undefined) {
    const detail =
      (body && Array.isArray(body.errors) && body.errors.map((e) => e && e.message).filter(Boolean).join('; ')) ||
      res.statusText ||
      'tiada butiran';
    // Nota: mesej ralat tidak mengandungi token atau URL penuh.
    throw new Error(`HTTP ${res.status}: ${String(detail).slice(0, 160)}`);
  }
  return body.result;
}

function parseSeries(result, label, extra = {}) {
  const meta = (result && result.meta) || {};
  const keys = result && typeof result === 'object' ? Object.keys(result) : [];
  // Nama siri dalam respons mengikuti parameter `name` yang dihantar (cth. "l3"),
  // jadi jangan bergantung pada kunci "serie_0" sahaja — cari mana-mana kunci
  // yang nilainya mempunyai array `timestamps`.
  const key =
    keys.find((k) => /^serie_\d+$/.test(k) && result[k] && Array.isArray(result[k].timestamps)) ||
    keys.find((k) => result[k] && Array.isArray(result[k].timestamps));
  const serie = key ? result[key] : result && Array.isArray(result.timestamps) ? result : null;
  const timestamps = [];
  const values = [];
  if (serie) {
    for (let i = 0; i < serie.timestamps.length; i++) {
      const raw = serie.values && serie.values[i];
      const v = Number(raw && typeof raw === 'object' ? raw.value : raw);
      if (Number.isFinite(v)) {
        timestamps.push(serie.timestamps[i]);
        values.push(v);
      }
    }
  }
  if (values.length === 0) {
    // Sertakan nama kunci sahaja (bukan nilai/token) untuk membantu diagnosis.
    throw new Error(`tiada titik data dalam respons (kunci: ${keys.join(',').slice(0, 120) || 'tiada'})`);
  }
  const dr = Array.isArray(meta.dateRange) ? meta.dateRange[0] : meta.dateRange || null;
  return {
    label,
    timestamps,
    values,
    normalization: meta.normalization || null,
    units: Array.isArray(meta.units)
      ? meta.units.slice(0, 3).map((u) => ({ name: String((u && u.name) ?? ''), value: String((u && u.value) ?? '') }))
      : [],
    startTime: (dr && dr.startTime) || timestamps[0] || null,
    endTime: (dr && dr.endTime) || timestamps[timestamps.length - 1] || null,
    lastUpdated: meta.lastUpdated || null,
    error: null,
    ...extra,
  };
}

async function fetchL3(token) {
  const r = await radarGet(
    '/attacks/layer3/timeseries',
    {
      aggInterval: '1h',
      dateRange: '1d',
      location: LOCATION,
      direction: 'TARGET',
      metric: 'BYTES',
      normalization: 'MIN0_MAX',
      name: 'l3',
      format: 'json',
    },
    token,
  );
  return parseSeries(r, L3_LABEL, { note: L3_NOTE });
}

async function fetchL7(token) {
  const r = await radarGet(
    '/attacks/layer7/timeseries',
    {
      aggInterval: '1h',
      dateRange: '1d',
      location: LOCATION,
      normalization: 'MIN0_MAX',
      name: 'l7',
      format: 'json',
    },
    token,
  );
  return parseSeries(r, L7_LABEL, { note: L7_NOTE });
}

function topRows(result, field) {
  const rows = Array.isArray(result && result.top_0) ? result.top_0 : [];
  return rows
    .map((r) => ({
      code: String((r && r[field + 'CountryAlpha2']) || '').toUpperCase(),
      name: String((r && r[field + 'CountryName']) || (r && r[field + 'CountryAlpha2']) || ''),
      value: Number(r && r.value),
    }))
    .filter((r) => r.code.length === 2 && Number.isFinite(r.value))
    .map((r) => ({ ...r, value: Math.round(r.value * 1000) / 1000 }))
    .sort((a, b) => b.value - a.value);
}

function sameRows(a, b) {
  return (
    a.length === b.length &&
    a.every((r, i) => r.code === b[i].code && Math.abs(r.value - b[i].value) < 0.0001)
  );
}

// Sandaran: pasangan serangan L7, ditapis sasaran = MY di pihak kita.
// Spesifikasi top/attacks memang mempunyai parameter `location`; kita cuba
// beberapa strategi (tapisan lokasi dahulu, kemudian had lebih besar) dan
// guna hasil pertama yang mengandungi pasangan bersasaran Malaysia.
async function fetchPairsTargetingMy(token) {
  const base = { dateRange: '1d', normalization: 'PERCENTAGE', format: 'json' };
  const attempts = [
    { location: LOCATION, limit: '200', limitPerLocation: '200', limitDirection: 'TARGET' },
    { limit: '1000', limitPerLocation: '1000', limitDirection: 'TARGET' },
    { limit: '1000' },
  ];
  let lastErr = null;
  let best = { rows: [], lastUpdated: null, total: 0, targets: [] };
  for (const params of attempts) {
    let r;
    try {
      r = await radarGet('/attacks/layer7/top/attacks', { ...base, ...params }, token);
    } catch (err) {
      lastErr = err;
      continue;
    }
    const allRows = Array.isArray(r && r.top_0) ? r.top_0 : [];
    const map = new Map();
    for (const row of allRows) {
      if (String((row && row.targetCountryAlpha2) || '').toUpperCase() !== LOCATION) continue;
      const code = String((row && row.originCountryAlpha2) || '').toUpperCase();
      const v = Number(row && row.value);
      if (code.length !== 2 || !Number.isFinite(v)) continue;
      const cur = map.get(code) || { code, name: String(row.originCountryName || code), value: 0 };
      cur.value += v;
      map.set(code, cur);
    }
    const rows = [...map.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, 8)
      .map((x) => ({ ...x, value: Math.round(x.value * 1000) / 1000 }));
    const targets = [...new Set(allRows.map((row) => String((row && row.targetCountryAlpha2) || '').toUpperCase()).filter(Boolean))].slice(0, 8);
    const info = { rows, lastUpdated: (r && r.meta && r.meta.lastUpdated) || null, total: allRows.length, targets };
    if (rows.length > 0) return info;
    if (info.total > 0) best = info;
  }
  if (best.total === 0 && lastErr) throw lastErr;
  return best;
}

async function fetchOrigins(token) {
  let primaryErr = null;
  try {
    const primary = await radarGet(
      '/attacks/layer7/top/locations/origin',
      { location: LOCATION, dateRange: '1d', limit: '10', format: 'json' },
      token,
    );
    const myRows = topRows(primary, 'origin');
    if (myRows.length > 0) {
      // Semakan kewarasan: pastikan penapis `location` benar-benar digunakan.
      let filterApplied = true;
      try {
        const global = await radarGet('/attacks/layer7/top/locations/origin', { dateRange: '1d', limit: '10', format: 'json' }, token);
        const gRows = topRows(global, 'origin');
        if (gRows.length > 0 && sameRows(myRows, gRows)) filterApplied = false;
      } catch {
        /* semakan gagal: anggap penapis digunakan */
      }
      if (filterApplied) {
        return {
          label: ORIGINS_LABEL,
          rows: myRows.slice(0, 8),
          method: 'locations',
          note: 'Negara asal bagi serangan L7 yang menyasarkan Malaysia (24 jam). Nilai ialah peratus seperti dilaporkan Cloudflare Radar, bukan bilangan serangan.',
          normalization: (primary.meta && primary.meta.normalization) || null,
          units: (primary.meta && Array.isArray(primary.meta.units) ? primary.meta.units.slice(0, 3).map((u) => String((u && u.value) ?? '')) : []),
          lastUpdated: (primary.meta && primary.meta.lastUpdated) || null,
          error: null,
        };
      }
    }
    primaryErr = new Error(
      myRows.length === 0
        ? `senarai lokasi asal (location=MY) kosong (kunci: ${primary && typeof primary === 'object' ? Object.keys(primary).join(',').slice(0, 80) : 'tiada'})`
        : 'penapis location diabaikan (senarai sama dengan global)',
    );
  } catch (err) {
    primaryErr = err;
  }

  const fb = await fetchPairsTargetingMy(token);
  if (fb.rows.length > 0) {
    return {
      label: ORIGINS_LABEL,
      rows: fb.rows,
      method: 'pairs',
      note: 'Dikira daripada pasangan serangan L7 Radar dengan sasaran Malaysia (24 jam). Nilai ialah peratus daripada semua permintaan L7 yang dimitigasi di seluruh dunia.',
      normalization: 'PERCENTAGE',
      units: [],
      lastUpdated: fb.lastUpdated,
      error: null,
    };
  }
  throw new Error(
    `${(primaryErr && primaryErr.message) || 'tiada data negara asal untuk Malaysia'}; pairs: ${fb.total} baris, sasaran: ${fb.targets.join(',') || '-'}`,
  );
}

/* ------------------------------------------------------------------ */
/* Status & statistik                                                  */
/* ------------------------------------------------------------------ */

function median(arr) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

const round = (v, d) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** "Naik" jika nilai terkini > 1.5 x median 24 jam; selain itu "Biasa". */
function statusOf(section) {
  if (!section || !Array.isArray(section.values) || section.values.length < 2) return null;
  const values = section.values.filter(Number.isFinite);
  if (values.length < 2) return null;
  const latest = values[values.length - 1];
  const med = median(values);
  const naik = med === 0 ? latest > 0 : latest > 1.5 * med;
  return {
    level: naik ? 'Naik' : 'Biasa',
    latest: round(latest, 4),
    median: round(med, 4),
    ratio: med > 0 ? round(latest / med, 2) : null,
    points: values.length,
    rule: 'nilai terkini > 1.5 x median 24 jam',
  };
}

/* ------------------------------------------------------------------ */
/* Data contoh (tiada token)                                           */
/* ------------------------------------------------------------------ */

function wave(i, n, base, a1, a2, rise) {
  const ramp = rise ? Math.max(0, (i - (n - 5)) / 5) * rise : 0;
  const v = base + a1 * Math.sin(i / 2.9) + a2 * Math.sin(i / 1.6 + 1.1) + 0.15 * Math.cos(i / 4.3) + ramp;
  return Math.round(Math.max(0.02, Math.min(1, v)) * 1000) / 1000;
}

function buildSample(now = new Date()) {
  const end = Math.floor(now.getTime() / 3600000) * 3600000;
  const timestamps = Array.from({ length: 24 }, (_, i) => new Date(end - (23 - i) * 3600000).toISOString());
  // L3: sedikit kenaikan pada jam terakhir supaya lencana "Naik" boleh dilihat (data contoh sahaja).
  const l3Values = timestamps.map((_, i) => wave(i, 24, 0.22, 0.06, 0.03, 0.5));
  const l7Values = timestamps.map((_, i) => wave(i, 24, 0.3, 0.022, 0.02, 0));
  const l3 = {
    label: L3_LABEL,
    timestamps,
    values: l3Values,
    normalization: 'MIN0_MAX',
    units: [{ name: '*', value: 'bytes' }],
    startTime: timestamps[0],
    endTime: timestamps[23],
    lastUpdated: new Date(end).toISOString(),
    note: L3_NOTE,
    error: null,
  };
  const l7 = {
    label: L7_LABEL,
    timestamps,
    values: l7Values,
    normalization: 'MIN0_MAX',
    units: [{ name: '*', value: 'bytes' }],
    startTime: timestamps[0],
    endTime: timestamps[23],
    lastUpdated: new Date(end).toISOString(),
    note: L7_NOTE,
    error: null,
  };
  const origins = {
    label: ORIGINS_LABEL,
    rows: [
      { code: 'US', name: 'United States', value: 18.4 },
      { code: 'SG', name: 'Singapore', value: 14.2 },
      { code: 'CN', name: 'China', value: 11.7 },
      { code: 'ID', name: 'Indonesia', value: 8.9 },
      { code: 'DE', name: 'Germany', value: 5.1 },
      { code: 'BR', name: 'Brazil', value: 4.3 },
      { code: 'IN', name: 'India', value: 3.6 },
      { code: 'NL', name: 'Netherlands', value: 3.1 },
    ],
    method: 'sample',
    normalization: 'MIN0_MAX',
    units: [],
    note: 'Data contoh sahaja — bukan data sebenar Cloudflare Radar.',
    lastUpdated: new Date(end).toISOString(),
    error: null,
  };
  return {
    generatedAt: now.toISOString(),
    source: 'sample',
    stale: false,
    staleSince: null,
    errors: [],
    notice: 'DATA CONTOH — bukan data sebenar Cloudflare Radar',
    sections: { l3, l7, origins },
    status: { l3: statusOf(l3), l7: statusOf(l7) },
  };
}

/* ------------------------------------------------------------------ */
/* Ambil data: gabung dengan data baik terakhir (ingatan), tandai stale */
/* ------------------------------------------------------------------ */

export async function getRadarData(token) {
  if (!token) return buildSample(new Date());

  const prevSections = lastGood.sections || {};
  const prevGeneratedAt = lastGood.generatedAt;
  const generatedAt = new Date().toISOString();

  const jobs = [
    ['l3', () => fetchL3(token)],
    ['l7', () => fetchL7(token)],
    ['origins', () => fetchOrigins(token)],
  ];
  const settled = await Promise.all(
    jobs.map(([k, job]) =>
      job().then(
        (v) => ({ k, v, e: null }),
        (err) => ({ k, v: null, e: String((err && err.message) || err) }),
      ),
    ),
  );

  const out = {
    generatedAt,
    source: 'live',
    stale: false,
    staleSince: null,
    errors: [],
    sections: {},
  };
  for (const { k, v, e } of settled) {
    if (v) {
      out.sections[k] = { ...v, error: null };
      lastGood.sections[k] = out.sections[k];
      continue;
    }
    out.errors.push(`${k}: ${e}`);
    const old = prevSections[k];
    if (old && Array.isArray(old.values || old.rows)) {
      // Kekalkan data baik terakhir untuk bahagian ini dan tandakan ralat.
      out.sections[k] = { ...old, error: e, staleSince: old.staleSince || prevGeneratedAt || null };
    } else {
      out.sections[k] = { error: e, label: null, values: [], timestamps: [], rows: [] };
    }
  }
  if (settled.some((s) => s.v)) lastGood.generatedAt = generatedAt;

  out.stale = out.errors.length > 0;
  out.staleSince = out.stale ? prevGeneratedAt : null;
  out.status = { l3: statusOf(out.sections.l3), l7: statusOf(out.sections.l7) };
  return out;
}

export { buildSample, statusOf };
