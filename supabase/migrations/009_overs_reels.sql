-- Migration 009: Overs (Reels-style short videos), likes, comments, and media storage

create table if not exists public.overs (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references public.profiles(id) on delete set null,
  author_name text not null default 'Creator',
  author_username text not null default 'creator',
  author_avatar_url text,
  author_role text not null default 'creator',
  media_url text not null,
  media_type text not null default 'video' check (media_type in ('video', 'image')),
  caption text not null default '',
  tag text not null default '',
  audio_label text not null default 'Original audio',
  duration_seconds numeric(6, 2) default 15,
  likes_count integer not null default 0,
  comments_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_overs_created_at on public.overs (created_at desc);

create table if not exists public.over_likes (
  id uuid primary key default gen_random_uuid(),
  over_id uuid not null references public.overs(id) on delete cascade,
  actor_key text not null,
  created_at timestamptz not null default now(),
  unique (over_id, actor_key)
);

create index if not exists idx_over_likes_over on public.over_likes (over_id);

create table if not exists public.over_comments (
  id uuid primary key default gen_random_uuid(),
  over_id uuid not null references public.overs(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  author_username text not null default 'member',
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_over_comments_over on public.over_comments (over_id, created_at asc);

alter table public.overs enable row level security;
alter table public.over_likes enable row level security;
alter table public.over_comments enable row level security;

drop policy if exists "Overs are viewable by everyone" on public.overs;
create policy "Overs are viewable by everyone"
  on public.overs for select
  using (true);

drop policy if exists "Anyone can create overs" on public.overs;
create policy "Anyone can create overs"
  on public.overs for insert
  with check (true);

drop policy if exists "Anyone can update overs counters" on public.overs;
create policy "Anyone can update overs counters"
  on public.overs for update
  using (true);

drop policy if exists "Over likes are viewable by everyone" on public.over_likes;
create policy "Over likes are viewable by everyone"
  on public.over_likes for select
  using (true);

drop policy if exists "Anyone can like overs" on public.over_likes;
create policy "Anyone can like overs"
  on public.over_likes for insert
  with check (true);

drop policy if exists "Anyone can unlike overs" on public.over_likes;
create policy "Anyone can unlike overs"
  on public.over_likes for delete
  using (true);

drop policy if exists "Over comments are viewable by everyone" on public.over_comments;
create policy "Over comments are viewable by everyone"
  on public.over_comments for select
  using (true);

drop policy if exists "Anyone can comment on overs" on public.over_comments;
create policy "Anyone can comment on overs"
  on public.over_comments for insert
  with check (true);

insert into storage.buckets (id, name, public)
values ('overs-media', 'overs-media', true)
on conflict (id) do nothing;

drop policy if exists "Public read overs-media" on storage.objects;
create policy "Public read overs-media"
  on storage.objects for select
  using (bucket_id = 'overs-media');

drop policy if exists "Public upload overs-media" on storage.objects;
create policy "Public upload overs-media"
  on storage.objects for insert
  with check (bucket_id = 'overs-media');
