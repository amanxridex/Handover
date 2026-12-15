import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const ROOMS_CACHE_KEY = 'handover:rooms:public:v1';

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    await redisDeleteKeys(ROOMS_CACHE_KEY);
    return res.status(200).json({ ok: true, invalidated: ROOMS_CACHE_KEY });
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
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
