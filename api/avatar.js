import crypto from 'node:crypto';
import { getServerSupabase, redisGetJson, redisSetJson } from './_lib/redisCache.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_TTL_SECONDS = 3600;
const MAX_REDIS_B64_LEN = 600000;

const FALLBACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="#0b2875"/><circle cx="64" cy="48" r="22" fill="#60a5fa" opacity="0.88"/><path d="M26 108c6-20 22-30 38-30s32 10 38 30" fill="#60a5fa" opacity="0.88"/></svg>`;

function sendSvgFallback(res, cacheStatus = 'BYPASS') {
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  res.setHeader('X-Cache', cacheStatus);
  return res.status(200).send(FALLBACK_SVG);
}

function sendCachedMedia(req, res, entry, cacheStatus) {
  if (!entry || entry.svg) {
    return sendSvgFallback(res, cacheStatus);
  }
  if (entry.redirect) {
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    res.setHeader('X-Cache', cacheStatus);
    return res.redirect(302, entry.redirect);
  }
  if (entry.ct && entry.b64) {
    const etag = entry.etag || `"${crypto.createHash('sha1').update(entry.b64).digest('hex').slice(0, 16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader(
      'Cache-Control',
      'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800'
    );
    res.setHeader('X-Cache', cacheStatus);
    if (req.headers?.['if-none-match'] === etag) {
      return res.status(304).end();
    }
    const buf = Buffer.from(entry.b64, 'base64');
    res.setHeader('Content-Type', entry.ct);
    return res.status(200).send(buf);
  }
  return sendSvgFallback(res, cacheStatus);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).end();
  }

  const id = String(req.query?.id || '').trim();
  const kind = String(req.query?.kind || 'avatar').trim().toLowerCase();

  if (!id) {
    return sendSvgFallback(res);
  }

  const cacheKey = `handover:media:${kind}:${id.toLowerCase()}`;
  const cached = await redisGetJson(cacheKey);
  if (cached) {
    return sendCachedMedia(req, res, cached, 'HIT');
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return sendSvgFallback(res);
  }

  let rawValue = '';
  try {
    if (kind === 'post') {
      if (!UUID_RE.test(id)) return sendSvgFallback(res);
      const { data } = await supabase
        .from('posts')
        .select('image_url')
        .eq('id', id)
        .maybeSingle();
      rawValue = data?.image_url || '';
    } else if (kind === 'room') {
      if (!UUID_RE.test(id)) return sendSvgFallback(res);
      const { data } = await supabase
        .from('audio_rooms')
        .select('avatar_url')
        .eq('id', id)
        .maybeSingle();
      rawValue = data?.avatar_url || '';
    } else if (kind === 'over_thumb') {
      if (!UUID_RE.test(id)) return sendSvgFallback(res);
      const { data } = await supabase
        .from('overs')
        .select('thumbnail_url')
        .eq('id', id)
        .maybeSingle();
      rawValue = data?.thumbnail_url || '';
    } else if (kind === 'over') {
      if (!UUID_RE.test(id)) return sendSvgFallback(res);
      const { data } = await supabase
        .from('overs')
        .select('author_avatar_url')
        .eq('id', id)
        .maybeSingle();
      rawValue = data?.author_avatar_url || '';
    } else if (kind === 'deal') {
      const { data } = await supabase
        .from('brand_deals')
        .select('brand_logo_url')
        .eq('id', id)
        .maybeSingle();
      rawValue = data?.brand_logo_url || '';
    } else {
      if (!UUID_RE.test(id)) return sendSvgFallback(res);
      const { data } = await supabase
        .from('profiles')
        .select('avatar_url, company_logo_url')
        .eq('id', id)
        .maybeSingle();
      if (kind === 'founder' || kind === 'logo') {
        rawValue = data?.company_logo_url || data?.avatar_url || '';
      } else {
        rawValue = data?.avatar_url || '';
      }
    }
  } catch {
    return sendSvgFallback(res);
  }

  if (!rawValue) {
    await redisSetJson(cacheKey, { svg: true }, 300);
    return sendSvgFallback(res, 'MISS');
  }

  if (/^https?:\/\//i.test(rawValue)) {
    const entry = { redirect: rawValue };
    await redisSetJson(cacheKey, entry, MEDIA_TTL_SECONDS);
    return sendCachedMedia(req, res, entry, 'MISS');
  }

  const dataMatch = rawValue.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (dataMatch) {
    const ct = dataMatch[1] || 'image/jpeg';
    const b64 = dataMatch[2];
    const etag = `"${crypto.createHash('sha1').update(b64).digest('hex').slice(0, 16)}"`;
    const entry = { ct, b64, etag };
    if (b64.length <= MAX_REDIS_B64_LEN) {
      await redisSetJson(cacheKey, entry, MEDIA_TTL_SECONDS);
    }
    return sendCachedMedia(req, res, entry, 'MISS');
  }

  return sendSvgFallback(res, 'MISS');
}
