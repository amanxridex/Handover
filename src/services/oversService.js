import { isSupabaseConfigured, resolveAwsEndpointUrl, supabase } from '../lib/supabase';
import {
  fetchRedisEndpoint,
  getCachedValue,
  invalidateCachePrefix,
  invalidateServerRedisTags,
  withSwrCache,
} from './clientCache';
import { getClientActorKey } from './feedService';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Never select author_avatar_url in bulk feed queries: rows can hold multi-MB base64 blobs
const OVERS_SLIM_COLUMNS =
  'id, author_id, author_name, author_username, author_role, media_url, thumbnail_url, media_type, caption, tag, audio_label, duration_seconds, likes_count, comments_count, created_at';

function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

function formatDurationBadge(seconds) {
  const sec = Math.max(1, Math.round(Number(seconds) || 15));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function resolveOverAvatar(row) {
  const raw = String(row.author_avatar_url || '');
  if (raw && !raw.startsWith('data:')) {
    return raw;
  }
  if (raw && raw.length <= 2048) {
    return raw;
  }
  if (import.meta.env.PROD && isUuid(row.author_id)) {
    return `/api/avatar?id=${row.author_id}&kind=avatar`;
  }
  return '';
}

function mapOverRow(row) {
  const isVideo = row.media_type !== 'image';
  const rawThumb = String(row.thumbnail_url || '');
  const compactThumb =
    import.meta.env.PROD && rawThumb.startsWith('data:') && isUuid(row.id)
      ? `/api/avatar?id=${row.id}&kind=over_thumb`
      : rawThumb;
  return {
    id: row.id,
    authorId: row.author_id || '',
    feedType: 'for-you',
    username: row.author_username || 'creator',
    displayName: row.author_name || 'Creator',
    role: row.author_role === 'founder' ? 'Founder' : 'Creator',
    avatar: resolveOverAvatar(row),
    videoUrl: isVideo ? row.media_url : undefined,
    media: isVideo ? undefined : row.media_url,
    thumbnailUrl: compactThumb || (!isVideo ? row.media_url : '') || '',
    caption: row.caption || '',
    tag: row.tag || row.audio_label || 'Handover · Over',
    audioLabel: row.audio_label || 'Original audio',
    duration: formatDurationBadge(row.duration_seconds),
    likes: row.likes_count || 0,
    commentsCount: row.comments_count || 0,
    comments: [],
    createdAt: row.created_at,
  };
}

export async function fetchMyFollowingIds(profileId) {
  if (!isSupabaseConfigured || !supabase || !isUuid(profileId)) return new Set();
  return withSwrCache(
    `follows:ids:${profileId}`,
    async () => {
      try {
        const { data, error } = await supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', profileId)
          .limit(200);
        if (error || !Array.isArray(data)) return [];
        return data.map((r) => r.following_id).filter(Boolean);
      } catch {
        return [];
      }
    },
    { ttlMs: 30000 }
  ).then((arr) => new Set(Array.isArray(arr) ? arr : []));
}

export function getCachedOversFeed() {
  const cached = getCachedValue('overs:feed:v1');
  return Array.isArray(cached) ? cached : null;
}

export async function fetchOverById(overId) {
  const cleanId = String(overId || '').trim();
  if (!cleanId) return null;

  const cachedList = getCachedOversFeed();
  const cachedMatch = Array.isArray(cachedList)
    ? cachedList.find((o) => String(o.id) === cleanId)
    : null;
  if (cachedMatch) return cachedMatch;

  try {
    const res = await fetch(
      resolveAwsEndpointUrl(`/api/overs?id=${encodeURIComponent(cleanId)}`)
    );
    if (res.ok) {
      const json = await res.json();
      if (json?.data && json.data.id) {
        return mapOverRow(json.data);
      }
    }
  } catch {
    // Fallback to direct Supabase query
  }

  if (!isSupabaseConfigured || !supabase || !isUuid(cleanId)) return null;
  try {
    const { data, error } = await supabase
      .from('overs')
      .select(OVERS_SLIM_COLUMNS)
      .eq('id', cleanId)
      .maybeSingle();
    if (error || !data) return null;
    return mapOverRow(data);
  } catch {
    return null;
  }
}

export async function fetchOversFeed({
  limit = 15,
  before = null,
  force = false,
} = {}) {
  if (!isSupabaseConfigured || !supabase) return [];

  const cleanLimit = Math.max(1, Math.min(40, Number(limit) || 15));

  const loader = async () => {
    const endpoint = before
      ? `/api/overs?limit=${cleanLimit}&before=${encodeURIComponent(before)}`
      : `/api/overs?limit=${cleanLimit}`;
    const redisRows = await fetchRedisEndpoint(endpoint, { force });
    if (Array.isArray(redisRows)) {
      return redisRows.map(mapOverRow);
    }

    try {
      let query = supabase
        .from('overs')
        .select(OVERS_SLIM_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(cleanLimit);

      if (before) {
        query = query.lt('created_at', before);
      }

      const { data, error } = await query;
      if (error || !Array.isArray(data)) return [];
      return data.map(mapOverRow);
    } catch {
      return [];
    }
  };

  if (before) {
    return loader();
  }

  return withSwrCache('overs:feed:v1', loader, { ttlMs: 45000, force });
}

export async function fetchMyLikedOvers(overIds = [], profileId = null) {
  if (!isSupabaseConfigured || !supabase || !Array.isArray(overIds) || overIds.length === 0) {
    return new Set();
  }
  const uuidIds = overIds.filter(isUuid);
  if (uuidIds.length === 0) return new Set();

  const actorKey = getClientActorKey(profileId);
  try {
    const { data, error } = await supabase
      .from('over_likes')
      .select('over_id')
      .eq('actor_key', actorKey)
      .in('over_id', uuidIds);
    if (error || !Array.isArray(data)) return new Set();
    return new Set(data.map((r) => r.over_id));
  } catch {
    return new Set();
  }
}

async function tryUploadToR2(file, actorId) {
  try {
    const presignRes = await fetch(resolveAwsEndpointUrl('/api/overs-upload'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name || 'over.mp4',
        contentType: file.type || 'video/mp4',
        actorId,
      }),
    });
    if (!presignRes.ok) return null;
    const presign = await presignRes.json();
    if (!presign?.ok || !presign.uploadUrl || !presign.publicUrl) return null;

    const putRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });
    if (!putRes.ok) return null;
    return { publicUrl: presign.publicUrl, persisted: true };
  } catch {
    return null;
  }
}

