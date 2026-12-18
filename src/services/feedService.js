import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  fetchRedisEndpoint,
  getCachedValue,
  invalidateCachePrefix,
  invalidateServerRedisTags,
  withSwrCache,
} from './clientCache';
import { createActivityNotification } from './notificationsService';
import { getStoredSessionToken } from './profileService';

const ACTOR_KEY_STORAGE = 'handover_actor_key_v1';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return UUID_RE.test(String(value || ''));
}

export function getClientActorKey(profileId) {
  if (profileId) return `profile:${profileId}`;
  try {
    let existing = window.localStorage.getItem(ACTOR_KEY_STORAGE);
    if (!existing) {
      const rand =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      existing = `device:${rand}`;
      window.localStorage.setItem(ACTOR_KEY_STORAGE, existing);
    }
    return existing;
  } catch {
    return 'device:guest';
  }
}

export function formatRelativeTime(iso) {
  if (!iso) return 'Just now';
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  );
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function compactMediaField(raw, fallbackUrl, { allowEmptyFallback = true } = {}) {
  const val = String(raw || '');
  if (!val) return allowEmptyFallback ? fallbackUrl || '' : '';
  if (import.meta.env.PROD && (val.startsWith('data:') || val.length > 16000) && fallbackUrl) {
    return fallbackUrl;
  }
  return val;
}

function mapFeedPostRow(row) {
  const prof = Array.isArray(row.author) ? row.author[0] : row.author;
  const authorId = row.author_id || prof?.id || '';
  const authorRole = prof?.role || row.author_role || 'creator';
  const avatarFallback =
    import.meta.env.PROD && isUuid(authorId) ? `/api/avatar?id=${authorId}&kind=avatar` : '';
  const logoFallback =
    import.meta.env.PROD && authorRole === 'founder' && isUuid(authorId)
      ? `/api/avatar?id=${authorId}&kind=logo`
      : '';
  const postImgFallback =
    import.meta.env.PROD && isUuid(row.id) ? `/api/avatar?id=${row.id}&kind=post` : '';

  return {
    id: row.id,
    authorId,
    authorName: prof?.full_name || row.author_name || 'Handover Member',
    authorUsername: prof?.username || row.author_username || '',
    authorHandle: prof?.username
      ? `@${prof.username}`
      : row.author_username
        ? `@${row.author_username}`
        : '@member',
    avatar: compactMediaField(prof?.avatar_url || row.author_avatar_url, avatarFallback),
    authorRole,
    companyName: prof?.company_name || row.author_company_name || '',
    companyLogoUrl: compactMediaField(
      prof?.company_logo_url || row.author_company_logo_url,
      logoFallback
    ),
    time: formatRelativeTime(row.created_at),
    createdAt: row.created_at || null,
    headline: row.headline,
    image: compactMediaField(row.image_url, postImgFallback, {
      allowEmptyFallback: false,
    }),
    likesCount: row.likes_count || 0,
    commentsCount: Number(row.comments_count ?? row.commentsCount ?? 0),
    authorFrameId: row.author_frame_id || prof?.equipped_frame_id || '',
    authorTickId: row.author_tick_id || prof?.equipped_tick_id || '',
    liked: false,
  };
}

export function getCachedFeedPosts() {
  const cached = getCachedValue('feed:raw_posts');
  return Array.isArray(cached) ? cached.map(mapFeedPostRow) : null;
}

export async function fetchFeedPosts({ force = false } = {}) {
  if (!isSupabaseConfigured || !supabase) return [];
  const rawRows = await withSwrCache(
    'feed:raw_posts',
    async () => {
      const redisRows = await fetchRedisEndpoint('/api/feed', { force });
      if (Array.isArray(redisRows)) {
        return redisRows;
      }

      try {
        if (import.meta.env.PROD) {
          const { data: slimData, error: slimError } = await supabase.rpc(
            'get_feed_posts_slim',
            { p_limit: 25 }
          );
          if (!slimError && Array.isArray(slimData)) {
            return slimData;
          }
        }

        const selectCols = import.meta.env.PROD
          ? `
            id,
            author_id,
            headline,
            image_url,
            likes_count,
            created_at,
            author_name,
            author_username,
            author_role,
            author_company_name,
            author:profiles (
              id,
              full_name,
              username,
              role,
              company_name
            )
          `
          : `
            id,
            author_id,
            headline,
            image_url,
            likes_count,
            created_at,
            author_name,
            author_username,
            author_avatar_url,
            author_role,
            author_company_name,
            author_company_logo_url,
            author:profiles (
              id,
              full_name,
              username,
              role,
              company_name
            )
          `;

        const { data, error } = await supabase
          .from('posts')
          .select(selectCols)
          .eq('is_deleted', false)
          .order('created_at', { ascending: false })
          .limit(25);

        if (error || !Array.isArray(data)) return [];
        return data;
      } catch {
        return [];
      }
    },
    { ttlMs: 45000, force }
  );

  return Array.isArray(rawRows) ? rawRows.map(mapFeedPostRow) : [];
}

