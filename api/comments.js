import {
  getServerSupabase,
  redisDeleteKeys,
  respondWithRedisCache,
} from './_lib/redisCache.js';

const COMMENTS_SLIM_COLUMNS =
  'id, post_id, post_key, parent_comment_id, author_id, author_name, author_username, author_role, author_company_name, body, likes_count, created_at';

function buildCommentsCacheKey(postKey) {
  return `handover:comments:v1:${String(postKey || '').trim()}`;
}

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    const body = typeof req.body === 'object' && req.body ? req.body : {};
    const postKey = String(body.postId || req.query?.postId || '').trim();
    if (!postKey) {
      return res.status(400).json({ ok: false, error: 'MISSING_POST_ID' });
    }
    const key = buildCommentsCacheKey(postKey);
    await redisDeleteKeys(key);
    return res.status(200).json({ ok: true, invalidated: key });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const postKey = String(req.query?.postId || '').trim();
  if (!postKey) {
    return res.status(400).json({ ok: false, error: 'MISSING_POST_ID' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  try {
    return await respondWithRedisCache(req, res, {
      key: buildCommentsCacheKey(postKey),
      ttlSeconds: 30,
      loader: async () => {
        const { data, error } = await supabase
          .from('post_comments')
          .select(COMMENTS_SLIM_COLUMNS)
          .eq('post_key', postKey)
          .order('created_at', { ascending: true })
          .limit(200);

        if (error || !Array.isArray(data)) return [];
        return data.map((row) => ({
          ...row,
          author_avatar_url: row.author_id
            ? `/api/avatar?id=${row.author_id}&kind=avatar`
            : '',
          author_company_logo_url: row.author_id
            ? `/api/avatar?id=${row.author_id}&kind=logo`
            : '',
        }));
      },
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
