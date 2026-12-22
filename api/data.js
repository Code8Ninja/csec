/**
 * GET /api/data — Vercel Function (Node.js).
 *
 * Memanggil logik Radar di ./_radar.js dengan token pelayan CF_API_TOKEN.
 * Jawapan dicache di pinggir Vercel selama 15 minit (s-maxage=900) supaya
 * panggilan Radar tidak dibuat untuk setiap pelawat; pelayar pula cache
 * 60 saat. Ini menggantikan Cron+KV versi Cloudflare Worker (Vercel Hobby
 * hanya membenarkan cron sekali sehari).
 */
import { getRadarData } from './_radar.js';

export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }
  try {
    const data = await getRadarData(process.env.CF_API_TOKEN);
    const s = data.sections || {};
    const hasData = Boolean(
      (Array.isArray(s.l3.values) && s.l3.values.length) ||
        (Array.isArray(s.l7.values) && s.l7.values.length) ||
        (Array.isArray(s.origins.rows) && s.origins.rows.length),
    );
    res.setHeader(
      'Cache-Control',
      'public, max-age=60, s-maxage=900, stale-while-revalidate=300',
    );
    return res.status(200).json({
      ok: hasData,
      ...(hasData ? {} : { error: 'radar_unavailable' }),
      ...data,
    });
  } catch (err) {
    // Jangan dedahkan butiran dalaman/token kepada pelayar.
    console.error('radar data gagal:', err && err.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({ ok: false, error: 'internal' });
  }
}
