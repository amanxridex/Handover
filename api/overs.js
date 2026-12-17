import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const OVERS_CACHE_KEY = 'handover:overs:feed:v2';

const OVERS_SLIM_COLUMNS =
  'id, author_id, author_name, author_username, author_role, media_url, thumbnail_url, media_type, caption, tag, audio_label, duration_seconds, likes_count, comments_count, created_at';

function mapCompactOverRow(row) {
  const avatarUrl = row.author_id
    ? `/api/avatar?id=${row.author_id}&kind=avatar`
    : row.author_avatar_url && row.author_avatar_url.length <= 2048
      ? row.author_avatar_url
      : '';
  const rawThumb = String(row.thumbnail_url || '');
  const thumbnailUrl =
    rawThumb && (rawThumb.startsWith('data:') || rawThumb.length > 4096) && row.id
      ? `/api/avatar?id=${row.id}&kind=over_thumb`
      : rawThumb;
  return {
    ...row,
    thumbnail_url: thumbnailUrl,
    author_avatar_url: avatarUrl,
  };
}

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    await redisDeleteKeys(
      OVERS_CACHE_KEY,
      'handover:overs:feed:v1',
      'handover:overs:feed:v2:12',
      'handover:overs:feed:v2:15',
      'handover:overs:feed:v2:20'
    );
    return res.status(200).json({ ok: true, invalidated: OVERS_CACHE_KEY });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  const singleId = String(req.query?.id || '').trim();
  if (singleId) {
    try {
      return await respondWithRedisCache(req, res, {
        key: `handover:overs:item:v1:${singleId}`,
        ttlSeconds: 300,
        staleSeconds: 300,
        loader: async () => {
          const { data, error } = await supabase
            .from('overs')
            .select(OVERS_SLIM_COLUMNS)
            .eq('id', singleId)
            .maybeSingle();
          if (error || !data) return null;
          return mapCompactOverRow(data);
        },
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
    }
  }

  const rawLimit = Number(req.query?.limit || 15);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(40, Math.floor(rawLimit)))
    : 15;
  const before = String(req.query?.before || '').trim();

  // Only cache the default first page in Redis; cursor pages query slim columns directly
  if (before) {
    try {
      const { data, error } = await supabase
        .from('overs')
        .select(OVERS_SLIM_COLUMNS)
        .lt('created_at', before)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error || !Array.isArray(data)) {
        return res.status(200).json({ ok: true, cache: 'BYPASS', data: [] });
      }
      res.setHeader(
        'Cache-Control',
        'public, max-age=15, s-maxage=30, stale-while-revalidate=60'
      );
      return res.status(200).json({
        ok: true,
        cache: 'BYPASS',
        data: data.map(mapCompactOverRow),
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
    }
  }

  const cacheKey =
    limit === 15 ? OVERS_CACHE_KEY : `${OVERS_CACHE_KEY}:${limit}`;

  try {
    return await respondWithRedisCache(req, res, {
      key: cacheKey,
      ttlSeconds: 120,
      staleSeconds: 120,
      loader: async () => {
        const { data, error } = await supabase
          .from('overs')
          .select(OVERS_SLIM_COLUMNS)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (error || !Array.isArray(data)) return [];
        return data.map(mapCompactOverRow);
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