export async function uploadOverMedia(file, actorId = 'guest') {
  if (!file) throw new Error('No media file selected.');

  const r2Result = await tryUploadToR2(file, actorId);
  if (r2Result) return r2Result;

  // Direct AWS Lightsail persistent media upload
  if (typeof window !== 'undefined' && import.meta.env.PROD) {
    try {
      const ext = (file.name?.split('.').pop() || (file.type?.startsWith('video/') ? 'mp4' : 'jpg')).toLowerCase();
      const uploadRes = await fetch(resolveAwsEndpointUrl('/api/storage/overs'), {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'x-file-ext': ext,
          'x-actor-id': String(actorId || 'creator'),
        },
        body: file,
      });
      if (uploadRes.ok) {
        const upJson = await uploadRes.json().catch(() => null);
        if (upJson?.ok && upJson.publicUrl) {
          return { publicUrl: upJson.publicUrl, persisted: true };
        }
      }
    } catch {
      // Fall back to storage below
    }
  }

  const fallbackUrl = URL.createObjectURL(file);
  if (!isSupabaseConfigured || !supabase || !supabase.storage) {
    return { publicUrl: fallbackUrl, persisted: false };
  }

  try {
    const ext = (file.name?.split('.').pop() || (file.type.startsWith('video/') ? 'mp4' : 'jpg')).toLowerCase();
    const safeActor = String(actorId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '');
    const path = `${safeActor}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('overs-media')
      .upload(path, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || undefined,
      });

    if (uploadError) {
      return { publicUrl: fallbackUrl, persisted: false };
    }

    const { data } = supabase.storage.from('overs-media').getPublicUrl(path);
    return {
      publicUrl: data?.publicUrl || fallbackUrl,
      persisted: Boolean(data?.publicUrl),
    };
  } catch {
    return { publicUrl: fallbackUrl, persisted: false };
  }
}

export async function publishOverRecord({
  authorId,
  authorName,
  authorUsername,
  authorAvatarUrl,
  authorRole,
  mediaUrl,
  thumbnailUrl = null,
  mediaType = 'video',
  caption = '',
  tag = '',
  audioLabel = 'Original audio',
  durationSeconds = 15,
}) {
  const validAuthorId = isUuid(authorId) ? authorId : null;
  const safeStoredAvatar =
    validAuthorId && authorAvatarUrl && authorAvatarUrl.length > 2048
      ? null
      : authorAvatarUrl || null;
  const resolvedThumbnail = thumbnailUrl || (mediaType === 'image' ? mediaUrl : null);

  const localItem = {
    id: `over-${Date.now()}`,
    feedType: 'for-you',
    username: authorUsername || 'creator',
    displayName: authorName || 'Creator',
    role: authorRole === 'founder' ? 'Founder' : 'Creator',
    avatar: authorAvatarUrl || '',
    videoUrl: mediaType === 'video' ? mediaUrl : undefined,
    media: mediaType === 'image' ? mediaUrl : undefined,
    thumbnailUrl: resolvedThumbnail || '',
    caption: caption.trim(),
    tag: tag.trim() || audioLabel,
    audioLabel,
    duration: formatDurationBadge(durationSeconds),
    likes: 0,
    commentsCount: 0,
    comments: [],
    createdAt: new Date().toISOString(),
  };

  if (!isSupabaseConfigured || !supabase) return localItem;

  try {
    const payload = {
      author_id: validAuthorId,
      author_name: authorName || 'Creator',
      author_username: authorUsername || 'creator',
      author_avatar_url: safeStoredAvatar,
      author_role: authorRole || 'creator',
      media_url: mediaUrl,
      thumbnail_url: resolvedThumbnail,
      media_type: mediaType,
      caption: caption.trim(),
      tag: tag.trim() || audioLabel,
      audio_label: audioLabel,
      duration_seconds: Number(durationSeconds) || 15,
    };

    const { data, error } = await supabase
      .from('overs')
      .insert(payload)
      .select(OVERS_SLIM_COLUMNS)
      .single();

    if (error || !data) return localItem;
    invalidateCachePrefix('overs:');
    invalidateCachePrefix('profile:overview:');
    const cleanUser = String(authorUsername || '').trim().replace(/^@+/, '').toLowerCase();
    invalidateServerRedisTags([
      'overs',
      validAuthorId ? `profile:${validAuthorId}` : null,
      cleanUser ? `profile:${cleanUser}` : null,
    ]);
    return mapOverRow(data);
  } catch {
    return localItem;
  }
}

export async function toggleOverLikeInDb(overId, profileId, nextLiked, nextCount) {
  if (!isSupabaseConfigured || !supabase || !isUuid(overId)) return;
  const actorKey = getClientActorKey(profileId);
  try {
    const tasks = [
      nextLiked
        ? supabase
            .from('over_likes')
            .upsert(
              { over_id: overId, actor_key: actorKey },
              { onConflict: 'over_id,actor_key' }
            )
        : supabase
            .from('over_likes')
            .delete()
            .eq('over_id', overId)
            .eq('actor_key', actorKey),
      supabase
        .from('overs')
        .update({ likes_count: Math.max(0, nextCount) })
        .eq('id', overId),
    ];
    await Promise.all(tasks);
    invalidateCachePrefix('overs:');
    invalidateServerRedisTags(['overs']);
  } catch {
    // Ignore when table is not yet migrated
  }
}

export async function fetchOverCommentsFromDb(overId) {
  if (!isSupabaseConfigured || !supabase || !isUuid(overId)) return [];
  try {
    const { data, error } = await supabase
      .from('over_comments')
      .select('id, author_username, body, created_at')
      .eq('over_id', overId)
      .order('created_at', { ascending: true })
      .limit(80);
    if (error || !Array.isArray(data)) return [];
    return data.map((row) => ({
      id: row.id,
      user: row.author_username || 'member',
      text: row.body,
    }));
  } catch {
    return [];
  }
}

export async function addOverCommentInDb({ overId, authorId, authorUsername, body, nextCount }) {
  if (!isSupabaseConfigured || !supabase || !isUuid(overId)) return null;
  try {
    const [{ data }] = await Promise.all([
      supabase
        .from('over_comments')
        .insert({
          over_id: overId,
          author_id: isUuid(authorId) ? authorId : null,
          author_username: authorUsername || 'you',
          body,
        })
        .select('id, author_username, body')
        .single(),
      supabase
        .from('overs')
        .update({ comments_count: Math.max(0, nextCount) })
        .eq('id', overId),
    ]);

    invalidateCachePrefix('overs:');
    invalidateServerRedisTags(['overs']);

    return data
      ? { id: data.id, user: data.author_username || 'you', text: data.body }
      : null;
  } catch {
    return null;
  }
}
