import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import avatarJacob from '../assets/avatar-jacob.jpg';
import creation3 from '../assets/creation-3.jpg';
import creation5 from '../assets/creation-5.jpg';
import creation6 from '../assets/creation-6.jpg';
import feedWarmPost from '../assets/feed-warm-post.jpg';
import profileHero from '../assets/profile-hero.jpg';
import {
  fetchMyAvatarFrames,
  getCachedAvatarFrames,
} from '../services/profileService';
import {
  getCachedValue,
  isCacheFresh,
  setCachedValue,
} from '../services/clientCache';
import {
  fetchFeedEngagement,
  fetchFeedPosts,
  getCachedFeedPosts,
  getClientActorKey,
  togglePostLikeInDb,
} from '../services/feedService';
import { checkAndApplyAppUpdate } from '../utils/appUpdater';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import BottomNav from './BottomNav';
import { FramedCircleAvatar } from './AvatarFrameRing';
import VerifiedTickBadge from './VerifiedTickBadge';
import CommentsDrawer from './CommentsDrawer';
import SnowfallOverlay from './SnowfallOverlay';
import {
  BellIcon,
  ChevronDownIcon,
  CloseXIcon,
  CommentBubbleIcon,
  HeartIcon,
  SearchIcon,
} from './Icons';

const STORY_CAPSULES = [
  {
    id: 'squad-1',
    avatars: [profileHero, creation5],
    badge: 37,
  },
  {
    id: 'squad-2',
    avatars: [creation3, creation6],
    badge: 4,
  },
  {
    id: 'squad-3',
    avatars: [avatarJacob, feedWarmPost],
    badge: 86,
  },
];

const LEGACY_HARDCODED_POST_IDS = new Set([
  'pillow-fight',
  'skyline-sunset',
  'courtside-dusk',
]);

function getInitialDbPosts() {
  const cached = getCachedValue('home:merged_posts');
  if (Array.isArray(cached) && cached.length > 0) {
    return cached.filter((p) => p && !LEGACY_HARDCODED_POST_IDS.has(p.id));
  }
  const rawCached = getCachedFeedPosts();
  if (Array.isArray(rawCached) && rawCached.length > 0) {
    return rawCached.filter((p) => p && !LEGACY_HARDCODED_POST_IDS.has(p.id));
  }
  return [];
}

