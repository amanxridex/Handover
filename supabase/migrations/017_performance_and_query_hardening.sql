-- 017_performance_and_query_hardening.sql
-- Composite indexes for Overs engagement, Home likes/follows, and unread Notifications

create index if not exists idx_over_likes_actor_over
  on public.over_likes (actor_key, over_id);

create index if not exists idx_over_comments_over_created
  on public.over_comments (over_id, created_at asc);

create index if not exists idx_post_likes_actor_post
  on public.post_likes (actor_key, post_key);

create index if not exists idx_follows_follower_following
  on public.follows (follower_id, following_id);

create index if not exists idx_notifications_recipient_unread
  on public.notifications (recipient_id, created_at desc)
  where is_read = false;
