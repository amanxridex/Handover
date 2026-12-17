-- 036_fast_feed_redis_and_indexes.sql
-- Fast Home Feed & Media Redis Optimization:
-- 1. Partial/composite indexes for active feed posts, comment counts, and like lookups
-- 2. Upgrade get_feed_posts_slim() to strip ALL data: URIs, include comments_count & author_frame_id

create index if not exists idx_posts_active_created
  on public.posts (created_at desc)
  where coalesce(is_deleted, false) = false;

create index if not exists idx_post_comments_post_created
  on public.post_comments (post_id, created_at desc);

create index if not exists idx_post_likes_actor_post
  on public.post_likes (actor_key, post_key);

drop function if exists public.get_feed_posts_slim(integer);

create function public.get_feed_posts_slim(p_limit integer default 25)
returns table (
  id uuid,
  author_id uuid,
  headline text,
  image_url text,
  likes_count integer,
  comments_count integer,
  created_at timestamptz,
  author_name text,
  author_username text,
  author_avatar_url text,
  author_role text,
  author_company_name text,
  author_company_logo_url text,
  author_frame_id text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.author_id,
    p.headline,
    case
      when p.image_url is null or btrim(p.image_url) = '' then null
      when p.image_url like 'data:%' then '/api/avatar?id=' || p.id::text || '&kind=post'
      else public.compact_media_ref(p.image_url, p.id, 'post')
    end as image_url,
    coalesce(p.likes_count, 0)::integer as likes_count,
    (
      select count(*)::integer
      from public.post_comments pc
      where pc.post_id = p.id
    ) as comments_count,
    p.created_at,
    coalesce(pr.full_name, p.author_name) as author_name,
    coalesce(pr.username, p.author_username) as author_username,
    case
      when p.author_id is not null then '/api/avatar?id=' || p.author_id::text || '&kind=avatar'
      when p.author_avatar_url like 'data:%' then null
      else public.compact_media_ref(p.author_avatar_url, null, 'avatar')
    end as author_avatar_url,
    coalesce(pr.role, p.author_role) as author_role,
    coalesce(pr.company_name, p.author_company_name) as author_company_name,
    case
      when coalesce(pr.role, p.author_role) = 'founder' and p.author_id is not null then
        '/api/avatar?id=' || p.author_id::text || '&kind=logo'
      else null
    end as author_company_logo_url,
    coalesce(pr.equipped_frame_id, '') as author_frame_id
  from public.posts p
  left join public.profiles pr on pr.id = p.author_id
  where coalesce(p.is_deleted, false) = false
  order by p.created_at desc
  limit greatest(1, least(50, coalesce(p_limit, 25)));
$$;

grant execute on function public.get_feed_posts_slim(integer) to anon, authenticated;
