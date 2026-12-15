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
        ttlSeconds: 15,
        loader: async () => {
          const { data: rooms, error } = await supabase
            .from('audio_rooms')
            .select(
              `
              id,
              room_code,
              name,
              visibility,
              host_id,
              status,
              created_at,
              host:profiles (
                id,
                full_name,
                username
              )
            `
            )
            .eq('status', 'live')
            .eq('visibility', 'public')
            .order('created_at', { ascending: false })
            .limit(30);

          if (error || !Array.isArray(rooms) || rooms.length === 0) {
            return [];
          }

          const roomIds = rooms.map((r) => r.id).filter(Boolean);
          const countsByRoom = {};
          if (roomIds.length > 0) {
            const { data: parts } = await supabase
              .from('audio_room_participants')
              .select('room_id')
              .in('room_id', roomIds)
              .eq('is_connected', true);
            if (Array.isArray(parts)) {
              for (const p of parts) {
                countsByRoom[p.room_id] = (countsByRoom[p.room_id] || 0) + 1;
              }
            }
          }

          return rooms.map((r) => {
            const host = Array.isArray(r.host) ? r.host[0] : r.host;
            return {
              id: r.id,
              room_code: r.room_code,
              name: r.name,
              visibility: r.visibility,
              host_id: r.host_id,
              status: r.status,
              created_at: r.created_at,
              host_name: host?.full_name || 'Host',
              host_username: host?.username || 'host',
              host_avatar: r.host_id
                ? `/api/avatar?id=${r.host_id}&kind=avatar`
                : '',
              participant_count: countsByRoom[r.id] || 1,
            };
          });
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
