import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildProfileCacheKey(profileId, username, mode = 'overview') {
  const cleanId = UUID_RE.test(String(profileId || '')) ? String(profileId) : '';
  const cleanUser = String(username || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  const prefix = mode === 'public' ? 'handover:profile:public:v3' : 'handover:profile:overview:v4';
  return `${prefix}:${cleanId || cleanUser || 'unknown'}`;
}

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    const body = typeof req.body === 'object' ? req.body : {};
    const keys = [
      body.id ? buildProfileCacheKey(body.id, '', 'overview') : null,
      body.username ? buildProfileCacheKey('', body.username, 'overview') : null,
      body.username ? buildProfileCacheKey('', body.username, 'public') : null,
    ].filter(Boolean);
    if (keys.length) await redisDeleteKeys(keys);
    return res.status(200).json({ ok: true, invalidated: keys });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const mode = String(req.query?.mode || 'overview').trim().toLowerCase();
  const profileId = String(req.query?.id || '').trim();
  const cleanUsername = String(req.query?.username || '')
    .trim()
    .replace(/^@+/, '');
  const hasId = UUID_RE.test(profileId);

  if (!hasId && !cleanUsername) {
    return res.status(400).json({ ok: false, error: 'MISSING_PROFILE_KEY' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  if (mode === 'public') {
    const publicKey = buildProfileCacheKey('', cleanUsername, 'public');
    try {
      return await respondWithRedisCache(req, res, {
        key: publicKey,
        ttlSeconds: 90,
        loader: async () => {
          const { data, error } = await supabase
            .from('profiles')
            .select(
              'id, full_name, username, role, company_name, sector, company_pitch, bio, content_types, diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id'
            )
            .ilike('username', cleanUsername)
            .limit(1)
            .maybeSingle();

          if (error || !data) return null;
          let tags = [];
          try {
            const { data: tagRows } = await supabase.rpc('sync_and_get_user_tags', {
              p_user_id: data.id,
            });
            if (Array.isArray(tagRows)) tags = tagRows;
          } catch {
            tags = [];
          }
          return {
            id: data.id,
            fullName: data.full_name || 'Handover Member',
            username: data.username || cleanUsername.toLowerCase(),
            avatar: `/api/avatar?id=${data.id}&kind=avatar`,
            role: data.role || 'creator',
            companyName: data.company_name || '',
            companyLogoUrl:
              data.role === 'founder' ? `/api/avatar?id=${data.id}&kind=logo` : '',
            sector: data.sector || '',
            companyPitch: data.company_pitch || '',
            bio: data.bio || data.company_pitch || '',
            contentTypes: Array.isArray(data.content_types) ? data.content_types : [],
            diamonds: Number.isFinite(Number(data.diamonds)) ? Number(data.diamonds) : 10000,
            giftDiamondsSent: Number(data.gift_diamonds_sent) || 0,
            giftDiamondsReceived: Number(data.gift_diamonds_received) || 0,
            giftingXp: Number(data.gifting_xp) || 0,
            profileLevel: Number(data.profile_level) || 1,
            equippedFrameId: data.equipped_frame_id || '',
            equippedTickId: data.equipped_tick_id || '',
            tags,
          };
        },
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
    }
  }

  const cacheKey = buildProfileCacheKey(hasId ? profileId : '', cleanUsername, 'overview');

  try {
    return await respondWithRedisCache(req, res, {
      key: cacheKey,
      ttlSeconds: 60,
      loader: async () => {
        const applyAuthorFilter = (query) => {
          if (hasId && cleanUsername) {
            return query.or(
              `author_id.eq.${profileId},author_username.ilike.${cleanUsername}`
            );
          }
          if (hasId) return query.eq('author_id', profileId);
          return query.ilike('author_username', cleanUsername);
        };

        const postsQuery = applyAuthorFilter(
          supabase
            .from('posts')
            .select('id, headline, image_url, category, likes_count, created_at')
            .eq('is_deleted', false)
            .order('created_at', { ascending: false })
            .limit(30)
        );

        const oversQuery = applyAuthorFilter(
          supabase
            .from('overs')
            .select(
              'id, author_id, author_name, author_username, author_role, media_url, thumbnail_url, media_type, caption, tag, audio_label, duration_seconds, likes_count, comments_count, created_at'
            )
            .order('created_at', { ascending: false })
            .limit(30)
        );

        const followersPromise = hasId
          ? supabase
              .from('follows')
              .select('*', { count: 'exact', head: true })
              .eq('following_id', profileId)
          : Promise.resolve({ count: 0 });

        const followingPromise = hasId
          ? supabase
              .from('follows')
              .select('*', { count: 'exact', head: true })
              .eq('follower_id', profileId)
          : Promise.resolve({ count: 0 });

        const profileDiamondsPromise = hasId
          ? supabase
              .from('profiles')
              .select('id, diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id')
              .eq('id', profileId)
              .maybeSingle()
          : supabase
              .from('profiles')
              .select('id, diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id')
              .ilike('username', cleanUsername)
              .limit(1)
              .maybeSingle();

        const [postsRes, oversRes, followersRes, followingRes, profileDiaRes] = await Promise.all([
          postsQuery,
          oversQuery,
          followersPromise,
          followingPromise,
          profileDiamondsPromise,
        ]);

        const rawPosts = Array.isArray(postsRes.data) ? postsRes.data : [];
        const posts = rawPosts.map((row) => ({
          ...row,
          image_url:
            row.image_url && row.image_url.length > 48000
              ? `/api/avatar?id=${row.id}&kind=post`
              : row.image_url || '',
        }));
        const overs = Array.isArray(oversRes.data) ? oversRes.data : [];
        const pRow = profileDiaRes?.data || {};
        const rawDia = pRow.diamonds;
        const resolvedId = hasId ? profileId : pRow.id || '';
        let tags = [];
        if (UUID_RE.test(String(resolvedId || ''))) {
          try {
            const { data: tagRows } = await supabase.rpc('sync_and_get_user_tags', {
              p_user_id: resolvedId,
            });
            if (Array.isArray(tagRows)) tags = tagRows;
          } catch {
            tags = [];
          }
        }
        return {
          posts,
          overs,
          followersCount: followersRes.count || 0,
          followingCount: followingRes.count || 0,
          postsCount: posts.length,
          oversCount: overs.length,
          diamonds: Number.isFinite(Number(rawDia)) ? Number(rawDia) : 10000,
          giftDiamondsSent: Number(pRow.gift_diamonds_sent) || 0,
          giftDiamondsReceived: Number(pRow.gift_diamonds_received) || 0,
          giftingXp: Number(pRow.gifting_xp) || 0,
          profileLevel: Number(pRow.profile_level) || 1,
          equippedFrameId: pRow.equipped_frame_id || '',
          equippedTickId: pRow.equipped_tick_id || '',
          tags,
        };
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