export default function HomeFeedScreen({
  currentUser,
  unreadNotifications,
  onOpenNotifications,
  onOpenSearch,
  onOpenFounders,
  onOpenCreators,
  onOpenCreatePost,
  onOpenCreateOver,
  onOpenCreateDeal,
  onOpenProfile,
  activeCommentsPostId,
  onOpenComments,
  onCloseComments,
  tabs,
  activeTab,
  onSelectTab,
}) {
  const feedScrollRef = useRef(null);
  const feedMenuRef = useRef(null);
  const pullStartYRef = useRef(null);
  const pullStartXRef = useRef(null);
  const pullTriggeredHapticRef = useRef(false);
  const swipeStartXRef = useRef(null);
  const swipeStartYRef = useRef(null);
  const swipeStartTimeRef = useRef(0);
  const swipeIgnoreRef = useRef(false);

  const [feedFilter, setFeedFilter] = useState('all');
  const [feedMode, setFeedMode] = useState('Feed');
  const [feedMenuOpen, setFeedMenuOpen] = useState(false);
  const [posts, setPosts] = useState(() => getInitialDbPosts());
  const [loadingFeed, setLoadingFeed] = useState(
    () => getInitialDbPosts().length === 0
  );
  const [postedNotice, setPostedNotice] = useState('');
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshDone, setRefreshDone] = useState(false);

  // Two-card chooser drawer opened from the top-left avatar badge
  const [createChooserOpen, setCreateChooserOpen] = useState(false);
  const [equippedFrameId, setEquippedFrameId] = useState(
    () => String(getCachedAvatarFrames()?.equipped_frame_id || '')
  );

  useEffect(() => {
    let active = true;
    fetchMyAvatarFrames().then((fs) => {
      if (active && fs && typeof fs.equipped_frame_id === 'string') {
        setEquippedFrameId(fs.equipped_frame_id);
      }
    });
    const onFramesUpdate = (e) => {
      if (e?.detail && typeof e.detail.equipped_frame_id === 'string') {
        setEquippedFrameId(e.detail.equipped_frame_id);
      }
    };
    window.addEventListener('handover-avatar-frames-updated', onFramesUpdate);
    return () => {
      active = false;
      window.removeEventListener('handover-avatar-frames-updated', onFramesUpdate);
    };
  }, [currentUser?.id]);

  const actorKey = useMemo(
    () => getClientActorKey(currentUser?.id),
    [currentUser?.id]
  );

  const loadFeedData = useCallback(async ({ force = false } = {}) => {
    const remotePosts = await fetchFeedPosts({ force });
    const remoteList = remotePosts || [];
    setLoadingFeed(false);

    // Paint fetched posts immediately without waiting on engagement counts
    if (remoteList.length > 0) {
      setPosts((prev) => {
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return remoteList.map((p) => {
          const old = prevById.get(p.id);
          return old
            ? {
                ...p,
                liked: old.liked,
                commentsCount: p.commentsCount || old.commentsCount || 0,
              }
            : p;
        });
      });
    }

    const allKeys = [...new Set(remoteList.map((p) => String(p.id)))];
    if (allKeys.length === 0) {
      setPosts([]);
      return;
    }

    fetchFeedEngagement({
      postKeys: allKeys,
      actorKey,
    }).then((engagement) => {
      setPosts((prev) => {
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return remoteList.map((rawPost) => {
          const old = prevById.get(rawPost.id);
          const post = old ? { ...rawPost, liked: old.liked } : rawPost;
          const key = String(post.id);
          const counterOverride = engagement.countersByPost?.[key];
          const dbCommentCount = engagement.commentCountsByPost?.[key];
          return {
            ...post,
            likesCount:
              counterOverride !== undefined ? counterOverride : post.likesCount,
            commentsCount:
              dbCommentCount !== undefined
                ? dbCommentCount
                : post.commentsCount || 0,
            liked: engagement.likedPostKeys?.has(key) || post.liked,
          };
        });
      });
    }).catch(() => {});
  }, [actorKey]);

  const feedCounts = useMemo(() => {
    let founders = 0;
    let creators = 0;
    let media = 0;
    for (const p of posts) {
      if (p.authorRole === 'founder') founders += 1;
      else creators += 1;
      if (p.image) media += 1;
    }
    return { all: posts.length, founders, creators, media };
  }, [posts]);

  const visiblePosts = useMemo(() => {
    if (feedFilter === 'founders') {
      return posts.filter((p) => p.authorRole === 'founder');
    }
    if (feedFilter === 'creators') {
      return posts.filter((p) => p.authorRole !== 'founder');
    }
    if (feedFilter === 'media') {
      return posts.filter((p) => Boolean(p.image));
    }
    return posts;
  }, [posts, feedFilter]);

  // Keep SWR cache updated outside state updaters (avoids main-thread stringify during clicks)
  useEffect(() => {
    if (posts.length > 0) {
      setCachedValue('home:merged_posts', posts);
    }
  }, [posts]);

  // Load live feed posts + engagement only if client SWR cache is stale
  useEffect(() => {
    if (isCacheFresh('home:merged_posts', 45000)) return undefined;
    let active = true;
    loadFeedData({ force: false }).catch(() => {
      if (!active) return;
    });
    return () => {
      active = false;
    };
  }, [loadFeedData]);

  useEffect(() => {
    if (!feedMenuOpen) return;
    const handleOutside = (e) => {
      if (feedMenuRef.current && !feedMenuRef.current.contains(e.target)) {
        setFeedMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [feedMenuOpen]);

  const showNotice = (msg) => {
    setPostedNotice(msg);
    setTimeout(() => setPostedNotice(''), 1800);
  };

  const PULL_THRESHOLD = 58;

  const triggerPullRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setRefreshDone(false);
    setPullDistance(62);
    try {
      const [updating] = await Promise.all([
        checkAndApplyAppUpdate(),
        loadFeedData({ force: true }),
        new Promise((resolve) => setTimeout(resolve, 680)),
      ]);
      if (updating) {
        showNotice('Updating app to latest version...');
        return;
      }
      triggerSuccessHaptic();
      setIsRefreshing(false);
      setRefreshDone(true);
      await new Promise((resolve) => setTimeout(resolve, 360));
    } finally {
      setIsRefreshing(false);
      setRefreshDone(false);
      setPullDistance(0);
    }
  };

  const handleTouchStart = (e) => {
    if (isRefreshing || createChooserOpen || activeCommentsPostId) return;
    const scroller = feedScrollRef.current;
    if (!scroller || scroller.scrollTop > 2) {
      pullStartYRef.current = null;
      return;
    }
    const touch = e.touches?.[0];
    if (!touch) return;
    pullStartYRef.current = touch.clientY;
    pullStartXRef.current = touch.clientX;
    pullTriggeredHapticRef.current = false;
  };

  const handleTouchMove = (e) => {
    if (pullStartYRef.current === null || isRefreshing) return;
    const scroller = feedScrollRef.current;
    if (!scroller || scroller.scrollTop > 2) {
      pullStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const touch = e.touches?.[0];
    if (!touch) return;
    const dy = touch.clientY - pullStartYRef.current;
    const dx = Math.abs(touch.clientX - (pullStartXRef.current || 0));

    // Ignore upward scrolls or horizontal story-capsule swipes
    if (dy <= 8 || dx > dy) {
      if (dy <= 0) setPullDistance(0);
      return;
    }

    const damped = Math.min(88, Math.pow(dy - 8, 0.84));
    setPullDistance(damped);

    if (damped >= PULL_THRESHOLD && !pullTriggeredHapticRef.current) {
      pullTriggeredHapticRef.current = true;
      triggerLightHaptic();
    }
  };

  const handleTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    if (pullDistance >= PULL_THRESHOLD) {
      triggerPullRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const handleFeedSwipeStart = (e) => {
    swipeIgnoreRef.current = false;
    swipeStartXRef.current = null;
    swipeStartYRef.current = null;
    if (createChooserOpen || activeCommentsPostId || feedMenuOpen) {
      swipeIgnoreRef.current = true;
      return;
    }
    const touch = e.touches?.[0];
    if (!touch || e.touches.length !== 1) return;

    // Preserve inner horizontal scrollers (e.g., story capsules) and inputs
    let node = e.target instanceof Element ? e.target : null;
    while (node && node !== e.currentTarget) {
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        swipeIgnoreRef.current = true;
        return;
      }
      const style = window.getComputedStyle(node);
      const ovX = style?.overflowX;
      if ((ovX === 'auto' || ovX === 'scroll') && node.scrollWidth > node.clientWidth + 4) {
        swipeIgnoreRef.current = true;
        return;
      }
      node = node.parentElement;
    }

    swipeStartXRef.current = touch.clientX;
    swipeStartYRef.current = touch.clientY;
    swipeStartTimeRef.current = Date.now();
  };

  const handleFeedSwipeEnd = (e) => {
    if (swipeIgnoreRef.current || swipeStartXRef.current === null || swipeStartYRef.current === null) {
      swipeIgnoreRef.current = false;
      swipeStartXRef.current = null;
      swipeStartYRef.current = null;
      return;
    }
    const touch = e.changedTouches?.[0];
    const startX = swipeStartXRef.current;
    const startY = swipeStartYRef.current;
    const elapsed = Date.now() - swipeStartTimeRef.current;
    swipeStartXRef.current = null;
    swipeStartYRef.current = null;
    if (!touch || elapsed > 650) return;

    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) < 68 || Math.abs(dx) <= Math.abs(dy) * 1.45) {
      return;
    }

    if (dx < 0) {
      // Swipe right -> left opens Reels (Overs)
      onSelectTab?.('overs');
    } else {
      // Swipe left -> right opens Rooms
      onSelectTab?.('search');
    }
  };

  const toggleLike = (postId) => {
    triggerLightHaptic();
    const currentPost = posts.find((p) => p.id === postId);
    const nextState = currentPost
      ? {
          liked: !currentPost.liked,
          likesCount: Math.max(
            0,
            (currentPost.likesCount || 0) + (!currentPost.liked ? 1 : -1)
          ),
        }
      : null;

    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const nextLiked = !p.liked;
        const updatedCount = Math.max(
          0,
          (p.likesCount || 0) + (nextLiked ? 1 : -1)
        );
        return { ...p, liked: nextLiked, likesCount: updatedCount };
      })
    );
    if (nextState) {
      togglePostLikeInDb({
        postId,
        actorKey,
        liked: nextState.liked,
        likesCount: nextState.likesCount,
      });
    }
  };

  const handleCommentsCountChange = (postId, count) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, commentsCount: count } : p))
    );
  };

  const activeCommentsPost = useMemo(
    () =>
      activeCommentsPostId
        ? posts.find((p) => String(p.id) === String(activeCommentsPostId)) || null
        : null,
    [activeCommentsPostId, posts]
  );

  const pullProgress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const ptrVisible = pullDistance > 4 || isRefreshing || refreshDone;
  const arcCircumference = 2 * Math.PI * 12;
  const arcDashOffset =
    arcCircumference * (1 - (isRefreshing ? 0.72 : pullProgress));

  return (
    <section
      className="feed-screen"
      aria-label="Home feed"
      onTouchStart={handleFeedSwipeStart}
      onTouchEnd={handleFeedSwipeEnd}
      onTouchCancel={() => {
        swipeStartXRef.current = null;
        swipeStartYRef.current = null;
      }}
    >
      {/* Liquid Top Aurora Pull Glow */}
      {ptrVisible && (
        <div
          className={`feed-ptr-aurora ${isRefreshing ? 'is-refreshing' : ''}`}
          style={{
            height: `${Math.max(48, pullDistance + 44)}px`,
            opacity: isRefreshing || refreshDone ? 1 : Math.min(0.95, pullProgress),
          }}
          aria-hidden="true"
        />
      )}

      {/* Kinetic Ring Pull-to-Refresh Indicator */}
      {ptrVisible && (
        <div
          className={`feed-ptr-stage ${isRefreshing ? 'is-refreshing' : ''} ${refreshDone ? 'is-done' : ''
            } ${pullDistance >= PULL_THRESHOLD ? 'is-ready' : ''}`}
          style={{
            transform: `translate(-50%, ${Math.max(0, pullDistance * 0.45)}px)`,
            opacity: isRefreshing || refreshDone ? 1 : Math.min(1, pullProgress * 1.25),
          }}
          aria-live="polite"
          aria-label={isRefreshing ? 'Refreshing feed' : 'Pull to refresh'}
        >
          {isRefreshing && <span className="feed-ptr-ripple" aria-hidden="true" />}

          <div
            className="feed-ptr-orb"
            style={
              isRefreshing || refreshDone
                ? undefined
                : {
                  transform: `scale(${0.68 + pullProgress * 0.38}) rotate(${Math.round(
                    pullProgress * 220
                  )}deg)`,
                }
            }
          >
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
              <defs>
                <linearGradient id="ptrRingGrad" x1="0" y1="0" x2="32" y2="32">
                  <stop stopColor="#38BDF8" />
                  <stop offset="1" stopColor="#1A66FF" />
                </linearGradient>
              </defs>
              <circle
                cx="16"
                cy="16"
                r="12"
                stroke="rgba(96, 165, 250, 0.22)"
                strokeWidth="2.5"
              />
              {!refreshDone ? (
                <circle
                  cx="16"
                  cy="16"
                  r="12"
                  stroke="url(#ptrRingGrad)"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeDasharray={arcCircumference}
                  strokeDashoffset={arcDashOffset}
                  transform="rotate(-90 16 16)"
                />
              ) : (
                <path
                  className="feed-ptr-check"
                  d="M10.5 16.5L14.2 20.2L21.8 12.2"
                  stroke="#38BDF8"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          </div>
        </div>
      )}

      {/* Minimal Christmas Snowfall */}
      <SnowfallOverlay />

      {/* Scrollable Feed Content */}
      <div
        ref={feedScrollRef}
        className="feed-scroll"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={
          pullDistance > 0
            ? {
              transform: `translateY(${pullDistance}px)`,
              transition: pullStartYRef.current
                ? 'none'
                : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
            }
            : { transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' }
        }
      >
        {/* Top Bar */}
        <header className="feed-top-bar">
          <button
            type="button"
            className="feed-logo-badge is-avatar"
            onClick={() => {
              triggerLightHaptic();
              setCreateChooserOpen(true);
            }}
            aria-label="Upload a new post or Overs"
          >
            <FramedCircleAvatar
              src={currentUser?.avatar || avatarDefault}
              alt={currentUser?.name || 'Profile'}
              frameId={equippedFrameId}
              size={38}
              compact
            />
          </button>

          <div className="feed-title-wrap" ref={feedMenuRef}>
            <button
              type="button"
              className="feed-title-btn"
              onClick={() => {
                triggerLightHaptic();
                setFeedMenuOpen((prev) => !prev);
              }}
              aria-expanded={feedMenuOpen}
            >
              <span>{feedMode} <span className="xmas-feed-badge" aria-hidden="true">🎄</span></span>
              <ChevronDownIcon />
            </button>

            {feedMenuOpen && (
              <div className="feed-mode-menu" role="menu">
                {['Feed'].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="menuitem"
                    className={`feed-mode-item ${feedMode === mode ? 'active' : ''
                      }`}
                    onClick={() => {
                      triggerLightHaptic();
                      setFeedMenuOpen(false);
                      setFeedMode(mode);
                    }}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="feed-header-actions">
            <button
              type="button"
              className="feed-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                onOpenSearch?.();
              }}
              aria-label="Search people"
            >
              <SearchIcon />
            </button>

            <button
              type="button"
              className="feed-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                onOpenNotifications();
              }}
              aria-label={`Notifications (${unreadNotifications} unread)`}
            >
              <BellIcon />
              {unreadNotifications > 0 && (
                <span className="feed-notif-badge">{unreadNotifications}</span>
              )}
            </button>
          </div>
        </header>

        {/* Quick Share Composer + Live Feed Filter Pills */}
        <div className="feed-toolbar-stack">
          <button
            type="button"
            className="feed-quick-composer"
            onClick={() => {
              triggerLightHaptic();
              setCreateChooserOpen(true);
            }}
          >
            <img
              src={currentUser?.avatar || avatarDefault}
              alt=""
              className="feed-quick-composer-avatar"
            />
            <span className="feed-quick-composer-placeholder">
              Share a founder update or Over...
            </span>
            <span className="feed-quick-composer-cta">Post</span>
          </button>

          <div className="feed-filter-row" role="tablist" aria-label="Filter feed">
            {[
              { id: 'all', label: 'All', count: feedCounts.all },
              { id: 'founders', label: 'Founders', count: feedCounts.founders },
              { id: 'creators', label: 'Creators', count: feedCounts.creators },
              { id: 'media', label: 'With Media', count: feedCounts.media },
            ].map((tab) => {
              const active = feedFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`feed-filter-pill ${active ? 'active' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    setFeedFilter(tab.id);
                  }}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 ? (
                    <span className="feed-filter-count">{tab.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Editorial Feed Cards */}
        <div className="feed-cards-list">
          {visiblePosts.length === 0 ? (
            <div className="overs-loading-state">
              {loadingFeed
                ? 'Loading posts...'
                : feedFilter === 'all'
                  ? 'No posts yet.'
                  : 'No posts match this filter yet.'}
            </div>
          ) : null}
          {visiblePosts.map((post, idx) => (
            <article
              key={post.id}
              className={`feed-card ${post.image ? 'feed-card--media' : 'feed-card--text'}`}
            >
              {post.image ? (
                <img
                  src={post.image}
                  alt={post.headline}
                  loading={idx < 2 ? 'eager' : 'lazy'}
                  fetchPriority={idx < 2 ? 'high' : 'auto'}
                  decoding="async"
                  className="feed-card-img"
                />
              ) : null}
              <div className="feed-card-scrim" aria-hidden="true" />

              <div className="feed-card-top">
                <button
                  type="button"
                  className="feed-author-row"
                  onClick={() => {
                    triggerLightHaptic();
                    const handle = String(
                      post.authorUsername || post.authorHandle || ''
                    )
                      .replace(/^@/, '')
                      .trim();
                    if (!handle || handle === 'member') return;
                    onOpenProfile?.({
                      id: post.authorId || '',
                      username: handle,
                      fullName: post.authorName || post.author || `@${handle}`,
                      avatar: post.avatar || '',
                      role: post.authorRole || '',
                      companyName: post.companyName || '',
                      companyLogoUrl: post.companyLogoUrl || '',
                    });
                  }}
                >
                  <FramedCircleAvatar
                    src={post.avatar || avatarDefault}
                    alt={post.authorName || post.author || 'Author'}
                    frameId={post.authorFrameId || ''}
                    size={34}
                    compact
                  />
                  <div className="feed-author-meta">
                    <span className="feed-author-name-row">
                      <span className="feed-author-name">
                        {post.authorName || post.author}
                      </span>
                      <VerifiedTickBadge tickId={post.authorTickId} size={15} />
                      <span
                        className={`feed-role-pill ${
                          post.authorRole === 'founder' ? 'founder' : 'creator'
                        }`}
                      >
                        {post.authorRole === 'founder' ? 'Founder' : 'Creator'}
                      </span>
                      {post.authorRole === 'founder' &&
                        (post.companyLogoUrl ? (
                          <img
                            src={post.companyLogoUrl}
                            alt={post.companyName || 'Company badge'}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                            title={
                              post.companyName
                                ? `Founder of ${post.companyName}`
                                : 'Founder'
                            }
                            className="feed-founder-badge"
                          />
                        ) : post.companyName ? (
                          <span
                            className="feed-founder-monogram"
                            title={`Founder of ${post.companyName}`}
                            aria-label={`Founder of ${post.companyName}`}
                          >
                            {post.companyName.trim().charAt(0).toUpperCase()}
                          </span>
                        ) : null)}
                    </span>
                    <span className="feed-author-time">
                      {post.authorHandle ? `${post.authorHandle} · ` : ''}
                      {post.time}
                    </span>
                  </div>
                </button>

                <h2 className="feed-card-headline">{post.headline}</h2>
              </div>

              <div className="feed-card-bottom">
                <button
                  type="button"
                  className="feed-comment-pill feed-comment-trigger"
                  onClick={() => {
                    triggerLightHaptic();
                    onOpenComments?.(post.id);
                  }}
                >
                  <CommentBubbleIcon />
                  <span className="feed-comment-trigger-text">
                    {post.commentsCount > 0
                      ? `View ${post.commentsCount} comment${post.commentsCount === 1 ? '' : 's'} · Add comment`
                      : 'Add comment'}
                  </span>
                </button>

                <button
                  type="button"
                  className={`feed-heart-pill ${post.liked ? 'liked' : ''}`}
                  onClick={() => toggleLike(post.id)}
                  aria-label={post.liked ? 'Unlike post' : 'Like post'}
                  aria-pressed={post.liked}
                >
                  <HeartIcon filled={post.liked} />
                  <span className="feed-heart-count">{post.likesCount ?? 0}</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>

      {/* Floating Solid Black Pill Bottom Navigation Bar */}
      <BottomNav
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        dark
        floating
      />

      {/* Two-Card Create Chooser Drawer */}
      {createChooserOpen && (
        <div
          className="feed-create-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Create"
          onClick={() => setCreateChooserOpen(false)}
        >
          <div
            className="feed-create-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="feed-create-header">
              <h2 className="feed-create-title">Create</h2>
              <button
                type="button"
                className="feed-create-close"
                onClick={() => setCreateChooserOpen(false)}
                aria-label="Close create options"
              >
                <CloseXIcon />
              </button>
            </div>

            <div className="create-chooser-grid">
              <button
                type="button"
                className="create-chooser-card"
                onClick={() => {
                  triggerLightHaptic();
                  setCreateChooserOpen(false);
                  onOpenCreatePost?.();
                }}
              >
                <span className="create-chooser-tag">Feed</span>
                <div className="create-chooser-title">Upload a new post</div>
                <p className="create-chooser-desc">
                  Choose an image and write a post to share on the Handover feed.
                </p>
              </button>

              <button
                type="button"
                className="create-chooser-card is-deal"
                onClick={() => {
                  triggerLightHaptic();
                  setCreateChooserOpen(false);
                  onOpenCreateOver?.();
                }}
              >
                <span className="create-chooser-tag">Overs</span>
                <div className="create-chooser-title">Upload new Overs</div>
                <p className="create-chooser-desc">
                  Pick a short video or clip and publish it to the Overs reels feed.
                </p>
              </button>
            </div>
          </div>
        </div>
      )}

      {activeCommentsPost && (
        <CommentsDrawer
          post={activeCommentsPost}
          currentUser={currentUser}
          actorKey={actorKey}
          onClose={() => onCloseComments?.()}
          onTogglePostLike={toggleLike}
          onCommentsCountChange={handleCommentsCountChange}
        />
      )}

      {postedNotice && (
        <div className="feed-toast" role="status">
          {postedNotice}
        </div>
      )}
    </section>
  );
}
