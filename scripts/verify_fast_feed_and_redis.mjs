import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const migrationSql = read('supabase/migrations/036_fast_feed_redis_and_indexes.sql');
assert.match(migrationSql, /idx_posts_active_created/, '036 must add idx_posts_active_created');
assert.match(migrationSql, /idx_post_comments_post_created/, '036 must add idx_post_comments_post_created');
assert.match(migrationSql, /idx_post_likes_actor_post/, '036 must add idx_post_likes_actor_post');
assert.match(migrationSql, /comments_count integer/, 'get_feed_posts_slim must return comments_count');
assert.match(migrationSql, /author_frame_id text/, 'get_feed_posts_slim must return author_frame_id');
assert.match(migrationSql, /p\.image_url like 'data:%'/, 'get_feed_posts_slim must offload all data: image URIs');

const avatarJs = read('api/avatar.js');
assert.match(avatarJs, /handover:media:\$\{kind\}:\$\{id\.toLowerCase\(\)\}/, 'api/avatar.js must cache media in Redis');
assert.match(avatarJs, /if-none-match/, 'api/avatar.js must support ETag 304');
assert.match(avatarJs, /X-Cache/, 'api/avatar.js must emit X-Cache header');

const feedJs = read('api/feed.js');
assert.match(feedJs, /handover:feed:posts:v3/, 'api/feed.js must use handover:feed:posts:v3');
assert.match(feedJs, /raw\.startsWith\('data:'\)/, 'api/feed.js must strip all data: URIs');
assert.match(feedJs, /ttlSeconds:\s*120/, 'api/feed.js must use 120s Redis TTL');
assert.match(feedJs, /staleSeconds:\s*120/, 'api/feed.js must use 120s stale-while-revalidate');

const invalidateJs = read('api/invalidate.js');
assert.match(invalidateJs, /handover:feed:posts:v3/, 'api/invalidate.js must invalidate v3 feed key');
assert.match(invalidateJs, /handover:media:avatar:\$\{suffix\}/, 'api/invalidate.js must invalidate avatar media cache');

const feedServiceJs = read('src/services/feedService.js');
assert.match(feedServiceJs, /commentsCount:\s*Number\(/, 'feedService.js must map commentsCount from feed row');
assert.match(feedServiceJs, /authorFrameId:\s*row\.author_frame_id/, 'feedService.js must map authorFrameId');
assert.match(feedServiceJs, /invalidateServerRedisTags\(\['feed'/, 'feedService.js must invalidate feed on comment');

const homeFeedJsx = read('src/components/HomeFeedScreen.jsx');
assert.match(homeFeedJsx, /feed-quick-composer/, 'HomeFeedScreen must render quick composer pill');
assert.match(homeFeedJsx, /feed-filter-row/, 'HomeFeedScreen must render live filter pills');
assert.match(homeFeedJsx, /frameId=\{post\.authorFrameId/, 'HomeFeedScreen must render FramedCircleAvatar with authorFrameId');
assert.ok(!homeFeedJsx.includes('feed-stories-row'), 'HomeFeedScreen must replace dummy STORY_CAPSULES row');

console.log('verify_fast_feed_and_redis: ALL CHECKS PASSED');
