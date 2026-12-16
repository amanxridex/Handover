import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BottomNav from './BottomNav';
import {
  addOverCommentInDb,
  fetchMyFollowingIds,
  fetchMyLikedOvers,
  fetchOverCommentsFromDb,
  fetchOversFeed,
  getCachedOversFeed,
  toggleOverLikeInDb,
} from '../services/oversService';
import { triggerLightHaptic } from '../utils/nativeBridge';
import { useHorizontalSwipe } from '../utils/useHorizontalSwipe';
import avatarJacob from '../assets/avatar-jacob.jpg';

const PAGE_SIZE = 15;

function formatCompactCount(num) {
  if (num >= 1000) {
    return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1).replace(/\.0$/, '')}K`;
  }
  return String(num);
}

const DARK_VIDEO_POSTER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3Crect width='1' height='1' fill='%2305070e'/%3E%3C/svg%3E";

function withFirstFrameHint(url) {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('data:') || raw.includes('#t=')) return raw;
  return `${raw}#t=0.001`;
}

export default function OversScreen({
  currentUser,
  extraOvers = [],
  tabs,
  activeTab,
  onSelectTab,
  onOpenProfile,
}) {
  const initialCached = useMemo(() => getCachedOversFeed() || [], []);
  const [filter, setFilter] = useState('for-you');
  const [dbOvers, setDbOvers] = useState(initialCached);
  const [loading, setLoading] = useState(initialCached.length === 0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(initialCached.length >= PAGE_SIZE);
  const [followingIds, setFollowingIds] = useState(() => new Set());
  const [likedIds, setLikedIds] = useState({});
  const [initialLikedIds, setInitialLikedIds] = useState({});
  const [savedIds, setSavedIds] = useState({});
  const [pausedIds, setPausedIds] = useState({});
  const [waitingId, setWaitingId] = useState(null);
  const [muted, setMuted] = useState(false);

  const allOvers = useMemo(
    () => [
      ...extraOvers,
      ...dbOvers.filter((d) => !extraOvers.some((e) => e.id === d.id)),
    ],
    [extraOvers, dbOvers]
  );

  const [commentsMap, setCommentsMap] = useState({});
  const [loadingComments, setLoadingComments] = useState(false);
  const [activeCommentOverId, setActiveCommentOverId] = useState(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const feedRef = useRef(null);
  const videoRefs = useRef({});
  const progressFillRefs = useRef({});
  const prefetchedUrlsRef = useRef(new Set());
  const waitingTimerRef = useRef(null);
  const lastVideoTimeRef = useRef({ id: null, t: -1, stalledFrames: 0 });
  const [activeSlideId, setActiveSlideId] = useState(() => {
    const first = extraOvers[0] || initialCached[0];
    return first ? first.id : null;
  });

  useEffect(() => {
    let active = true;
    if (currentUser?.id) {
      fetchMyFollowingIds(currentUser.id).then((set) => {
        if (active && set) setFollowingIds(set);
      });
    }
    fetchOversFeed({ limit: PAGE_SIZE })
      .then((rows) => {
        if (!active) return;
        if (Array.isArray(rows) && rows.length > 0) {
          setDbOvers(rows);
          setHasMore(rows.length >= PAGE_SIZE);
          setActiveSlideId((prev) => prev || rows[0].id);
          fetchMyLikedOvers(
            rows.map((r) => r.id),
            currentUser?.id
          ).then((likedSet) => {
            if (!active || !likedSet || likedSet.size === 0) return;
            const obj = {};
            likedSet.forEach((id) => {
              obj[id] = true;
            });
            setInitialLikedIds((prev) => ({ ...prev, ...obj }));
            setLikedIds((prev) => ({ ...obj, ...prev }));
          });
        } else {
          setHasMore(false);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUser?.id]);

  // If newly published Over arrives at extraOvers[0], focus and play it immediately
  const topExtraId = extraOvers[0]?.id || null;
  useEffect(() => {
    if (!topExtraId) return;
    setActiveSlideId(topExtraId);
    feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [topExtraId]);

  const visibleOvers = useMemo(() => {
    if (filter === 'following') {
      return allOvers.filter(
        (item) =>
          item.feedType === 'following' ||
          (item.authorId && followingIds.has(item.authorId)) ||
          (currentUser?.id && item.authorId === currentUser.id)
      );
    }
    return allOvers;
  }, [allOvers, filter, followingIds, currentUser?.id]);

  const activeIndex = useMemo(() => {
    if (visibleOvers.length === 0) return 0;
    const idx = visibleOvers.findIndex((item) => item.id === activeSlideId);
    return idx >= 0 ? idx : 0;
  }, [visibleOvers, activeSlideId]);

  const currentActiveId = visibleOvers[activeIndex]?.id || null;

  const loadMoreOvers = useCallback(async () => {
    if (loadingMore || !hasMore || dbOvers.length === 0) return;
    const last = dbOvers[dbOvers.length - 1];
    if (!last?.createdAt) return;
    setLoadingMore(true);
    try {
      const more = await fetchOversFeed({
        limit: PAGE_SIZE,
        before: last.createdAt,
      });
      if (!Array.isArray(more) || more.length === 0) {
        setHasMore(false);
        return;
      }
      setHasMore(more.length >= PAGE_SIZE);
      setDbOvers((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const fresh = more.filter((m) => !seen.has(m.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      fetchMyLikedOvers(
        more.map((r) => r.id),
        currentUser?.id
      ).then((likedSet) => {
        if (!likedSet || likedSet.size === 0) return;
        const obj = {};
        likedSet.forEach((id) => {
          obj[id] = true;
        });
        setInitialLikedIds((prev) => ({ ...prev, ...obj }));
        setLikedIds((prev) => ({ ...obj, ...prev }));
      });
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, dbOvers, currentUser?.id]);

  // Preload next batch & warm initial byte ranges for the next 2 upcoming videos
  useEffect(() => {
    if (
      hasMore &&
      !loadingMore &&
      visibleOvers.length > 0 &&
      activeIndex >= visibleOvers.length - 4
    ) {
      loadMoreOvers();
    }
    visibleOvers
      .slice(activeIndex + 1, activeIndex + 3)
      .forEach((item) => {
        const url = item?.videoUrl;
        if (!url || url.startsWith('data:') || prefetchedUrlsRef.current.has(url)) {
          return;
        }
        prefetchedUrlsRef.current.add(url);
        fetch(url, { headers: { Range: 'bytes=0-262143' } }).catch(() => {});
      });
  }, [activeIndex, visibleOvers, hasMore, loadingMore, loadMoreOvers]);

  // Dual tracking (IntersectionObserver + snap scroll settle) so fast flicks always lock activeSlideId
  useEffect(() => {
    const root = feedRef.current;
    if (!root) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.58) {
            const slideId = entry.target.getAttribute('data-over-id');
            if (slideId) setActiveSlideId(slideId);
          }
        }
      },
      { root, threshold: [0.58, 0.85] }
    );
    const slides = root.querySelectorAll('[data-over-id]');
    slides.forEach((el) => observer.observe(el));

    let settleTimer = null;
    const onScroll = () => {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (!root.clientHeight) return;
        const snappedIdx = Math.max(
          0,
          Math.min(
            visibleOvers.length - 1,
            Math.round(root.scrollTop / root.clientHeight)
          )
        );
        const snappedItem = visibleOvers[snappedIdx];
        if (snappedItem?.id) {
          setActiveSlideId((prev) => (prev === snappedItem.id ? prev : snappedItem.id));
        }
      }, 90);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', onScroll);
      if (settleTimer) clearTimeout(settleTimer);
    };
  }, [visibleOvers, filter]);

  // Play only active video decoder, pause all neighbors cleanly
  useEffect(() => {
    setWaitingId(null);
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
    Object.entries(videoRefs.current).forEach(([id, videoEl]) => {
      if (!videoEl) return;
      videoEl.muted = muted;
      videoEl.volume = 1;
      if (id === currentActiveId && !pausedIds[id]) {
        videoEl.play().catch(() => {
          if (!videoEl.muted) {
            videoEl.muted = true;
            setMuted(true);
            videoEl.play().catch(() => {});
          }
        });
      } else {
        videoEl.pause();
      }
    });
  }, [currentActiveId, pausedIds, muted]);

  // 60fps zero-re-render DOM progress bar: ONLY advances when active video frames are actively playing
  useEffect(() => {
    if (!currentActiveId || pausedIds[currentActiveId]) {
      return undefined;
    }
    let rafId = 0;
    const tick = () => {
      const videoEl = videoRefs.current[currentActiveId];
      const fillEl = progressFillRefs.current[currentActiveId];
      if (
        videoEl &&
        fillEl &&
        !videoEl.paused &&
        !videoEl.ended &&
        videoEl.readyState >= 2 &&
        videoEl.duration > 0
      ) {
        const cur = videoEl.currentTime;
        const prevTracker = lastVideoTimeRef.current;
        if (prevTracker.id !== currentActiveId) {
          lastVideoTimeRef.current = { id: currentActiveId, t: cur, stalledFrames: 0 };
        } else if (Math.abs(cur - prevTracker.t) > 0.0001) {
          prevTracker.t = cur;
          prevTracker.stalledFrames = 0;
          const ratio = Math.max(0, Math.min(1, cur / videoEl.duration));
          fillEl.style.transform = `scaleX(${ratio})`;
        } else {
          prevTracker.stalledFrames += 1;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [currentActiveId, pausedIds]);

  const clearWaitingSpinner = useCallback(() => {
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
    setWaitingId(null);
  }, []);

  const armWaitingSpinner = useCallback((id) => {
    if (waitingTimerRef.current) clearTimeout(waitingTimerRef.current);
    waitingTimerRef.current = setTimeout(() => {
      const el = videoRefs.current[id];
      if (el && !el.paused && el.readyState < 3) {
        setWaitingId(id);
      }
    }, 240);
  }, []);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 1800);
  };

  const getLikeCount = (item) => {
    const baseWasLiked = Boolean(initialLikedIds[item.id]);
    const isNowLiked = Boolean(likedIds[item.id]);
    const delta = (isNowLiked ? 1 : 0) - (baseWasLiked ? 1 : 0);
    return Math.max(0, (item.likes || 0) + delta);
  };

  const toggleLike = (item) => {
    triggerLightHaptic();
    const nextLiked = !likedIds[item.id];
    const baseWasLiked = Boolean(initialLikedIds[item.id]);
    const delta = (nextLiked ? 1 : 0) - (baseWasLiked ? 1 : 0);
    const nextCount = Math.max(0, (item.likes || 0) + delta);
    setLikedIds((prev) => ({ ...prev, [item.id]: nextLiked }));
    toggleOverLikeInDb(item.id, currentUser?.id, nextLiked, nextCount);
  };

  const toggleSave = (id) => {
    triggerLightHaptic();
    setSavedIds((prev) => {
      const next = !prev[id];
      showToast(next ? 'Saved to Overs' : 'Removed from saved');
      return { ...prev, [id]: next };
    });
  };

  const togglePause = (id) => {
    triggerLightHaptic();
    setPausedIds((prev) => {
      const nextPaused = !prev[id];
      const videoEl = videoRefs.current[id];
      if (videoEl) {
        videoEl.muted = muted;
        videoEl.volume = 1;
        if (nextPaused) {
          videoEl.pause();
          clearWaitingSpinner();
        } else {
          videoEl.play().catch(() => {});
        }
      }
      return { ...prev, [id]: nextPaused };
    });
  };

  const handleShare = (item) => {
    triggerLightHaptic();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(`https://handover.playstax.xyz/overs/${item.id}`).catch(() => {});
    }
    showToast(`Link copied for @${item.username}`);
  };

  const handleAddComment = async (e) => {
    e.preventDefault();
    const text = commentDraft.trim();
    if (!text || !activeCommentOverId) return;
    triggerLightHaptic();
    const existing = commentsMap[activeCommentOverId] || [];
    const targetItem = allOvers.find((o) => o.id === activeCommentOverId);
    const nextCount = Math.max((targetItem?.commentsCount || 0) + 1, existing.length + 1);
    const optimistic = { id: `c-${Date.now()}`, user: currentUser?.username || 'you', text };
    setCommentsMap((prev) => ({
      ...prev,
      [activeCommentOverId]: [...existing, optimistic],
    }));
    setDbOvers((prev) =>
      prev.map((o) =>
        o.id === activeCommentOverId ? { ...o, commentsCount: nextCount } : o
      )
    );
    setCommentDraft('');
    await addOverCommentInDb({
      overId: activeCommentOverId,
      authorId: currentUser?.id,
      authorUsername: currentUser?.username || 'you',
      body: text,
      nextCount,
    });
  };

  const activeComments = activeCommentOverId ? commentsMap[activeCommentOverId] || [] : [];
  const oversSwipeHandlers = useHorizontalSwipe({
    disabled: Boolean(activeCommentOverId),
    onSwipeRight: () => {
      triggerLightHaptic();
      onSelectTab?.('home');
    },
  });

  return (
    <div className="overs-screen" {...oversSwipeHandlers}>
      {/* Top Floating Header */}
      <header className="overs-header">
        <span className="overs-brand-title">Overs</span>
        <div className="overs-filter-pills" role="tablist" aria-label="Overs feed filter">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'for-you'}
            className={`overs-filter-pill ${filter === 'for-you' ? 'active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setFilter('for-you');
              setActiveSlideId(allOvers[0]?.id || null);
              feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            For You
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'following'}
            className={`overs-filter-pill ${filter === 'following' ? 'active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setFilter('following');
              feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            Following
          </button>
        </div>
        <button
          type="button"
          className="overs-mute-btn"
          onClick={() => {
            triggerLightHaptic();
            setMuted((m) => {
              const nextMuted = !m;
              const activeEl = currentActiveId ? videoRefs.current[currentActiveId] : null;
              if (activeEl) {
                activeEl.muted = nextMuted;
                activeEl.volume = 1;
                if (!nextMuted && activeEl.paused && !pausedIds[currentActiveId]) {
                  activeEl.play().catch(() => {});
                }
              }
              return nextMuted;
            });
          }}
          aria-label={muted ? 'Unmute Overs' : 'Mute Overs'}
        >
          {muted ? (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M11 5L6 9H3V15H6L11 19V5Z" stroke="#FFFFFF" strokeWidth="2" strokeLinejoin="round" />
              <path d="M16 9.5L21 14.5M21 9.5L16 14.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            </svg>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M11 5L6 9H3V15H6L11 19V5Z" stroke="#FFFFFF" strokeWidth="2" strokeLinejoin="round" />
              <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.5 6C21 8.8 21 15.2 18.5 18" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            </svg>
          )}
        </button>
      </header>

      {/* Vertical Snap-Scrolling Reels Feed (3-slot decoder window for 60fps Android WebView) */}
      <div ref={feedRef} className="overs-feed">
        {loading && visibleOvers.length === 0 ? (
          <div className="overs-loading-state">Loading Overs...</div>
        ) : visibleOvers.length === 0 ? (
          <div className="overs-loading-state">
            {filter === 'following' ? (
              <div className="overs-empty-following">
                <p>Follow creators on Home or Rooms to see their Overs here.</p>
                <button
                  type="button"
                  className="overs-empty-cta"
                  onClick={() => {
                    triggerLightHaptic();
                    setFilter('for-you');
                  }}
                >
                  Browse For You
                </button>
              </div>
            ) : (
              'No Overs yet.'
            )}
          </div>
        ) : (
          visibleOvers.map((item, idx) => {
            const isLiked = Boolean(likedIds[item.id]);
            const isSaved = Boolean(savedIds[item.id]);
            const isPaused = Boolean(pausedIds[item.id]);
            const isActiveSlide = idx === activeIndex;
            const inDecoderWindow = Math.abs(idx - activeIndex) <= 1;
            const preloadMode =
              idx === activeIndex || idx === activeIndex + 1 ? 'auto' : 'metadata';
            const likeCount = getLikeCount(item);
            const commentCount = Math.max(
              item.commentsCount || 0,
              (commentsMap[item.id] || []).length
            );
            const isWaiting = isActiveSlide && waitingId === item.id && !isPaused;

            return (
              <article
                key={item.id}
                data-over-id={item.id}
                className={`overs-slide ${isActiveSlide ? 'is-active' : ''}`}
              >
                <div
                  className="overs-media-stage"
                  onClick={() => togglePause(item.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={isPaused ? `Play Over by @${item.username}` : `Pause Over by @${item.username}`}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      togglePause(item.id);
                    }
                  }}
                >
                  {item.videoUrl ? (
                    inDecoderWindow ? (
                      <video
                        ref={(el) => {
                          if (el) videoRefs.current[item.id] = el;
                          else delete videoRefs.current[item.id];
                        }}
                        src={withFirstFrameHint(item.videoUrl)}
                        poster={item.thumbnailUrl || DARK_VIDEO_POSTER}
                        className={`overs-media-img ${isPaused ? 'is-paused' : ''}`}
                        loop
                        autoPlay={isActiveSlide && !isPaused}
                        playsInline
                        preload={preloadMode}
                        muted={muted}
                        onWaiting={() => {
                          if (isActiveSlide && !isPaused) armWaitingSpinner(item.id);
                        }}
                        onPlaying={() => {
                          if (isActiveSlide) clearWaitingSpinner();
                        }}
                        onCanPlay={(e) => {
                          const el = e.currentTarget;
                          if (isActiveSlide) clearWaitingSpinner();
                          if (isActiveSlide && !isPaused && el.paused) {
                            el.play().catch(() => {});
                          }
                        }}
                      />
                    ) : item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.caption || 'Over thumbnail'}
                        loading="lazy"
                        decoding="async"
                        className="overs-media-img"
                      />
                    ) : (
                      <div className="overs-slide-placeholder" aria-hidden="true" />
                    )
                  ) : (
                    <img
                      src={item.media}
                      alt={item.caption}
                      loading="lazy"
                      decoding="async"
                      className={`overs-media-img ${isPaused ? 'is-paused' : ''}`}
                    />
                  )}
                  <div className="overs-gradient-top" aria-hidden="true" />
                  <div className="overs-gradient-bottom" aria-hidden="true" />

                  {isWaiting && (
                    <div className="overs-buffering-ring" aria-hidden="true" />
                  )}

                  {isPaused && (
                    <div className="overs-pause-badge" aria-hidden="true">
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                        <path
                          d="M8.5 6.4C8.5 5.65 9.33 5.2 9.96 5.6L18.4 11.2C18.96 11.57 18.96 12.43 18.4 12.8L9.96 18.4C9.33 18.8 8.5 18.35 8.5 17.6V6.4Z"
                          fill="#FFFFFF"
                        />
                      </svg>
                    </div>
                  )}

                  <div className="overs-progress-bar" aria-hidden="true">
                    <div
                      ref={(el) => {
                        if (el) progressFillRefs.current[item.id] = el;
                        else delete progressFillRefs.current[item.id];
                      }}
                      className={`overs-progress-fill ${isPaused ? 'is-paused' : ''}`}
                    />
                  </div>
                </div>

                {/* Right Vertical Action Rail */}
                <div className="overs-actions">
                  <button
                    type="button"
                    className={`overs-action-btn ${isLiked ? 'is-liked' : ''}`}
                    onClick={() => toggleLike(item)}
                    aria-label="Like Over"
                  >
                    <span className="overs-action-circle">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M12 20.4C12 20.4 4 14.9 4 9.3C4 6.6 6.1 4.5 8.7 4.5C10.2 4.5 11.5 5.2 12 6.3C12.5 5.2 13.8 4.5 15.3 4.5C17.9 4.5 20 6.6 20 9.3C20 14.9 12 20.4 12 20.4Z"
                          fill={isLiked ? '#E11D48' : 'none'}
                          stroke={isLiked ? '#E11D48' : '#FFFFFF'}
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className="overs-action-count">{formatCompactCount(likeCount)}</span>
                  </button>

                  <button
                    type="button"
                    className="overs-action-btn"
                    onClick={() => {
                      triggerLightHaptic();
                      setActiveCommentOverId(item.id);
                      if (!commentsMap[item.id]) {
                        setLoadingComments(true);
                      }
                      fetchOverCommentsFromDb(item.id)
                        .then((rows) => {
                          setCommentsMap((prev) => ({
                            ...prev,
                            [item.id]: Array.isArray(rows) ? rows : prev[item.id] || [],
                          }));
                        })
                        .finally(() => setLoadingComments(false));
                    }}
                    aria-label="Open comments"
                  >
                    <span className="overs-action-circle">
                      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M12 4C7.3 4 3.5 7.3 3.5 11.4C3.5 13.3 4.3 15 5.7 16.3L4.9 19.3C4.8 19.7 5.2 20.1 5.6 19.9L8.9 18.3C9.9 18.6 10.9 18.8 12 18.8C16.7 18.8 20.5 15.5 20.5 11.4C20.5 7.3 16.7 4 12 4Z"
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className="overs-action-count">{formatCompactCount(commentCount)}</span>
                  </button>

                  <button
                    type="button"
                    className={`overs-action-btn ${isSaved ? 'is-saved' : ''}`}
                    onClick={() => toggleSave(item.id)}
                    aria-label="Save Over"
                  >
                    <span className="overs-action-circle">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M6.5 4.5H17.5C18.1 4.5 18.5 4.9 18.5 5.5V19.6L12 15.8L5.5 19.6V5.5C5.5 4.9 5.9 4.5 6.5 4.5Z"
                          fill={isSaved ? '#FFFFFF' : 'none'}
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className="overs-action-count">{isSaved ? 'Saved' : 'Save'}</span>
                  </button>

                  <button
                    type="button"
                    className="overs-action-btn"
                    onClick={() => handleShare(item)}
                    aria-label="Share Over"
                  >
                    <span className="overs-action-circle">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M4 12V19C4 19.6 4.4 20 5 20H19C19.6 20 20 19.6 20 19V12M12 4V15M12 4L8 8M12 4L16 8"
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className="overs-action-count">Share</span>
                  </button>
                </div>

                {/* Bottom-Left Creator Overlay */}
                <div className="overs-meta">
                  <button
                    type="button"
                    className="overs-creator-row"
                    onClick={() => {
                      const handle = String(item.username || '')
                        .replace(/^@/, '')
                        .trim();
                      if ((!handle && !item.authorId) || !onOpenProfile) return;
                      triggerLightHaptic();
                      onOpenProfile({
                        id: item.authorId || '',
                        username: handle,
                        fullName: item.displayName || (handle ? `@${handle}` : ''),
                        avatar: item.avatar || '',
                        role: String(item.role || '').toLowerCase(),
                      });
                    }}
                  >
                    <img
                      src={item.avatar || avatarJacob}
                      alt={item.displayName}
                      loading="lazy"
                      decoding="async"
                      className="overs-creator-avatar"
                    />
                    <span className="overs-creator-handle">@{item.username}</span>
                    <span className="overs-role-badge">{item.role}</span>
                  </button>
                  <p className="overs-caption">{item.caption}</p>
                  <div className="overs-tag-row">
                    <span className="overs-tag-pill">{item.tag}</span>
                    <span className="overs-duration-pill">{item.duration}</span>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {toastMsg && (
        <div className="overs-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      {/* Comments Sheet */}
      {activeCommentOverId && (
        <div
          className="overs-comments-backdrop"
          onClick={() => setActiveCommentOverId(null)}
          role="presentation"
        >
          <div
            className="overs-comments-sheet"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Comments"
          >
            <div className="sheet-handle" />
            <div className="overs-comments-header">
              <span>Comments ({activeComments.length})</span>
              <button
                type="button"
                className="overs-comments-close"
                onClick={() => setActiveCommentOverId(null)}
              >
                Done
              </button>
            </div>
            <div className="overs-comments-list">
              {loadingComments && activeComments.length === 0 ? (
                <p className="overs-comments-empty">Loading comments...</p>
              ) : activeComments.length === 0 ? (
                <p className="overs-comments-empty">No comments yet. Start the conversation.</p>
              ) : (
                activeComments.map((c) => (
                  <div key={c.id} className="overs-comment-row">
                    <span className="overs-comment-user">@{c.user}</span>
                    <span className="overs-comment-text">{c.text}</span>
                  </div>
                ))
              )}
            </div>
            <form className="overs-comment-form" onSubmit={handleAddComment}>
              <input
                type="text"
                className="overs-comment-input"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                placeholder="Add a comment..."
                autoFocus
              />
              <button type="submit" className="overs-comment-send">
                Post
              </button>
            </form>
          </div>
        </div>
      )}

      <BottomNav
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        dark
        floating
      />
    </div>
  );
}
