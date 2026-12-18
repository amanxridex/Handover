import { redisDeleteKeys } from '../../api/_lib/redisCache.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function fetchAdminDashboardData({
  pgPool,
  redis = null,
  searchQuery = '',
  roleFilter = 'all',
  runtime = {},
} = {}) {
  if (!pgPool) {
    throw new Error('DB_UNAVAILABLE');
  }

  const q = String(searchQuery || '').trim();
  const qPattern = `%${q}%`;
  const cleanRole = String(roleFilter || 'all').trim().toLowerCase();

  const [
    summaryRes,
    seriesRes,
    rolesRes,
    platformsRes,
    callStatesRes,
    sectorsRes,
    usersRes,
    roomsRes,
    callsRes,
    postsRes,
    oversRes,
    dealsRes,
    appsRes,
    feedbackRes,
    dbMetaRes,
    ecoSummaryRes,
    giftEventsRes,
    topGiftersRes,
    topReceiversRes,
    giftCatalogRes,
    frameCatalogRes,
    packCatalogRes,
    referralSummaryRes,
    referralsListRes,
    topReferrersRes,
  ] = await Promise.all([
    pgPool.query(`
      SELECT
        (SELECT count(*) FROM public.profiles)::int AS total_users,
        (SELECT count(*) FROM public.profiles WHERE onboarding_completed = true)::int AS onboarded_users,
        (SELECT count(*) FROM public.profiles WHERE role = 'founder')::int AS founders_count,
        (SELECT count(*) FROM public.profiles WHERE role = 'creator')::int AS creators_count,
        (SELECT count(*) FROM public.profiles WHERE onboarding_completed = false)::int AS incomplete_users,
        (SELECT count(*) FROM public.profiles WHERE created_at >= now() - interval '24 hours')::int AS new_users_24h,
        (SELECT count(*) FROM public.profiles WHERE created_at >= now() - interval '7 days')::int AS new_users_7d,
        (SELECT count(distinct uid) FROM (
          SELECT user_id AS uid FROM public.user_devices WHERE last_seen_at >= now() - interval '24 hours'
          UNION ALL
          SELECT author_id AS uid FROM public.posts WHERE created_at >= now() - interval '24 hours' AND author_id IS NOT NULL
          UNION ALL
          SELECT sender_id AS uid FROM public.direct_messages WHERE created_at >= now() - interval '24 hours'
          UNION ALL
          SELECT user_id AS uid FROM public.audio_room_participants WHERE joined_at >= now() - interval '24 hours'
          UNION ALL
          SELECT caller_id AS uid FROM public.call_sessions WHERE created_at >= now() - interval '24 hours'
        ) active_u)::int AS dau_24h,
        (SELECT count(*) FROM public.user_sessions WHERE revoked = false AND expires_at > now())::int AS active_sessions_count,
        (SELECT count(*) FROM public.user_devices WHERE revoked_at IS NULL)::int AS registered_devices,
        (SELECT count(*) FROM public.push_subscriptions)::int AS push_subscriptions_count,

        (SELECT count(*) FROM public.posts WHERE coalesce(is_deleted, false) = false)::int AS total_posts,
        (SELECT count(*) FROM public.posts WHERE coalesce(is_deleted, false) = false AND created_at >= now() - interval '24 hours')::int AS posts_24h,
        (SELECT count(*) FROM public.post_comments)::int AS total_comments,
        (SELECT count(*) FROM public.post_likes)::int AS total_post_likes,

        (SELECT count(*) FROM public.overs)::int AS total_overs,
        (SELECT count(*) FROM public.overs WHERE created_at >= now() - interval '24 hours')::int AS overs_24h,
        (SELECT count(*) FROM public.over_likes)::int AS total_over_likes,
        (SELECT count(*) FROM public.over_comments)::int AS total_over_comments,

        (SELECT count(*) FROM public.follows)::int AS total_follows,
        (SELECT count(*) FROM public.notifications)::int AS total_notifications,
        (SELECT count(*) FROM public.notifications WHERE is_read = false)::int AS unread_notifications,

        (SELECT count(*) FROM public.direct_messages)::int AS total_dms,
        (SELECT count(*) FROM public.direct_messages WHERE created_at >= now() - interval '24 hours')::int AS dms_24h,
        (SELECT count(*) FROM public.message_receipts WHERE status = 'read' OR read_at IS NOT NULL)::int AS dms_read,
        (SELECT count(*) FROM public.message_receipts WHERE status IN ('delivered', 'read') OR delivered_at IS NOT NULL)::int AS dms_delivered,

        (SELECT count(*) FROM public.audio_rooms WHERE status = 'live')::int AS live_rooms_count,
        (SELECT count(*) FROM public.audio_rooms)::int AS total_rooms,
        (SELECT count(*) FROM public.audio_rooms WHERE created_at >= now() - interval '24 hours')::int AS rooms_24h,
        (SELECT count(*) FROM public.audio_room_participants WHERE is_connected = true)::int AS connected_room_users_now,
        (SELECT count(*) FROM public.audio_room_participants)::int AS total_room_joins,
        (SELECT count(*) FROM public.audio_room_speaker_requests WHERE status = 'pending' AND expires_at > now())::int AS pending_speaker_requests,

        (SELECT count(*) FROM public.call_sessions WHERE state IN ('INITIATED', 'RINGING', 'ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING'))::int AS active_calls_now,
        (SELECT count(*) FROM public.call_sessions)::int AS total_call_sessions,
        (SELECT count(*) FROM public.call_sessions WHERE created_at >= now() - interval '24 hours')::int AS calls_24h,
        (SELECT count(*) FROM public.call_sessions WHERE connected_at IS NOT NULL)::int AS connected_calls_count,
        (SELECT count(*) FROM public.call_sessions WHERE state = 'MISSED')::int AS missed_calls_count,
        (SELECT count(*) FROM public.call_sessions WHERE state = 'DECLINED')::int AS declined_calls_count,
        (SELECT coalesce(round(avg(extract(epoch from (coalesce(ended_at, now()) - connected_at)))), 0)::int
         FROM public.call_sessions WHERE connected_at IS NOT NULL) AS avg_call_duration_sec,
        (SELECT coalesce(round(sum(extract(epoch from (coalesce(ended_at, now()) - connected_at))) / 60.0), 0)::int
         FROM public.call_sessions WHERE connected_at IS NOT NULL) AS total_call_minutes,

        (SELECT count(*) FROM public.brand_deals)::int AS total_deals,
        (SELECT count(*) FROM public.brand_deals WHERE is_active = true)::int AS active_deals,
        (SELECT count(*) FROM public.brand_deal_applications)::int AS total_deal_applications,
        (SELECT count(*) FROM public.brand_deal_applications WHERE status = 'pending')::int AS pending_deal_applications,

        (SELECT count(*) FROM public.user_feedback)::int AS total_feedback,
        (SELECT coalesce(round(avg(rating)::numeric, 2), 0)::float8 FROM public.user_feedback WHERE rating IS NOT NULL) AS avg_feedback_rating,
        (SELECT count(*) FROM public.event_outbox WHERE status = 'pending')::int AS outbox_pending,
        (SELECT count(*) FROM public.event_outbox WHERE status = 'failed')::int AS outbox_failed
    `),

    pgPool.query(`
      WITH days AS (
        SELECT generate_series(
          date_trunc('day', now() AT TIME ZONE 'UTC') - interval '13 days',
          date_trunc('day', now() AT TIME ZONE 'UTC'),
          interval '1 day'
        )::date AS day
      )
      SELECT
        to_char(d.day, 'YYYY-MM-DD') AS day,
        to_char(d.day, 'Mon DD') AS label,
        coalesce((SELECT count(*) FROM public.profiles p WHERE (p.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS users,
        coalesce((SELECT count(*) FROM public.posts po WHERE coalesce(po.is_deleted, false) = false AND (po.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS posts,
        coalesce((SELECT count(*) FROM public.overs ov WHERE (ov.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS overs,
        coalesce((SELECT count(*) FROM public.direct_messages dm WHERE (dm.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS messages,
        coalesce((SELECT count(*) FROM public.audio_rooms r WHERE (r.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS rooms,
        coalesce((SELECT count(*) FROM public.call_sessions cs WHERE (cs.created_at AT TIME ZONE 'UTC')::date = d.day), 0)::int AS calls
      FROM days d
      ORDER BY d.day ASC
    `),

    pgPool.query(`
      SELECT coalesce(nullif(lower(trim(role)), ''), 'incomplete') AS name, count(*)::int AS value
      FROM public.profiles
      GROUP BY 1
      ORDER BY value DESC
    `),

    pgPool.query(`
      SELECT
        coalesce(nullif(lower(trim(platform)), ''), 'unknown') AS platform,
        coalesce(nullif(trim(app_version), ''), 'web') AS app_version,
        count(*)::int AS devices
      FROM public.user_devices
      WHERE revoked_at IS NULL
      GROUP BY 1, 2
      ORDER BY devices DESC
      LIMIT 12
    `),

    pgPool.query(`
      SELECT state AS name, count(*)::int AS value
      FROM public.call_sessions
      GROUP BY state
      ORDER BY value DESC
    `),

    pgPool.query(`
      SELECT coalesce(nullif(trim(sector), ''), 'Unspecified') AS name, count(*)::int AS value
      FROM public.profiles
      WHERE role = 'founder'
      GROUP BY 1
      ORDER BY value DESC
      LIMIT 8
    `),

    pgPool.query(
      `
      SELECT
        p.id,
        p.full_name,
        p.username,
        p.role,
        p.phone,
        p.company_name,
        p.sector,
        p.instagram_handle,
        p.onboarding_completed,
        p.created_at,
        coalesce(p.diamonds, 5000)::int AS diamonds,
        coalesce(p.profile_level, 1)::int AS profile_level,
        coalesce(p.gifting_xp, 0)::bigint AS gifting_xp,
        (p.avatar_url IS NOT NULL AND length(p.avatar_url) > 0) AS has_avatar,
        coalesce((SELECT count(*) FROM public.follows f WHERE f.following_id = p.id), 0)::int AS followers_count,
        coalesce((SELECT count(*) FROM public.follows f WHERE f.follower_id = p.id), 0)::int AS following_count,
        coalesce((SELECT count(*) FROM public.posts po WHERE po.author_id = p.id AND coalesce(po.is_deleted, false) = false), 0)::int AS posts_count,
        coalesce((SELECT count(*) FROM public.overs ov WHERE ov.author_id = p.id), 0)::int AS overs_count,
        dev.platform AS latest_platform,
        dev.app_version AS latest_app_version,
        dev.last_seen_at AS last_seen_at,
        dev.notifications_enabled AS push_enabled
      FROM public.profiles p
      LEFT JOIN LATERAL (
        SELECT platform, app_version, last_seen_at, notifications_enabled
        FROM public.user_devices ud
        WHERE ud.user_id = p.id AND ud.revoked_at IS NULL
        ORDER BY ud.last_seen_at DESC NULLS LAST, ud.created_at DESC
        LIMIT 1
      ) dev ON true
      WHERE (
        $1 = ''
        OR coalesce(p.full_name, '') ILIKE $2
        OR coalesce(p.username, '') ILIKE $2
        OR coalesce(p.phone, '') ILIKE $2
        OR coalesce(p.company_name, '') ILIKE $2
        OR coalesce(p.sector, '') ILIKE $2
      )
      AND (
        $3 = 'all'
        OR ($3 = 'founder' AND p.role = 'founder')
        OR ($3 = 'creator' AND p.role = 'creator')
        OR ($3 = 'incomplete' AND coalesce(p.onboarding_completed, false) = false)
      )
      ORDER BY p.created_at DESC
      LIMIT 150
      `,
      [q, qPattern, cleanRole]
    ),

    pgPool.query(
      `
      SELECT
        r.id,
        r.room_code,
        r.name,
        r.visibility,
        r.status,
        r.host_id,
        h.username AS host_username,
        h.full_name AS host_name,
        r.created_at,
        r.ended_at,
        coalesce((SELECT count(*) FROM public.audio_room_participants arp WHERE arp.room_id = r.id AND arp.is_connected = true), 0)::int AS connected_count,
        coalesce((SELECT count(*) FROM public.audio_room_participants arp WHERE arp.room_id = r.id AND arp.is_connected = true AND arp.role IN ('host', 'admin', 'speaker')), 0)::int AS speakers_count,
        coalesce((SELECT count(*) FROM public.audio_room_participants arp WHERE arp.room_id = r.id), 0)::int AS total_joined
      FROM public.audio_rooms r
      LEFT JOIN public.profiles h ON h.id = r.host_id
      WHERE (
        $1 = ''
        OR coalesce(r.name, '') ILIKE $2
        OR coalesce(r.room_code::text, '') ILIKE $2
        OR coalesce(h.username, '') ILIKE $2
      )
      ORDER BY CASE WHEN r.status = 'live' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT 60
      `,
      [q, qPattern]
    ),

    pgPool.query(`
      SELECT
        cs.id,
        cs.state,
        cs.origin_type,
        cs.end_reason,
        cs.created_at,
        cs.connected_at,
        cs.ended_at,
        CASE
          WHEN cs.connected_at IS NOT NULL THEN greatest(0, round(extract(epoch from (coalesce(cs.ended_at, now()) - cs.connected_at))))::int
          ELSE 0
        END AS duration_seconds,
        c.username AS caller_username,
        c.full_name AS caller_name,
        r.username AS receiver_username,
        r.full_name AS receiver_name
      FROM public.call_sessions cs
      LEFT JOIN public.profiles c ON c.id = cs.caller_id
      LEFT JOIN public.profiles r ON r.id = cs.receiver_id
      ORDER BY cs.created_at DESC
      LIMIT 40
    `),

    pgPool.query(`
      SELECT
        p.id,
        p.author_id,
        coalesce(pr.username, p.author_username) AS author_username,
        coalesce(pr.full_name, p.author_name) AS author_name,
        p.headline,
        p.category,
        coalesce(p.likes_count, 0)::int AS likes_count,
        coalesce((SELECT count(*) FROM public.post_comments pc WHERE pc.post_id = p.id), 0)::int AS comments_count,
        (p.image_url IS NOT NULL AND length(p.image_url) > 0) AS has_image,
        p.created_at
      FROM public.posts p
      LEFT JOIN public.profiles pr ON pr.id = p.author_id
      WHERE coalesce(p.is_deleted, false) = false
      ORDER BY p.created_at DESC
      LIMIT 40
    `),

    pgPool.query(`
      SELECT
        o.id,
        o.author_id,
        coalesce(pr.username, o.author_username) AS author_username,
        coalesce(pr.full_name, o.author_name) AS author_name,
        o.caption,
        o.tag,
        o.media_type,
        CASE
          WHEN o.media_url LIKE 'http%' OR o.media_url LIKE '/%' THEN o.media_url
          ELSE ''
        END AS media_url,
        coalesce(o.duration_seconds, 0)::float8 AS duration_seconds,
        coalesce(o.likes_count, 0)::int AS likes_count,
        coalesce(o.comments_count, 0)::int AS comments_count,
        o.created_at
      FROM public.overs o
      LEFT JOIN public.profiles pr ON pr.id = o.author_id
      ORDER BY o.created_at DESC
      LIMIT 40
    `),

    pgPool.query(`
      SELECT
        d.id,
        d.brand_name,
        d.category,
        d.payment_amount,
        d.headline,
        d.is_active,
        d.created_at,
        coalesce((SELECT count(*) FROM public.brand_deal_applications a WHERE a.deal_id = d.id), 0)::int AS applications_count
      FROM public.brand_deals d
      ORDER BY d.is_active DESC, d.created_at DESC
      LIMIT 40
    `),

    pgPool.query(`
      SELECT
        a.id,
        a.deal_id,
        a.status,
        a.payment_amount,
        a.created_at,
        d.brand_name,
        d.headline,
        p.username AS applicant_username,
        p.full_name AS applicant_name
      FROM public.brand_deal_applications a
      LEFT JOIN public.brand_deals d ON d.id = a.deal_id
      LEFT JOIN public.profiles p ON p.id = a.profile_id
      ORDER BY a.created_at DESC
      LIMIT 30
    `),

    pgPool.query(`
      SELECT
        f.id,
        f.kind,
        f.rating,
        f.message,
        f.created_at,
        p.username,
        p.full_name
      FROM public.user_feedback f
      LEFT JOIN public.profiles p ON p.id = f.profile_id
      ORDER BY f.created_at DESC
      LIMIT 30
    `),

    pgPool.query(`
      SELECT
        current_setting('server_version') AS pg_version,
        pg_database_size(current_database())::bigint AS db_size_bytes,
        pg_size_pretty(pg_database_size(current_database())) AS db_size_pretty,
        (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())::int AS active_connections
    `),

    pgPool.query(`
      SELECT
        coalesce((SELECT sum(diamonds_spent) FROM public.diamond_gift_events), 0)::bigint AS gifts_burned_diamonds,
        coalesce((SELECT sum(diamonds_spent) FROM public.diamond_gift_events WHERE created_at >= now() - interval '24 hours'), 0)::bigint AS gifts_burned_24h,
        coalesce((SELECT count(*) FROM public.diamond_gift_events), 0)::int AS total_gift_events,
        coalesce((SELECT sum(price_diamonds) FROM public.user_avatar_frames), 0)::bigint AS frames_burned_diamonds,
        coalesce((SELECT sum(price_diamonds) FROM public.user_avatar_frames WHERE purchased_at >= now() - interval '24 hours'), 0)::bigint AS frames_burned_24h,
        coalesce((SELECT count(*) FROM public.user_avatar_frames), 0)::int AS total_frames_sold,
        coalesce((SELECT sum(diamonds) FROM public.profiles), 0)::bigint AS circulating_diamonds,
        coalesce((SELECT sum(gifting_xp) FROM public.profiles), 0)::bigint AS total_gifting_xp,
        coalesce((SELECT sum(diamonds_amount) FROM public.diamond_topup_orders WHERE status = 'paid'), 0)::bigint AS purchased_diamonds,
        coalesce((SELECT sum(amount_paise) FROM public.diamond_topup_orders WHERE status = 'paid'), 0)::bigint AS topup_revenue_paise,
        coalesce((SELECT sum(diamonds_awarded) FROM public.daily_diamond_claims), 0)::bigint AS daily_claimed_diamonds
    `).catch(() => ({ rows: [{}] })),

    pgPool.query(`
      SELECT
        e.id,
        e.room_id,
        r.name AS room_name,
        e.sender_id,
        s.username AS sender_username,
        s.full_name AS sender_name,
        (s.avatar_url IS NOT NULL AND length(s.avatar_url) > 0) AS sender_has_avatar,
        e.recipient_id,
        rc.username AS recipient_username,
        rc.full_name AS recipient_name,
        e.sticker_id,
        coalesce(gc.label, e.sticker_id) AS gift_label,
        gc.image_url AS gift_image_url,
        coalesce(gc.is_big_gift, false) AS is_big_gift,
        coalesce(gc.pack, '') AS gift_pack,
        e.diamonds_spent,
        e.created_at
      FROM public.diamond_gift_events e
      LEFT JOIN public.profiles s ON s.id = e.sender_id
      LEFT JOIN public.profiles rc ON rc.id = e.recipient_id
      LEFT JOIN public.audio_rooms r ON r.id = e.room_id
      LEFT JOIN public.room_gift_catalog gc ON gc.id = e.sticker_id
      ORDER BY e.created_at DESC
      LIMIT 80
    `).catch(() => ({ rows: [] })),

    pgPool.query(`
      SELECT
        id,
        username,
        full_name,
        coalesce(gift_diamonds_sent, 0)::bigint AS gift_diamonds_sent,
        coalesce(gift_diamonds_received, 0)::bigint AS gift_diamonds_received,
        coalesce(gifting_xp, 0)::bigint AS gifting_xp,
        coalesce(profile_level, 1)::int AS profile_level,
        coalesce(diamonds, 0)::bigint AS diamonds
      FROM public.profiles
      WHERE coalesce(gift_diamonds_sent, 0) > 0
      ORDER BY gift_diamonds_sent DESC
      LIMIT 10
    `).catch(() => ({ rows: [] })),

    pgPool.query(`
      SELECT
        id,
        username,
        full_name,
        coalesce(gift_diamonds_sent, 0)::bigint AS gift_diamonds_sent,
        coalesce(gift_diamonds_received, 0)::bigint AS gift_diamonds_received,
        coalesce(gifting_xp, 0)::bigint AS gifting_xp,
        coalesce(profile_level, 1)::int AS profile_level,
        coalesce(diamonds, 0)::bigint AS diamonds
      FROM public.profiles
      WHERE coalesce(gift_diamonds_received, 0) > 0
      ORDER BY gift_diamonds_received DESC
      LIMIT 10
    `).catch(() => ({ rows: [] })),

    pgPool.query(`SELECT * FROM public.room_gift_catalog ORDER BY sort_order ASC, id ASC`).catch(() => ({ rows: [] })),
    pgPool.query(`SELECT * FROM public.avatar_frame_catalog ORDER BY sort_order ASC, id ASC`).catch(() => ({ rows: [] })),
    pgPool.query(`SELECT * FROM public.diamond_topup_pack_catalog ORDER BY sort_order ASC, id ASC`).catch(() => ({ rows: [] })),
    pgPool.query(`
      SELECT
        (SELECT count(*) FROM public.referrals)::int AS total_invites,
        (SELECT coalesce(sum(reward_diamonds), 0) FROM public.referrals)::bigint AS total_reward_diamonds,
        (SELECT count(*) FROM public.referral_clicks)::int AS total_clicks,
        (SELECT count(*) FROM public.referrals WHERE attribution_source = 'deferred_apk')::int AS deferred_apk_invites
    `).catch(() => ({ rows: [{}] })),
    pgPool.query(`
      SELECT
        r.id,
        r.invite_code,
        r.attribution_source,
        r.invite_number,
        r.reward_diamonds,
        r.created_at,
        ref_p.id AS referrer_id,
        ref_p.username AS referrer_username,
        ref_p.full_name AS referrer_full_name,
        new_p.id AS referred_id,
        new_p.username AS referred_username,
        new_p.full_name AS referred_full_name
      FROM public.referrals r
      JOIN public.profiles ref_p ON ref_p.id = r.referrer_id
      JOIN public.profiles new_p ON new_p.id = r.referred_user_id
      ORDER BY r.created_at DESC
      LIMIT 150
    `).catch(() => ({ rows: [] })),
    pgPool.query(`
      SELECT
        p.id,
        p.username,
        p.full_name,
        p.invite_code,
        count(*)::int AS invites_count,
        coalesce(sum(r.reward_diamonds), 0)::bigint AS diamonds_earned
      FROM public.referrals r
      JOIN public.profiles p ON p.id = r.referrer_id
      GROUP BY p.id, p.username, p.full_name, p.invite_code
      ORDER BY invites_count DESC, diamonds_earned DESC
      LIMIT 20
    `).catch(() => ({ rows: [] })),
  ]);

  const eco = ecoSummaryRes.rows[0] || {};
  const giftsBurnedDiamonds = num(eco.gifts_burned_diamonds);
  const framesBurnedDiamonds = num(eco.frames_burned_diamonds);
  const totalBurnedDiamonds = giftsBurnedDiamonds + framesBurnedDiamonds;
  const burned24hDiamonds = num(eco.gifts_burned_24h) + num(eco.frames_burned_24h);

  const s = summaryRes.rows[0] || {};
  const db = dbMetaRes.rows[0] || {};
  const totalDms = num(s.total_dms);
  const dmsRead = num(s.dms_read);

  let redisKeyCount = null;
  if (redis) {
    try {
      if (typeof redis.dbsize === 'function') {
        redisKeyCount = await redis.dbsize();
      }
    } catch {
      redisKeyCount = null;
    }
  }

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    locked: false,
    overview: {
      totalUsers: num(s.total_users),
      onboardedUsers: num(s.onboarded_users),
      foundersCount: num(s.founders_count),
      creatorsCount: num(s.creators_count),
      incompleteUsers: num(s.incomplete_users),
      newUsers24h: num(s.new_users_24h),
      newUsers7d: num(s.new_users_7d),
      dau24h: num(s.dau_24h),
      activeSessionsCount: num(s.active_sessions_count),
      registeredDevices: num(s.registered_devices),
      pushSubscriptionsCount: num(s.push_subscriptions_count),

      totalPosts: num(s.total_posts),
      posts24h: num(s.posts_24h),
      totalComments: num(s.total_comments),
      totalPostLikes: num(s.total_post_likes),

      totalOvers: num(s.total_overs),
      overs24h: num(s.overs_24h),
      totalOverLikes: num(s.total_over_likes),
      totalOverComments: num(s.total_over_comments),

      totalFollows: num(s.total_follows),
      totalNotifications: num(s.total_notifications),
      unreadNotifications: num(s.unread_notifications),

      totalDms,
      dms24h: num(s.dms_24h),
      dmsRead,
      dmsDelivered: num(s.dms_delivered),
      dmReadRatePct: totalDms > 0 ? Math.min(100, Math.round((dmsRead / totalDms) * 1000) / 10) : 0,

      liveRoomsCount: num(s.live_rooms_count),
      totalRooms: num(s.total_rooms),
      rooms24h: num(s.rooms_24h),
      connectedRoomUsersNow: num(s.connected_room_users_now),
      totalRoomJoins: num(s.total_room_joins),
      pendingSpeakerRequests: num(s.pending_speaker_requests),

      activeCallsNow: num(s.active_calls_now),
      totalCallSessions: num(s.total_call_sessions),
      calls24h: num(s.calls_24h),
      connectedCallsCount: num(s.connected_calls_count),
      missedCallsCount: num(s.missed_calls_count),
      declinedCallsCount: num(s.declined_calls_count),
      avgCallDurationSec: num(s.avg_call_duration_sec),
      totalCallMinutes: num(s.total_call_minutes),

      totalDeals: num(s.total_deals),
      activeDeals: num(s.active_deals),
      totalDealApplications: num(s.total_deal_applications),
      pendingDealApplications: num(s.pending_deal_applications),

      totalFeedback: num(s.total_feedback),
      avgFeedbackRating: num(s.avg_feedback_rating),
      outboxPending: num(s.outbox_pending),
      outboxFailed: num(s.outbox_failed),
    },
    timeseries14d: seriesRes.rows,
    breakdowns: {
      roles: rolesRes.rows,
      platforms: platformsRes.rows,
      callOutcomes: callStatesRes.rows,
      topSectors: sectorsRes.rows,
    },
    users: usersRes.rows.map((u) => ({
      ...u,
      avatar_url: u.has_avatar ? `/api/avatar?id=${u.id}&kind=avatar` : '',
    })),
    rooms: roomsRes.rows,
    calls: callsRes.rows,
    posts: postsRes.rows,
    overs: oversRes.rows,
    deals: dealsRes.rows,
    dealApplications: appsRes.rows,
    feedback: feedbackRes.rows,
    economySummary: {
      totalBurnedDiamonds,
      giftsBurnedDiamonds,
      framesBurnedDiamonds,
      burned24hDiamonds,
      totalGiftEvents: num(eco.total_gift_events),
      totalFramesSold: num(eco.total_frames_sold),
      circulatingDiamonds: num(eco.circulating_diamonds),
      totalGiftingXp: num(eco.total_gifting_xp),
      purchasedDiamonds: num(eco.purchased_diamonds),
      topupRevenuePaise: num(eco.topup_revenue_paise),
      dailyClaimedDiamonds: num(eco.daily_claimed_diamonds),
    },
    giftEvents: giftEventsRes.rows.map((ev) => ({
      ...ev,
      sender_avatar_url: ev.sender_has_avatar ? `/api/avatar?id=${ev.sender_id}&kind=avatar` : '',
    })),
    topGifters: topGiftersRes.rows,
    topReceivers: topReceiversRes.rows,
    catalog: {
      gifts: giftCatalogRes.rows,
      frames: frameCatalogRes.rows,
      topupPacks: packCatalogRes.rows,
    },
    referralsSummary: {
      totalInvites: num(referralSummaryRes?.rows?.[0]?.total_invites),
      totalRewardDiamonds: num(referralSummaryRes?.rows?.[0]?.total_reward_diamonds),
      totalClicks: num(referralSummaryRes?.rows?.[0]?.total_clicks),
      deferredApkInvites: num(referralSummaryRes?.rows?.[0]?.deferred_apk_invites),
    },
    referrals: referralsListRes?.rows || [],
    topReferrers: topReferrersRes?.rows || [],
    infra: {
      postgresVersion: db.pg_version || '',
      dbSizeBytes: num(db.db_size_bytes),
      dbSizePretty: db.db_size_pretty || '',
      dbConnections: num(db.active_connections),
      redisConnected: Boolean(redis),
      redisKeys: redisKeyCount,
      r2Configured: Boolean(process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY),
      r2Bucket: process.env.R2_BUCKET || 'overs',
      r2PublicUrl: process.env.R2_PUBLIC_URL || '',
      ...runtime,
    },
  };
}