export async function fetchFeedEngagement({ postKeys, actorKey }) {
  if (!isSupabaseConfigured || !supabase || !postKeys?.length) {
    return { countersByPost: {}, likedPostKeys: new Set(), commentCountsByPost: {} };
  }
  try {
    const [countersRes, likesRes, rpcCommentsRes] = await Promise.all([
      supabase
        .from('post_counters')
        .select('post_key, likes_count')
        .in('post_key', postKeys),
      supabase
        .from('post_likes')
        .select('post_key')
        .eq('actor_key', actorKey)
        .in('post_key', postKeys),
      supabase.rpc('get_post_comment_counts', { p_post_keys: postKeys }),
    ]);

    const countersByPost = {};
    if (Array.isArray(countersRes.data)) {
      for (const row of countersRes.data) {
        countersByPost[row.post_key] = row.likes_count || 0;
      }
    }

    const likedPostKeys = new Set();
    if (Array.isArray(likesRes.data)) {
      for (const row of likesRes.data) {
        likedPostKeys.add(row.post_key);
      }
    }

    const commentCountsByPost = {};
    if (!rpcCommentsRes.error && Array.isArray(rpcCommentsRes.data)) {
      for (const row of rpcCommentsRes.data) {
        commentCountsByPost[row.post_key] = Number(row.comments_count || 0);
      }
    } else {
      const commentsRes = await supabase
        .from('post_comments')
        .select('post_key')
        .in('post_key', postKeys);
      if (Array.isArray(commentsRes.data)) {
        for (const row of commentsRes.data) {
          commentCountsByPost[row.post_key] =
            (commentCountsByPost[row.post_key] || 0) + 1;
        }
      }
    }

    return { countersByPost, likedPostKeys, commentCountsByPost };
  } catch {
    return { countersByPost: {}, likedPostKeys: new Set(), commentCountsByPost: {} };
  }
}

export async function createFeedPost(post) {
  if (!isSupabaseConfigured || !supabase) {
    return { post: null, error: 'Database not configured' };
  }

  const token = getStoredSessionToken();

  try {
    if (token) {
      const { data, error } = await supabase.rpc('create_authenticated_post', {
        p_session_token: token,
        p_headline: post.headline,
        p_image_url: post.image || null,
        p_category: 'Personal',
      });

      const row = Array.isArray(data) ? data[0] : data;
      if (!error && row?.id) {
        invalidateCachePrefix('feed:');
        invalidateCachePrefix('home:');
        invalidateCachePrefix('profile:');
        const handleTag = (row.author_username || post.authorHandle || '')
          .replace(/^@+/, '')
          .toLowerCase();
        invalidateServerRedisTags([
          'feed',
          post.authorId ? `profile:${post.authorId}` : null,
          handleTag ? `profile:${handleTag}` : null,
        ]);

        return {
          post: {
            ...post,
            id: row.id,
            authorName: row.author_name || post.authorName,
            authorHandle: row.author_username
              ? `@${row.author_username}`
              : post.authorHandle,
            avatar: row.author_avatar_url || post.avatar,
            authorRole: row.author_role || post.authorRole,
            companyName: row.author_company_name || post.companyName || '',
            companyLogoUrl:
              row.author_company_logo_url || post.companyLogoUrl || '',
            time: 'Just now',
          },
          error: null,
        };
      }
      if (error) {
        return { post: null, error: error.message || 'Could not save post' };
      }
    }

    if (!post.authorId || !isUuid(post.authorId)) {
      return { post: null, error: 'Sign in again to sync posts to database' };
    }

    const { data, error } = await supabase
      .from('posts')
      .insert({
        author_id: post.authorId,
        headline: post.headline,
        image_url: post.image || null,
        author_name: post.authorName,
        author_username: post.authorHandle.replace(/^@/, ''),
        author_avatar_url: post.avatar || null,
        author_role: post.authorRole || 'creator',
        author_company_name: post.companyName || null,
        author_company_logo_url: post.companyLogoUrl || null,
      })
      .select('id, created_at')
      .single();

    if (error || !data) {
      return { post: null, error: error?.message || 'Failed to publish post' };
    }
    invalidateCachePrefix('feed:');
    invalidateCachePrefix('home:');
    invalidateCachePrefix('profile:');
    const handleTag = (post.authorHandle || '').replace(/^@+/, '').toLowerCase();
    invalidateServerRedisTags([
      'feed',
      post.authorId ? `profile:${post.authorId}` : null,
      handleTag ? `profile:${handleTag}` : null,
    ]);
    return {
      post: {
        ...post,
        id: data.id,
        time: 'Just now',
      },
      error: null,
    };
  } catch (err) {
    return { post: null, error: err?.message || 'Network error saving post' };
  }
}

