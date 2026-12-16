-- Migration 019: Add thumbnail_url cover support to Overs

alter table public.overs
  add column if not exists thumbnail_url text;

drop function if exists public.get_overs_feed_slim(integer, timestamptz);

create or replace function public.get_overs_feed_slim(
  p_limit integer default 15,
  p_before timestamptz default null
)
returns table (
  id uuid,
  author_id uuid,
  author_name text,
  author_username text,
  author_avatar_url text,
  author_role text,
  media_url text,
  thumbnail_url text,
  media_type text,
  caption text,
  tag text,
  audio_label text,
  duration_seconds numeric,
  likes_count integer,
  comments_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.id,
    o.author_id,
    o.author_name,
    o.author_username,
    case
      when o.author_id is not null then '/api/avatar?id=' || o.author_id::text || '&kind=avatar'
      else public.compact_media_ref(o.author_avatar_url, o.id, 'over')
    end as author_avatar_url,
    o.author_role,
    o.media_url,
    o.thumbnail_url,
    o.media_type,
    o.caption,
    o.tag,
    o.audio_label,
    o.duration_seconds,
    o.likes_count,
    o.comments_count,
    o.created_at
  from public.overs o
  where p_before is null or o.created_at < p_before
  order by o.created_at desc
  limit greatest(1, least(40, coalesce(p_limit, 15)));
$$;

grant execute on function public.get_overs_feed_slim(integer, timestamptz) to anon, authenticated;