export async function executeAdminAction({
  pgPool,
  signaling = null,
  body = {},
} = {}) {
  if (!pgPool) {
    throw new Error('DB_UNAVAILABLE');
  }
  const action = String(body?.action || '').trim();

  if (action === 'end_room') {
    const roomId = String(body?.roomId || '').trim();
    if (!UUID_RE.test(roomId)) {
      throw new Error('INVALID_ROOM_ID');
    }
    const permCheck = await pgPool.query(
      `SELECT coalesce(is_permanent, false) AS is_permanent FROM public.audio_rooms WHERE id = $1 LIMIT 1`,
      [roomId]
    );
    if (permCheck.rows[0]?.is_permanent) {
      throw new Error('PERMANENT_ROOM_CANNOT_END');
    }
    await pgPool.query(
      `UPDATE public.audio_rooms SET status = 'ended', ended_at = coalesce(ended_at, now()) WHERE id = $1 AND coalesce(is_permanent, false) = false`,
      [roomId]
    );
    await pgPool.query(
      `UPDATE public.audio_room_participants
       SET is_connected = false, is_muted = true, is_speaking = false, left_at = coalesce(left_at, now())
       WHERE room_id = $1 AND is_connected = true`,
      [roomId]
    );
    await pgPool.query(
      `UPDATE public.audio_room_join_requests SET status = 'cancelled', resolved_at = coalesce(resolved_at, now()) WHERE room_id = $1 AND status = 'pending'`,
      [roomId]
    );
    await pgPool.query(
      `UPDATE public.audio_room_speaker_requests SET status = 'cancelled', resolved_at = coalesce(resolved_at, now()) WHERE room_id = $1 AND status = 'pending'`,
      [roomId]
    );
    await redisDeleteKeys('handover:rooms:public:v1');
    signaling?.publishEvent?.(`audio_room:${roomId}`, 'room_sync', {
      type: 'room_ended',
      roomId,
    });
    signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
      type: 'room_ended',
      roomId,
    });
    return { ok: true, action, roomId };
  }

  if (action === 'end_all_live_rooms') {
    const { rows } = await pgPool.query(
      `UPDATE public.audio_rooms
       SET status = 'ended', ended_at = coalesce(ended_at, now())
       WHERE status = 'live'
       RETURNING id`
    );
    await pgPool.query(
      `UPDATE public.audio_room_participants
       SET is_connected = false, is_muted = true, is_speaking = false, left_at = coalesce(left_at, now())
       WHERE is_connected = true`
    );
    await pgPool.query(
      `UPDATE public.audio_room_join_requests SET status = 'cancelled', resolved_at = coalesce(resolved_at, now()) WHERE status = 'pending'`
    );
    await pgPool.query(
      `UPDATE public.audio_room_speaker_requests SET status = 'cancelled', resolved_at = coalesce(resolved_at, now()) WHERE status = 'pending'`
    );
    await redisDeleteKeys('handover:rooms:public:v1');
    for (const row of rows) {
      signaling?.publishEvent?.(`audio_room:${row.id}`, 'room_sync', {
        type: 'room_ended',
        roomId: row.id,
      });
    }
    signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', { type: 'room_ended' });
    return { ok: true, action, endedCount: rows.length };
  }

  if (action === 'soft_delete_post') {
    const postId = String(body?.postId || '').trim();
    if (!UUID_RE.test(postId)) {
      throw new Error('INVALID_POST_ID');
    }
    await pgPool.query(`UPDATE public.posts SET is_deleted = true WHERE id = $1`, [postId]);
    await redisDeleteKeys('handover:feed:posts:v2', 'handover:feed:posts:v1');
    return { ok: true, action, postId };
  }

  if (action === 'flush_redis_cache') {
    const deleted = await redisDeleteKeys(
      'handover:feed:posts:v2',
      'handover:feed:posts:v1',
      'handover:overs:feed:v1',
      'handover:overs:feed:v1:15',
      'handover:overs:feed:v1:20',
      'handover:deals:active:v1',
      'handover:founders:directory:v2',
      'handover:founders:directory:v1',
      'handover:creators:directory:v1',
      'handover:rooms:public:v1'
    );
    return { ok: true, action, deleted };
  }

  if (action === 'grant_diamonds') {
    const userId = String(body?.userId || '').trim();
    if (!UUID_RE.test(userId)) {
      throw new Error('INVALID_USER_ID');
    }
    const amount = Math.floor(Number(body?.amount) || 0);
    if (!Number.isFinite(amount) || amount < 1 || amount > 10000000) {
      throw new Error('INVALID_DIAMOND_AMOUNT');
    }

    const client = await pgPool.connect();
    let updated = null;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('handover.trusted_rpc', '1', true)`);
      const { rows } = await client.query(
        `UPDATE public.profiles
         SET diamonds = coalesce(diamonds, 0) + $2
         WHERE id = $1
         RETURNING id, username, full_name, diamonds`,
        [userId, amount]
      );
      updated = rows[0] || null;
      if (!updated) {
        await client.query('ROLLBACK');
        throw new Error('USER_NOT_FOUND');
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }

    const cleanUsername = String(updated.username || '').trim().toLowerCase();
    const keysToDelete = [
      `handover:profile:overview:v4:${userId}`,
      `handover:profile:overview:v3:${userId}`,
      ...(cleanUsername
        ? [
            `handover:profile:overview:v4:${cleanUsername}`,
            `handover:profile:overview:v3:${cleanUsername}`,
            `handover:profile:public:v3:${cleanUsername}`,
            `handover:profile:public:v2:${cleanUsername}`,
          ]
        : []),
    ];
    await redisDeleteKeys(...keysToDelete);

    const dmBody = `💎 Handover X Rewards: You received +${amount.toLocaleString('en-US')} Diamonds from Handover Admin! Enjoy gifting & unlocking frames.`;
    try {
      const dmRes = await pgPool.query(
        'select public.send_reward_assistant_dm($1::uuid, $2::text) as res',
        [userId, dmBody]
      );
      const savedDm = dmRes.rows?.[0]?.res?.message;
      if (savedDm) {
        signaling?.publishEvent?.(`dm:${userId}`, 'new_dm', {
          id: savedDm.id,
          senderId: savedDm.senderId,
          recipientId: userId,
          body: savedDm.body,
          createdAt: savedDm.createdAt,
        });
      }
    } catch {
      // Non-fatal
    }

    const nextDiamonds = Number(updated.diamonds) || 0;
    signaling?.publishEvent?.(`notif:${userId}`, 'new_notification', {
      type: 'diamond_topup',
      userId,
      diamonds: nextDiamonds,
      added: amount,
      actorName: 'Handover Admin',
      ts: Date.now(),
    });

    return {
      ok: true,
      action,
      userId,
      username: updated.username || '',
      fullName: updated.full_name || '',
      diamonds: nextDiamonds,
      added: amount,
    };
  }

  if (action === 'set_vip_level') {
    const userId = String(body?.userId || '').trim();
    if (!UUID_RE.test(userId)) {
      throw new Error('INVALID_USER_ID');
    }
    const vipLevel = Math.floor(Number(body?.vipLevel) || 0);
    if (!Number.isFinite(vipLevel) || vipLevel < 1 || vipLevel > 12) {
      throw new Error('INVALID_VIP_LEVEL');
    }

    const VIP_MIN_XP = {
      1: 0,
      2: 250000,
      3: 750000,
      4: 1750000,
      5: 3500000,
      6: 6000000,
      7: 10000000,
      8: 17500000,
      9: 30000000,
      10: 50000000,
      11: 80000000,
      12: 120000000,
    };
    const nextMinXp = VIP_MIN_XP[vipLevel] ?? 0;

    const client = await pgPool.connect();
    let updated = null;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('handover.trusted_rpc', '1', true)`);
      const { rows } = await client.query(
        `UPDATE public.profiles
         SET profile_level = $2,
             gifting_xp = $3
         WHERE id = $1
         RETURNING id, username, full_name, profile_level, gifting_xp`,
        [userId, vipLevel, nextMinXp]
      );
      updated = rows[0] || null;
      if (!updated) {
        await client.query('ROLLBACK');
        throw new Error('USER_NOT_FOUND');
      }
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }

    const cleanUsername = String(updated.username || '').trim().toLowerCase();
    const keysToDelete = [
      `handover:profile:overview:v4:${userId}`,
      `handover:profile:overview:v3:${userId}`,
      ...(cleanUsername
        ? [
            `handover:profile:overview:v4:${cleanUsername}`,
            `handover:profile:overview:v3:${cleanUsername}`,
            `handover:profile:public:v3:${cleanUsername}`,
            `handover:profile:public:v2:${cleanUsername}`,
          ]
        : []),
    ];
    await redisDeleteKeys(...keysToDelete);

    if (vipLevel > 1) {
      const dmBody = `👑 Handover X Rewards: You have been upgraded to VIP ${vipLevel} by Handover Admin! Check your profile to see your new VIP ${vipLevel} crest & video.`;
      try {
        const dmRes = await pgPool.query(
          'select public.send_reward_assistant_dm($1::uuid, $2::text) as res',
          [userId, dmBody]
        );
        const savedDm = dmRes.rows?.[0]?.res?.message;
        if (savedDm) {
          signaling?.publishEvent?.(`dm:${userId}`, 'new_dm', {
            id: savedDm.id,
            senderId: savedDm.senderId,
            recipientId: userId,
            body: savedDm.body,
            createdAt: savedDm.createdAt,
          });
        }
      } catch {
        // Non-fatal
      }
    }

    signaling?.publishEvent?.(`notif:${userId}`, 'new_notification', {
      type: 'vip_level_updated',
      userId,
      vipLevel,
      giftingXp: nextMinXp,
      actorName: 'Handover Admin',
      ts: Date.now(),
    });

    return {
      ok: true,
      action,
      userId,
      username: updated.username || '',
      fullName: updated.full_name || '',
      profileLevel: Number(updated.profile_level) || vipLevel,
      giftingXp: Number(updated.gifting_xp) || nextMinXp,
    };
  }

  if (action === 'upsert_gift') {
    const rawId = String(body?.id || body?.label || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!rawId) {
      throw new Error('INVALID_GIFT_ID');
    }
    const label = String(body?.label || rawId).trim().slice(0, 48);
    const emoji = String(body?.emoji || '🎁').trim().slice(0, 8) || '🎁';
    const pack = String(body?.pack || 'romance').trim().toLowerCase() || 'romance';
    const cost = Math.max(1, Math.min(1000000, Math.floor(Number(body?.cost) || 100)));
    const isBigGift = body?.isBigGift !== undefined ? Boolean(body.isBigGift) : true;
    const tier = String(body?.tier || (isBigGift ? 'big-love' : 'standard')).trim();
    const glowColor = String(body?.glowColor || '#ff4d8d').trim();
    const glowSecondary = String(body?.glowSecondary || '#fde047').trim();
    const headline = String(body?.headline || `Sent ${label}!`).trim().slice(0, 96);
    const particleGlyphs = Array.isArray(body?.particleGlyphs)
      ? body.particleGlyphs.slice(0, 6)
      : [emoji, '✨', '💎'];
    const imageUrl = String(body?.imageUrl || '').trim();
    if (!imageUrl) {
      throw new Error('MISSING_GIFT_IMAGE_URL');
    }
    const isActive = body?.isActive !== undefined ? Boolean(body.isActive) : true;
    const sortOrder = Math.floor(Number(body?.sortOrder ?? 25));

    const { rows } = await pgPool.query(
      `INSERT INTO public.room_gift_catalog (
         id, label, emoji, pack, cost, tier, is_big_gift, glow_color, glow_secondary, headline, particle_glyphs, image_url, is_active, sort_order, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, now())
       ON CONFLICT (id) DO UPDATE SET
         label = EXCLUDED.label,
         emoji = EXCLUDED.emoji,
         pack = EXCLUDED.pack,
         cost = EXCLUDED.cost,
         tier = EXCLUDED.tier,
         is_big_gift = EXCLUDED.is_big_gift,
         glow_color = EXCLUDED.glow_color,
         glow_secondary = EXCLUDED.glow_secondary,
         headline = EXCLUDED.headline,
         particle_glyphs = EXCLUDED.particle_glyphs,
         image_url = EXCLUDED.image_url,
         is_active = EXCLUDED.is_active,
         sort_order = EXCLUDED.sort_order,
         updated_at = now()
       RETURNING *`,
      [
        rawId,
        label,
        emoji,
        pack,
        cost,
        tier,
        isBigGift,
        glowColor,
        glowSecondary,
        headline,
        JSON.stringify(particleGlyphs),
        imageUrl,
        isActive,
        sortOrder,
      ]
    );
    await redisDeleteKeys('handover:economy:catalog:v1');
    signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
      type: 'economy_catalog_updated',
      kind: 'gift',
      id: rawId,
      ts: Date.now(),
    });
    return { ok: true, action, gift: rows[0] };
  }

  if (action === 'update_frame') {
    const id = String(body?.id || '').trim().toLowerCase();
    if (!id) throw new Error('INVALID_FRAME_ID');
    const name = String(body?.name || '').trim().slice(0, 64);
    const tier = String(body?.tier || 'EPIC').trim().toUpperCase().slice(0, 24);
    const priceDiamonds = Math.max(1, Math.min(5000000, Math.floor(Number(body?.priceDiamonds) || 6000)));
    const tagline = String(body?.tagline || '').trim().slice(0, 140);
    const isActive = body?.isActive !== undefined ? Boolean(body.isActive) : true;

    const { rows } = await pgPool.query(
      `UPDATE public.avatar_frame_catalog
       SET name = coalesce(nullif($2, ''), name),
           tier = coalesce(nullif($3, ''), tier),
           price_diamonds = $4,
           tagline = coalesce(nullif($5, ''), tagline),
           is_active = $6,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, name, tier, priceDiamonds, tagline, isActive]
    );
    if (!rows[0]) throw new Error('FRAME_NOT_FOUND');
    await redisDeleteKeys('handover:economy:catalog:v1');
    signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
      type: 'economy_catalog_updated',
      kind: 'frame',
      id,
      ts: Date.now(),
    });
    return { ok: true, action, frame: rows[0] };
  }

  if (action === 'update_topup_pack') {
    const id = String(body?.id || '').trim().toLowerCase();
    if (!id) throw new Error('INVALID_PACK_ID');
    const title = String(body?.title || '').trim().slice(0, 64);
    const badge = String(body?.badge ?? '').trim().slice(0, 24);
    const diamonds = Math.max(1, Math.min(10000000, Math.floor(Number(body?.diamonds) || 500)));
    const amountPaise = Math.max(100, Math.min(100000000, Math.floor(Number(body?.amountPaise) || 4900)));
    const subtitle = String(body?.subtitle ?? '').trim().slice(0, 80);
    const isActive = body?.isActive !== undefined ? Boolean(body.isActive) : true;

    const { rows } = await pgPool.query(
      `UPDATE public.diamond_topup_pack_catalog
       SET title = coalesce(nullif($2, ''), title),
           badge = $3,
           diamonds = $4,
           base_diamonds = $4,
           bonus_diamonds = 0,
           amount_paise = $5,
           subtitle = $6,
           is_active = $7,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, title, badge, diamonds, amountPaise, subtitle, isActive]
    );
    if (!rows[0]) throw new Error('PACK_NOT_FOUND');
    await redisDeleteKeys('handover:economy:catalog:v1');
    signaling?.publishEvent?.('rooms_lobby', 'lobby_sync', {
      type: 'economy_catalog_updated',
      kind: 'topup_pack',
      id,
      ts: Date.now(),
    });
    return { ok: true, action, pack: rows[0] };
  }

  throw new Error('UNSUPPORTED_ADMIN_ACTION');
}
