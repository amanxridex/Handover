import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const CREATORS_CACHE_KEY = 'handover:creators:directory:v1';

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    await redisDeleteKeys(CREATORS_CACHE_KEY);
    return res.status(200).json({ ok: true, invalidated: CREATORS_CACHE_KEY });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  try {
    return await respondWithRedisCache(req, res, {
      key: CREATORS_CACHE_KEY,
      ttlSeconds: 120,
      loader: async () => {
        const { data, error } = await supabase
          .from('profiles')
          .select(
            'id, full_name, username, role, content_types, instagram_handle, bio, created_at'
          )
          .eq('role', 'creator')
          .eq('onboarding_completed', true)
          .order('created_at', { ascending: false })
          .limit(30);

        if (error || !Array.isArray(data)) return [];
        return data.map((row) => ({
          ...row,
          avatar_url: `/api/avatar?id=${row.id}&kind=avatar`,
        }));
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
