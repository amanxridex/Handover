import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const FOUNDERS_CACHE_KEY = 'handover:founders:directory:v2';
const CREATORS_CACHE_KEY = 'handover:creators:directory:v1';
const ROOMS_CACHE_KEY = 'handover:rooms:public:v1';

export default async function handler(req, res) {
  const kind = String(req.query?.kind || 'founders').trim().toLowerCase();

  if (req.method === 'POST' || req.method === 'DELETE') {
    const key =
      kind === 'creators'
        ? CREATORS_CACHE_KEY
        : kind === 'rooms'
          ? ROOMS_CACHE_KEY
          : FOUNDERS_CACHE_KEY;
    await redisDeleteKeys(key, 'handover:founders:directory:v1');
    return res.status(200).json({ ok: true, invalidated: key });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  try {
    if (kind === 'creators') {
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
    }

    if (kind === 'rooms') {
      return await respondWithRedisCache(req, res, {
        key: ROOMS_CACHE_KEY,
        ttlSeconds: 5,
        loader: async () => {
          const { data, error } = await supabase.rpc('list_public_audio_rooms_fast');
          if (!error && Array.isArray(data)) {
            return data;
          }
          return [];
        },
      });
    }

    return await respondWithRedisCache(req, res, {
      key: FOUNDERS_CACHE_KEY,
      ttlSeconds: 120,
      loader: async () => {
        const { data, error } = await supabase
          .from('profiles')
          .select(
            'id, full_name, username, role, company_name, company_pitch, sector, website_url, instagram_handle, created_at'
          )
          .eq('role', 'founder')
          .eq('onboarding_completed', true)
          .order('created_at', { ascending: false })
          .limit(50);

        if (error || !Array.isArray(data)) return [];
        return data.map((row) => ({
          ...row,
          avatar_url: `/api/avatar?id=${row.id}&kind=avatar`,
          company_logo_url: `/api/avatar?id=${row.id}&kind=founder`,
        }));
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