export async function togglePostLikeInDb({
  postId,
  actorKey,
  liked,
  likesCount,
}) {
  if (!isSupabaseConfigured || !supabase) return;
  const postKey = String(postId);
  const safeCount = Math.max(0, likesCount);
  try {
    const tasks = [];
    if (isUuid(postKey)) {
      tasks.push(
        supabase
          .from('posts')
          .update({ likes_count: safeCount })
          .eq('id', postKey)
      );
    } else {
      tasks.push(
        supabase
          .from('post_counters')
          .upsert(
            { post_key: postKey, likes_count: safeCount },
            { onConflict: 'post_key' }
          )
      );
    }

    if (actorKey) {
      if (liked) {
        tasks.push(
          supabase
            .from('post_likes')
            .upsert(
              { post_key: postKey, actor_key: actorKey },
              { onConflict: 'post_key,actor_key' }
            )
        );
      } else {
        tasks.push(
          supabase
            .from('post_likes')
            .delete()
            .eq('post_key', postKey)
            .eq('actor_key', actorKey)
        );
      }
    }

    await Promise.all(tasks);
    if (liked && isUuid(postKey)) {
      createActivityNotification({
        type: 'like',
        postId: postKey,
      });
    }
  } catch {
    // Ignore network error
  }
}

export async function fetchPostComments({ postId, actorKey, force = false }) {
  if (!isSupabaseConfigured || !supabase || !postId) return [];
  const postKey = String(postId);
  const isProd = Boolean(import.meta.env.PROD);
  try {
    const data = await withSwrCache(
      `comments:${postKey}`,
      async () => {
        const redisComments = await fetchRedisEndpoint(
          `/api/comments?postId=${encodeURIComponent(postKey)}`,
          { force }
        );
        if (Array.isArray(redisComments)) {
          return redisComments;
        }

        const selectCols = isProd
          ? 'id, post_id, post_key, parent_comment_id, author_id, author_name, author_username, author_role, author_company_name, body, likes_count, created_at'
          : 'id, post_id, post_key, parent_comment_id, author_id, author_name, author_username, author_avatar_url, author_role, author_company_name, author_company_logo_url, body, likes_count, created_at';

        const { data: rows, error } = await supabase
          .from('post_comments')
          .select(selectCols)
          .eq('post_key', postKey)
          .order('created_at', { ascending: true })
          .limit(200);

        if (error || !Array.isArray(rows)) return [];
        return rows;
      },
      { ttlMs: 25000, force }
    );

    if (!Array.isArray(data)) return [];

    let likedIds = new Set();
    if (actorKey && data.length > 0) {
      const commentIds = data.map((c) => c.id);
      const { data: likesData } = await supabase
        .from('comment_likes')
        .select('comment_id')
        .eq('actor_key', actorKey)
        .in('comment_id', commentIds);
      if (Array.isArray(likesData)) {
        likedIds = new Set(likesData.map((l) => l.comment_id));
      }
    }

    return data.map((row) => {
      const authorRole = row.author_role || 'creator';
      const avatarFallback =
        isProd && isUuid(row.author_id)
          ? `/api/avatar?id=${row.author_id}&kind=avatar`
          : '';
      const logoFallback =
        isProd && authorRole === 'founder' && isUuid(row.author_id)
          ? `/api/avatar?id=${row.author_id}&kind=logo`
          : '';
      return {
        id: row.id,
        postKey: row.post_key || postKey,
        parentCommentId: row.parent_comment_id || null,
        authorId: row.author_id || null,
        authorName: row.author_name || 'Member',
        authorUsername: row.author_username || '',
        authorAvatar: compactMediaField(row.author_avatar_url, avatarFallback),
        authorRole,
        companyName: row.author_company_name || '',
        companyLogoUrl: compactMediaField(row.author_company_logo_url, logoFallback),
        body: row.body,
        likesCount: row.likes_count || 0,
        liked: likedIds.has(row.id),
        time: formatRelativeTime(row.created_at),
        createdAt: row.created_at,
      };
    });
  } catch {
    return [];
  }
}

