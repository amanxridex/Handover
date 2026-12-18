import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BottomNav from './BottomNav';
import {
  addOverCommentInDb,
  fetchMyFollowingIds,
  fetchMyLikedOvers,
  fetchOverById,
  fetchOverCommentsFromDb,
  fetchOversFeed,
  getCachedOversFeed,
  toggleOverLikeInDb,
} from '../services/oversService';
import {
  fetchMyDirectThreads,
  getCachedDirectThreads,
  sendDirectMessage,
} from '../services/chatService';
import { encodeOverShareMessage } from '../utils/overShare';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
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
  focusedOverId = '',
  onClearFocusedOver,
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
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshDone, setRefreshDone] = useState(false);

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
  const [shareOverItem, setShareOverItem] = useState(null);
  const [sharePeers, setSharePeers] = useState(() => getCachedDirectThreads() || []);
  const [shareQuery, setShareQuery] = useState('');
  const [shareSentIds, setShareSentIds] = useState({});
  const [shareBusyId, setShareBusyId] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const feedRef = useRef(null);
  const videoRefs = useRef({});
  const progressFillRefs = useRef({});
  const prefetchedUrlsRef = useRef(new Set());
  const blobCacheRef = useRef(new Map());
  const [preloadedBlobUrls, setPreloadedBlobUrls] = useState({});
  const waitingTimerRef = useRef(null);
  const lastVideoTimeRef = useRef({ id: null, t: -1, stalledFrames: 0 });
  const pullStartYRef = useRef(null);
  const pullStartXRef = useRef(null);
  const pullDraggingRef = useRef(false);
  const pullTriggeredHapticRef = useRef(false);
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

  // Focus & jump directly to a shared/deep-linked Over
  useEffect(() => {
    const targetId = String(focusedOverId || '').trim();
    if (!targetId) return undefined;
    let active = true;

    const jumpToSlide = (id) => {
      setFilter('for-you');
      setActiveSlideId(id);
      requestAnimationFrame(() => {
        const el = feedRef.current?.querySelector(`[data-over-id="${id}"]`);
        if (el) el.scrollIntoView({ behavior: 'auto' });
      });
    };

    const existing = allOvers.find((o) => String(o.id) === targetId);
    if (existing) {
      jumpToSlide(existing.id);
      onClearFocusedOver?.();
      return undefined;
    }

    fetchOverById(targetId).then((fetched) => {
      if (!active || !fetched) return;
      setDbOvers((prev) =>
        prev.some((p) => String(p.id) === String(fetched.id))
          ? prev
          : [fetched, ...prev]
      );
      setTimeout(() => {
        if (!active) return;
        jumpToSlide(fetched.id);
        onClearFocusedOver?.();
      }, 40);
    });

    return () => {
      active = false;
    };
  }, [focusedOverId, allOvers, onClearFocusedOver]);

  // Smart prebuffer for current + next 2 Overs:
  // 1) Preload posters
  // 2) Warm 1MB range chunk; if clip <= 10MB, cache full Blob in RAM for 0ms instant swipe playback
  useEffect(() => {
    let active = true;
    const candidates = [
      visibleOvers[activeIndex],
      visibleOvers[activeIndex + 1],
      visibleOvers[activeIndex + 2],
    ].filter(Boolean);

    for (const slide of candidates) {
      if (slide.thumbnailUrl && !prefetchedUrlsRef.current.has(`img:${slide.thumbnailUrl}`)) {
        prefetchedUrlsRef.current.add(`img:${slide.thumbnailUrl}`);
        const img = new Image();
        img.src = slide.thumbnailUrl;
      }
      const url = String(slide.videoUrl || '');
      if (!url || url.startsWith('data:')) continue;
      if (prefetchedUrlsRef.current.has(url)) continue;
      prefetchedUrlsRef.current.add(url);

      (async () => {
        try {
          const rangeRes = await fetch(url, {
            method: 'GET',
            mode: 'cors',
            headers: { Range: 'bytes=0-1048575' },
          });
          if (!active || !rangeRes.ok) return;
          const contentRange = rangeRes.headers.get('content-range') || '';
          const totalMatch = contentRange.match(/\/(\d+)$/);
          const totalBytes = totalMatch
            ? Number(totalMatch[1])
            : Number(rangeRes.headers.get('content-length') || 0);

          if (totalBytes > 0 && totalBytes <= 10 * 1024 * 1024) {
            let fullBlob = null;
            if (rangeRes.status === 200 || totalBytes <= 1048576) {
              fullBlob = await rangeRes.blob();
            } else {
              const fullRes = await fetch(url, { method: 'GET', mode: 'cors' });
              if (!active || !fullRes.ok) return;
              fullBlob = await fullRes.blob();
            }
            if (!active || !fullBlob) return;
            const objUrl = URL.createObjectURL(fullBlob);
            const map = blobCacheRef.current;
            if (map.has(slide.id)) {
              URL.revokeObjectURL(map.get(slide.id));
              map.delete(slide.id);
            }
            map.set(slide.id, objUrl);
            while (map.size > 4) {
              const oldestKey = map.keys().next().value;
              const oldestUrl = map.get(oldestKey);
              map.delete(oldestKey);
              if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            }
            setPreloadedBlobUrls((prev) => {
              const next = {};
              for (const [k, v] of map.entries()) next[k] = v;
              return next;
            });
          }
        } catch {
          // Ignore CORS/network errors on third-party video hosts
        }
      })();
    }

    return () => {
      active = false;
    };
  }, [activeIndex, visibleOvers]);

  useEffect(() => {
    const map = blobCacheRef.current;
    return () => {
      for (const objUrl of map.values()) {
        URL.revokeObjectURL(objUrl);
      }
      map.clear();
    };
  }, []);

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
    if (!currentActiveId || pausedIds[currentActiveId]) return undefined;
    let rafId = 0;
    let lastTickMs = 0;
    const tick = (now) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || now - lastTickMs < 80) return;
      lastTickMs = now;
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
    setShareOverItem(item);
    setShareQuery('');
    setShareSentIds({});
    if (sharePeers.length === 0) {
      fetchMyDirectThreads()
        .then((threads) => {
          if (Array.isArray(threads)) setSharePeers(threads);
        })
        .catch(() => {});
    }
  };

  const handleSendOverToDm = async (peer) => {
    if (!shareOverItem || !peer?.id || shareBusyId) return;
    triggerLightHaptic();
    setShareBusyId(peer.id);
    try {
      const encoded = encodeOverShareMessage(shareOverItem);
      const res = await sendDirectMessage(peer.id, encoded);
      if (res?.ok !== false) {
        triggerSuccessHaptic();
        setShareSentIds((prev) => ({ ...prev, [peer.id]: true }));
        showToast(`Sent to ${peer.name || `@${peer.username}`}`);
      } else {
        showToast(res?.error || 'Could not send');
      }
    } catch {
      showToast('Could not send Over');
    } finally {
      setShareBusyId('');
    }
  };

  const handleCopyShareLink = () => {
    if (!shareOverItem) return;
    triggerLightHaptic();
    const url = `https://handover.playstax.xyz/?over=${encodeURIComponent(shareOverItem.id)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    showToast(`Link copied for @${shareOverItem.username}`);
  };

  const handleNativeShare = async () => {
    if (!shareOverItem) return;
    const url = `https://handover.playstax.xyz/?over=${encodeURIComponent(shareOverItem.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Over by @${shareOverItem.username}`,
          text: shareOverItem.caption || 'Watch this Over on Handover',
          url,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    handleCopyShareLink();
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
  const PULL_THRESHOLD = 58;

  const triggerOversPullRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setRefreshDone(false);
    setPullDistance(62);
    const prevTopId = visibleOvers[0]?.id || null;
    try {
      const [rows, followSet] = await Promise.all([
        fetchOversFeed({ limit: PAGE_SIZE, force: true }),
        currentUser?.id ? fetchMyFollowingIds(currentUser.id) : Promise.resolve(null),
        new Promise((resolve) => setTimeout(resolve, 420)),
      ]);
      if (followSet) setFollowingIds(followSet);
      if (Array.isArray(rows) && rows.length > 0) {
        setDbOvers(rows);
        setHasMore(rows.length >= PAGE_SIZE);
        const topId = extraOvers[0]?.id || rows[0]?.id || null;
        if (topId) {
          setActiveSlideId(topId);
          setPausedIds((prev) => {
            if (!prev[topId]) return prev;
            const next = { ...prev };
            delete next[topId];
            return next;
          });
        }
        feedRef.current?.scrollTo({ top: 0, behavior: 'auto' });
        fetchMyLikedOvers(
          rows.map((r) => r.id),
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
        if (prevTopId && rows[0]?.id && rows[0].id !== prevTopId) {
          showToast('New Overs loaded');
        }
      }
      triggerSuccessHaptic();
      setIsRefreshing(false);
      setRefreshDone(true);
      await new Promise((resolve) => setTimeout(resolve, 320));
    } catch {
      showToast('Could not refresh Overs');
    } finally {
      setIsRefreshing(false);
      setRefreshDone(false);
      setPullDistance(0);
    }
  }, [isRefreshing, visibleOvers, currentUser?.id, extraOvers]);

  const handleOversTouchStart = (e) => {
    if (isRefreshing || activeCommentOverId) {
      pullStartYRef.current = null;
      return;
    }
    const scroller = feedRef.current;
    const atFirstOver = activeIndex === 0 && (!scroller || scroller.scrollTop <= 4);
    if (!atFirstOver) {
      pullStartYRef.current = null;
      return;
    }
    const touch = e.touches?.[0];
    if (!touch || e.touches.length !== 1) return;
    pullStartYRef.current = touch.clientY;
    pullStartXRef.current = touch.clientX;
    pullDraggingRef.current = true;
    pullTriggeredHapticRef.current = false;
  };

  const handleOversTouchMove = (e) => {
    if (pullStartYRef.current === null || isRefreshing) return;
    const scroller = feedRef.current;
    if (activeIndex !== 0 || !scroller || scroller.scrollTop > 4) {
      pullStartYRef.current = null;
      pullDraggingRef.current = false;
      setPullDistance(0);
      return;
    }
    const touch = e.touches?.[0];
    if (!touch) return;
    const dy = touch.clientY - pullStartYRef.current;
    const dx = Math.abs(touch.clientX - (pullStartXRef.current || 0));
    if (dy <= 8 || dx > dy * 0.85) {
      if (dy <= 0) setPullDistance(0);
      return;
    }
    const damped = Math.min(84, Math.pow(dy - 8, 0.84));
    setPullDistance(damped);
    if (damped >= PULL_THRESHOLD && !pullTriggeredHapticRef.current) {
      pullTriggeredHapticRef.current = true;
      triggerLightHaptic();
    }
  };

  const handleOversTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    pullDraggingRef.current = false;
    if (pullDistance >= PULL_THRESHOLD) {
      triggerOversPullRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const ptrVisible = pullDistance > 0 || isRefreshing || refreshDone;
  const pullProgress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const arcCircumference = 2 * Math.PI * 12;
  const arcDashOffset =
    arcCircumference * (1 - (isRefreshing ? 0.72 : pullProgress));

  const oversSwipeHandlers = useHorizontalSwipe({
    disabled: Boolean(activeCommentOverId),
    onSwipeRight: () => {
      triggerLightHaptic();
      onSelectTab?.('home');
    },
  });

  return (
    <div className="overs-screen" {...oversSwipeHandlers}>
      {ptrVisible && (
        <div
          className={`feed-ptr-aurora ${isRefreshing ? 'is-refreshing' : ''}`}
          style={{
            height: `${Math.max(48, Math.round(pullDistance + 44))}px`,
            opacity: isRefreshing || refreshDone ? 1 : Math.min(0.95, pullProgress),
          }}
          aria-hidden="true"
        />
      )}

      {ptrVisible && (
        <div
          className={`feed-ptr-stage ${isRefreshing ? 'is-refreshing' : ''} ${
            refreshDone ? 'is-done' : ''
          } ${pullDistance >= PULL_THRESHOLD ? 'is-ready' : ''}`}
          style={{
            transform: `translate(-50%, ${Math.max(0, pullDistance * 0.45)}px)`,
            opacity: isRefreshing || refreshDone ? 1 : Math.min(1, pullProgress * 1.25),
          }}
          aria-live="polite"
          aria-label={isRefreshing ? 'Refreshing Overs' : 'Pull to refresh Overs'}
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
                <linearGradient id="oversPtrRingGrad" x1="0" y1="0" x2="32" y2="32">
                  <stop stopColor="#38BDF8" />
                  <stop offset="1" stopColor="#1A66FF" />
                </linearGradient>
              </defs>
              <circle cx="16" cy="16" r="12" stroke="rgba(96, 165, 250, 0.22)" strokeWidth="2.5" />
              {refreshDone ? (
                <path
                  className="feed-ptr-check"
                  d="M10.5 16.5L14.2 20.2L21.8 12.2"
                  stroke="#38BDF8"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : (
                <circle
                  cx="16"
                  cy="16"
                  r="12"
                  stroke="url(#oversPtrRingGrad)"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeDasharray={arcCircumference}
                  strokeDashoffset={arcDashOffset}
                  transform="rotate(-90 16 16)"
                />
              )}
            </svg>
          </div>
        </div>
      )}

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
      <div
        ref={feedRef}
        className="overs-feed"
        onTouchStart={handleOversTouchStart}
        onTouchMove={handleOversTouchMove}
        onTouchEnd={handleOversTouchEnd}
        onTouchCancel={handleOversTouchEnd}
        style={
          pullDistance > 0
            ? {
                transform: `translateY(${pullDistance}px)`,
                transition: pullDraggingRef.current
                  ? 'none'
                  : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : { transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' }
        }
      >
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
            const inDecoderWindow = idx >= activeIndex - 1 && idx <= activeIndex + 2;
            const preloadMode =
              idx >= activeIndex && idx <= activeIndex + 2 ? 'auto' : 'metadata';
            const resolvedVideoSrc = preloadedBlobUrls[item.id] || item.videoUrl;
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
                        src={resolvedVideoSrc}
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

      {/* Share Over to DM Sheet */}
      {shareOverItem && (
        <div
          className="overs-comments-backdrop"
          onClick={() => setShareOverItem(null)}
          role="presentation"
        >
          <div
            className="overs-comments-sheet overs-share-sheet"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Share Over"
          >
            <div className="sheet-handle" />
            <div className="overs-comments-header">
              <span>Share Over</span>
              <button
                type="button"
                className="overs-comments-close"
                onClick={() => setShareOverItem(null)}
              >
                Done
              </button>
            </div>

            <div className="overs-share-actions-bar">
              <button
                type="button"
                className="overs-share-action-pill"
                onClick={handleCopyShareLink}
              >
                🔗 Copy Link
              </button>
              <button
                type="button"
                className="overs-share-action-pill"
                onClick={handleNativeShare}
              >
                📤 Share Externally
              </button>
            </div>

            <input
              type="search"
              className="overs-share-search"
              placeholder="Search people in DM..."
              value={shareQuery}
              onChange={(e) => setShareQuery(e.target.value)}
            />

            <div className="overs-share-peers-list">
              {sharePeers
                .filter((p) => {
                  const q = shareQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    String(p.name || '').toLowerCase().includes(q) ||
                    String(p.username || '').toLowerCase().includes(q)
                  );
                })
                .slice(0, 20)
                .map((peer) => {
                  const sent = Boolean(shareSentIds[peer.id]);
                  const busy = shareBusyId === peer.id;
                  return (
                    <div key={peer.id} className="overs-share-peer-row">
                      <img
                        src={peer.avatar || avatarJacob}
                        alt={peer.name || 'User'}
                        className="overs-share-peer-avatar"
                      />
                      <div className="overs-share-peer-meta">
                        <strong>{peer.name || 'Handover Member'}</strong>
                        <span>{peer.username ? `@${peer.username}` : 'Direct Message'}</span>
                      </div>
                      <button
                        type="button"
                        className={`overs-share-send-btn ${sent ? 'is-sent' : ''}`}
                        disabled={sent || Boolean(shareBusyId)}
                        onClick={() => handleSendOverToDm(peer)}
                      >
                        {sent ? 'Sent ✓' : busy ? '...' : 'Send'}
                      </button>
                    </div>
                  );
                })}
              {sharePeers.length === 0 && (
                <p className="overs-comments-empty">
                  Start a DM chat first to send Overs directly to friends!
                </p>
              )}
            </div>
          </div>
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
