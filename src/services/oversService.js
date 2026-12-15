import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { getClientActorKey } from './feedService';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

function formatDurationBadge(seconds) {
  const sec = Math.max(1, Math.round(Number(seconds) || 15));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function mapOverRow(row) {
  const isVideo = row.media_type !== 'image';
  return {
    id: row.id,
    feedType: 'for-you',
    username: row.author_username || 'creator',
    displayName: row.author_name || 'Creator',
    role: row.author_role === 'founder' ? 'Founder' : 'Creator',
    avatar: row.author_avatar_url || '',
    videoUrl: isVideo ? row.media_url : undefined,
    media: isVideo ? undefined : row.media_url,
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

export async function fetchOversFeed() {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('overs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(40);
    if (error || !Array.isArray(data)) return [];
    return data.map(mapOverRow);
  } catch {
    return [];
  }
}

async function tryUploadToR2(file, actorId) {
  try {
    const presignRes = await fetch('/api/overs-upload', {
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

  const fallbackUrl = URL.createObjectURL(file);
  if (!isSupabaseConfigured || !supabase) {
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
  mediaType = 'video',
  caption = '',
  tag = '',
  audioLabel = 'Original audio',
  durationSeconds = 15,
}) {
  const localItem = {
    id: `over-${Date.now()}`,
    feedType: 'for-you',
    username: authorUsername || 'creator',
    displayName: authorName || 'Creator',
    role: authorRole === 'founder' ? 'Founder' : 'Creator',
    avatar: authorAvatarUrl || '',
    videoUrl: mediaType === 'video' ? mediaUrl : undefined,
    media: mediaType === 'image' ? mediaUrl : undefined,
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
      author_id: isUuid(authorId) ? authorId : null,
      author_name: authorName || 'Creator',
      author_username: authorUsername || 'creator',
      author_avatar_url: authorAvatarUrl || null,
      author_role: authorRole || 'creator',
      media_url: mediaUrl,
      media_type: mediaType,
      caption: caption.trim(),
      tag: tag.trim() || audioLabel,
      audio_label: audioLabel,
      duration_seconds: Number(durationSeconds) || 15,
    };

    const { data, error } = await supabase
      .from('overs')
      .insert(payload)
      .select('*')
      .single();

    if (error || !data) return localItem;
    return mapOverRow(data);
  } catch {
    return localItem;
  }
}

export async function toggleOverLikeInDb(overId, profileId, nextLiked, nextCount) {
  if (!isSupabaseConfigured || !supabase || !isUuid(overId)) return;
  const actorKey = getClientActorKey(profileId);
  try {
    if (nextLiked) {
      await supabase
        .from('over_likes')
        .upsert({ over_id: overId, actor_key: actorKey }, { onConflict: 'over_id,actor_key' });
    } else {
      await supabase
        .from('over_likes')
        .delete()
        .eq('over_id', overId)
        .eq('actor_key', actorKey);
    }
    await supabase
      .from('overs')
      .update({ likes_count: Math.max(0, nextCount) })
      .eq('id', overId);
  } catch {
    // Ignore when table is not yet migrated
  }
}

export async function fetchOverCommentsFromDb(overId) {
  if (!isSupabaseConfigured || !supabase || !isUuid(overId)) return [];
  try {
    const { data, error } = await supabase
      .from('over_comments')
      .select('*')
      .eq('over_id', overId)
      .order('created_at', { ascending: true });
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
    const { data } = await supabase
      .from('over_comments')
      .insert({
        over_id: overId,
        author_id: isUuid(authorId) ? authorId : null,
        author_username: authorUsername || 'you',
        body,
      })
      .select('*')
      .single();

    await supabase
      .from('overs')
      .update({ comments_count: Math.max(0, nextCount) })
      .eq('id', overId);

    return data
      ? { id: data.id, user: data.author_username || 'you', text: data.body }
      : null;
  } catch {
    return null;
  }
}