export async function createPostComment({
  postId,
  parentCommentId,
  authorId,
  authorName,
  authorUsername,
  authorAvatar,
  authorRole,
  companyName,
  companyLogoUrl,
  body,
}) {
  if (!isSupabaseConfigured || !supabase || !postId || !body?.trim()) {
    return null;
  }
  const postKey = String(postId);
  const validAuthorId = isUuid(authorId) ? authorId : null;
  const safeStoredAvatar =
    validAuthorId && authorAvatar && authorAvatar.length > 2048
      ? null
      : authorAvatar || null;
  const safeStoredLogo =
    validAuthorId && companyLogoUrl && companyLogoUrl.length > 2048
      ? null
      : companyLogoUrl || null;
  try {
    const payload = {
      post_id: isUuid(postKey) ? postKey : null,
      post_key: postKey,
      parent_comment_id: isUuid(parentCommentId) ? parentCommentId : null,
      author_id: validAuthorId,
      author_name: authorName || 'Member',
      author_username: authorUsername ? authorUsername.replace(/^@/, '') : null,
      author_avatar_url: safeStoredAvatar,
      author_role: authorRole || 'creator',
      author_company_name: companyName || null,
      author_company_logo_url: safeStoredLogo,
      body: body.trim(),
      likes_count: 0,
    };

    const { data, error } = await supabase
      .from('post_comments')
      .insert(payload)
      .select(
        'id, post_key, parent_comment_id, author_id, author_name, author_username, author_role, author_company_name, body, likes_count, created_at'
      )
      .single();

    if (error || !data) return null;

    invalidateCachePrefix(`comments:${postKey}`);
    invalidateServerRedisTags(['feed', `comments:${postKey}`]);

    if (isUuid(postKey)) {
      createActivityNotification({
        type: 'comment',
        postId: postKey,
        commentText: data.body,
      });
    }

    return {
      id: data.id,
      postKey: data.post_key,
      parentCommentId: data.parent_comment_id || null,
      authorId: data.author_id || null,
      authorName: data.author_name,
      authorUsername: data.author_username || '',
      authorAvatar: authorAvatar || '',
      authorRole: data.author_role || 'creator',
      companyName: data.author_company_name || '',
      companyLogoUrl: companyLogoUrl || '',
      body: data.body,
      likesCount: data.likes_count || 0,
      liked: false,
      time: 'Just now',
      createdAt: data.created_at,
    };
  } catch {
    return null;
  }
}

export async function toggleCommentLikeInDb({
  commentId,
  actorKey,
  liked,
  likesCount,
}) {
  if (!isSupabaseConfigured || !supabase || !isUuid(commentId)) return;
  const safeCount = Math.max(0, likesCount);
  try {
    const tasks = [
      supabase
        .from('post_comments')
        .update({ likes_count: safeCount })
        .eq('id', commentId),
    ];

    if (actorKey) {
      if (liked) {
        tasks.push(
          supabase
            .from('comment_likes')
            .upsert(
              { comment_id: commentId, actor_key: actorKey },
              { onConflict: 'comment_id,actor_key' }
            )
        );
      } else {
        tasks.push(
          supabase
            .from('comment_likes')
            .delete()
            .eq('comment_id', commentId)
            .eq('actor_key', actorKey)
        );
      }
    }

    await Promise.all(tasks);
    if (liked && isUuid(postKey)) {
      createActivityNotification({
        type: 'like',
        postId: postKey,
      });
    }
  } catch {
    // Ignore network error
  }
}

function buildProfileOverviewCacheKey(profileId, username) {
  const cleanId = isUuid(profileId) ? profileId : '';
  const cleanUser = (username || '').trim().replace(/^@+/, '').toLowerCase();
  return `profile:overview:v3:${cleanId || cleanUser || 'none'}`;
}

function hydrateOverviewTimestamps(raw) {
  return {
    ...raw,
    posts: Array.isArray(raw?.posts)
      ? raw.posts.map((p) => ({
        ...p,
        time: p.createdAt ? formatRelativeTime(p.createdAt) : p.time,
      }))
      : [],
    overs: Array.isArray(raw?.overs)
      ? raw.overs.map((o) => ({
        ...o,
        time: o.createdAt ? formatRelativeTime(o.createdAt) : o.time,
      }))
      : [],
  };
}

export function getCachedProfileOverview(profileId, username) {
  const cacheKey = buildProfileOverviewCacheKey(profileId, username);
  const raw = getCachedValue(cacheKey);
  if (!raw) return null;
  return hydrateOverviewTimestamps(raw);
}

function mapProfilePostRow(row) {
  return {
    id: row.id,
    title: row.headline,
    image: row.image_url || '',
    alt: row.headline,
    tag: row.category || 'Post',
    likesCount: row.likes_count || 0,
    createdAt: row.created_at || null,
    time: formatRelativeTime(row.created_at),
  };
}

function mapProfileOverRow(row) {
  const isVideo = row.media_type !== 'image';
  const sec = Math.max(1, Math.round(Number(row.duration_seconds) || 15));
  const duration = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return {
    id: row.id,
    authorId: row.author_id || '',
    username: row.author_username || 'creator',
    displayName: row.author_name || 'Creator',
    role: row.author_role === 'founder' ? 'Founder' : 'Creator',
    mediaType: isVideo ? 'video' : 'image',
    videoUrl: isVideo ? row.media_url : undefined,
    media: isVideo ? undefined : row.media_url,
    thumbnailUrl: row.thumbnail_url || (!isVideo ? row.media_url : '') || '',
    caption: row.caption || '',
    tag: row.tag || row.audio_label || 'Handover · Over',
    audioLabel: row.audio_label || 'Original audio',
    duration,
    likes: row.likes_count || 0,
    commentsCount: row.comments_count || 0,
    createdAt: row.created_at || null,
    time: formatRelativeTime(row.created_at),
  };
}

export async function fetchUserProfileOverview(
  profileId,
  username,
  { force = false } = {}
) {
  const empty = {
    posts: [],
    overs: [],
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    oversCount: 0,
    diamonds: null,
    giftDiamondsSent: 0,
    giftDiamondsReceived: 0,
    giftingXp: 0,
    profileLevel: 1,
    equippedFrameId: '',
    tags: [],
  };
  const hasId = Boolean(profileId && isUuid(profileId));
  const cleanUsername = (username || '').trim().replace(/^@+/, '');
  if (!isSupabaseConfigured || !supabase || (!hasId && !cleanUsername)) {
    return empty;
  }

  const cacheKey = buildProfileOverviewCacheKey(profileId, username);

  const rawOverview = await withSwrCache(
    cacheKey,
    async () => {
      const qs = new URLSearchParams();
      if (hasId) qs.set('id', profileId);
      if (cleanUsername) qs.set('username', cleanUsername);

      const redisData = await fetchRedisEndpoint(`/api/profile?${qs.toString()}`, {
        force,
      });
      if (redisData && Array.isArray(redisData.posts) && Array.isArray(redisData.overs)) {
        return {
          posts: redisData.posts.map(mapProfilePostRow),
          overs: redisData.overs.map(mapProfileOverRow),
          followersCount: redisData.followersCount || 0,
          followingCount: redisData.followingCount || 0,
          postsCount: redisData.postsCount ?? redisData.posts.length,
          oversCount: redisData.oversCount ?? redisData.overs.length,
          diamonds: Number.isFinite(Number(redisData.diamonds)) ? Number(redisData.diamonds) : null,
          giftDiamondsSent: Number(redisData.giftDiamondsSent) || 0,
          giftDiamondsReceived: Number(redisData.giftDiamondsReceived) || 0,
          giftingXp: Number(redisData.giftingXp) || 0,
          profileLevel: Number(redisData.profileLevel) || 1,
          equippedFrameId: redisData.equippedFrameId || '',
          tags: Array.isArray(redisData.tags) ? redisData.tags : [],
        };
      }

      try {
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

        const profileDiaPromise = hasId
          ? supabase
              .from('profiles')
              .select('diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id')
              .eq('id', profileId)
              .maybeSingle()
          : supabase
              .from('profiles')
              .select('diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level, equipped_frame_id, equipped_tick_id')
              .ilike('username', cleanUsername)
              .limit(1)
              .maybeSingle();

        const [postsRes, oversRes, followersRes, followingRes, profileDiaRes] = await Promise.all([
          postsQuery,
          oversQuery,
          followersPromise,
          followingPromise,
          profileDiaPromise,
        ]);

        const posts = Array.isArray(postsRes.data)
          ? postsRes.data.map(mapProfilePostRow)
          : [];
        const overs = Array.isArray(oversRes.data)
          ? oversRes.data.map(mapProfileOverRow)
          : [];
        const pRow = profileDiaRes?.data || {};
        const rawDia = pRow.diamonds;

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
        };
      } catch {
        return empty;
      }
    },
    { ttlMs: 45000, force }
  );

  if (!rawOverview) return empty;
  return hydrateOverviewTimestamps(rawOverview);
}
