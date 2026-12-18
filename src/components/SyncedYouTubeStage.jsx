import React, { useEffect, useRef, useState } from 'react';

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady();
      resolve(window.YT);
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

export default function SyncedYouTubeStage({
  video,
  isMod,
  onOpenSearch,
  onClose,
  onBroadcastSync,
}) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const readyRef = useRef(false);
  const isModRef = useRef(isMod);
  isModRef.current = isMod;
  const videoRef = useRef(video);
  videoRef.current = video;
  const onBroadcastRef = useRef(onBroadcastSync);
  onBroadcastRef.current = onBroadcastSync;

  const lastSentTimeRef = useRef(0);
  const lastSentPlayingRef = useRef(true);
  const [localPlaying, setLocalPlaying] = useState(video?.isPlaying !== false);
  const [mutedForAutoplay, setMutedForAutoplay] = useState(false);

  const computeExpectedTime = (v) => {
    if (!v) return 0;
    const base = Number(v.currentTime) || 0;
    if (v.isPlaying === false) return Math.max(0, base);
    const updatedAt = Number(v.updatedAt) || Date.now();
    const elapsed = Math.max(0, (Date.now() - updatedAt) / 1000);
    return Math.max(0, base + elapsed);
  };

  const emitModState = (playingOverride = null, timeOverride = null) => {
    if (!isModRef.current || !readyRef.current || !playerRef.current) return;
    const p = playerRef.current;
    const curTime =
      timeOverride !== null
        ? Math.max(0, Number(timeOverride) || 0)
        : Math.max(0, Number(p.getCurrentTime?.() || 0));
    const st = p.getPlayerState?.();
    const playing =
      playingOverride !== null
        ? Boolean(playingOverride)
        : st === window.YT?.PlayerState?.PAUSED || st === window.YT?.PlayerState?.ENDED
          ? false
          : true;
    lastSentTimeRef.current = curTime;
    lastSentPlayingRef.current = playing;
    setLocalPlaying(playing);
    onBroadcastRef.current?.({
      videoId: videoRef.current.videoId,
      title: videoRef.current.title || 'YouTube',
      isPlaying: playing,
      currentTime: curTime,
      updatedAt: Date.now(),
    });
  };

  // Initialize / switch video via YT.Player
  useEffect(() => {
    if (!video?.videoId || !containerRef.current) return undefined;
    let cancelled = false;
    readyRef.current = false;

    const mountPlayer = async () => {
      const YT = await loadYouTubeIframeApi();
      if (cancelled || !containerRef.current) return;

      if (playerRef.current && typeof playerRef.current.loadVideoById === 'function') {
        const startSec = computeExpectedTime(videoRef.current);
        readyRef.current = true;
        playerRef.current.loadVideoById({
          videoId: video.videoId,
          startSeconds: startSec,
        });
        if (videoRef.current.isPlaying === false) {
          setTimeout(() => {
            playerRef.current?.pauseVideo?.();
          }, 350);
        }
        return;
      }

      containerRef.current.innerHTML = '';
      const hostEl = document.createElement('div');
      containerRef.current.appendChild(hostEl);

      const startSec = Math.floor(computeExpectedTime(videoRef.current));
      playerRef.current = new YT.Player(hostEl, {
        videoId: video.videoId,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
          controls: isModRef.current ? 1 : 0,
          disablekb: isModRef.current ? 0 : 1,
          start: startSec,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            readyRef.current = true;
            const targetSec = computeExpectedTime(videoRef.current);
            if (targetSec > 1) {
              e.target.seekTo(targetSec, true);
            }
            try {
              e.target.unMute?.();
              e.target.setVolume?.(100);
            } catch {
              // Ignore
            }
            if (videoRef.current.isPlaying === false) {
              e.target.pauseVideo();
              setLocalPlaying(false);
            } else {
              e.target.playVideo();
              setLocalPlaying(true);
              setMutedForAutoplay(false);
              // Only fall back to muted autoplay if truly blocked after 2.2s
              setTimeout(() => {
                if (cancelled) return;
                const st = e.target.getPlayerState?.();
                const isActuallyPlayingOrLoading =
                  st === window.YT?.PlayerState?.PLAYING ||
                  st === window.YT?.PlayerState?.BUFFERING;
                if (!isActuallyPlayingOrLoading) {
                  e.target.mute?.();
                  e.target.playVideo?.();
                  setMutedForAutoplay(true);
                } else {
                  setMutedForAutoplay(Boolean(e.target.isMuted?.()));
                }
              }, 2200);
            }
          },
          onStateChange: (e) => {
            if (cancelled) return;
            const st = e.data;
            if (st === window.YT?.PlayerState?.PLAYING) {
              setMutedForAutoplay(Boolean(e.target.isMuted?.()));
            }
            if (!isModRef.current) return;
            if (st === window.YT?.PlayerState?.PLAYING) {
              emitModState(true);
            } else if (st === window.YT?.PlayerState?.PAUSED) {
              emitModState(false);
            }
          },
        },
      });
    };

    mountPlayer().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [video?.videoId]);

  // Destroy player on unmount
  useEffect(() => {
    return () => {
      try {
        playerRef.current?.destroy?.();
      } catch {
        // Ignore
      }
      playerRef.current = null;
      readyRef.current = false;
    };
  }, []);

  // Host/Admin: poll for manual timeline scrubs/skips every 1s & broadcast immediately
  useEffect(() => {
    if (!isMod || !video?.videoId) return undefined;
    const timer = setInterval(() => {
      if (!readyRef.current || !playerRef.current) return;
      const p = playerRef.current;
      const curTime = Number(p.getCurrentTime?.() || 0);
      const st = p.getPlayerState?.();
      const isPlayingNow = st === window.YT?.PlayerState?.PLAYING;
      const expectedPrev = lastSentPlayingRef.current
        ? lastSentTimeRef.current + 1.0
        : lastSentTimeRef.current;
      if (
        Math.abs(curTime - expectedPrev) > 2.2 ||
        isPlayingNow !== lastSentPlayingRef.current
      ) {
        if (st === window.YT?.PlayerState?.PLAYING || st === window.YT?.PlayerState?.PAUSED) {
          emitModState(isPlayingNow, curTime);
        }
      } else if (isPlayingNow) {
        lastSentTimeRef.current = curTime;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isMod, video?.videoId]);

  // Listener: apply incoming play/pause/seek state from Host/Admin
  useEffect(() => {
    if (isMod || !readyRef.current || !playerRef.current || !video?.videoId) return;
    const p = playerRef.current;
    const targetSec = computeExpectedTime(video);
    const curSec = Number(p.getCurrentTime?.() || 0);
    const shouldPlay = video.isPlaying !== false;
    setLocalPlaying(shouldPlay);

    if (!shouldPlay) {
      if (Math.abs(curSec - targetSec) > 0.8) {
        p.seekTo?.(targetSec, true);
      }
      p.pauseVideo?.();
    } else {
      if (Math.abs(curSec - targetSec) > 1.8) {
        p.seekTo?.(targetSec, true);
      }
      const st = p.getPlayerState?.();
      if (st !== window.YT?.PlayerState?.PLAYING && st !== window.YT?.PlayerState?.BUFFERING) {
        p.playVideo?.();
      }
    }
  }, [isMod, video?.videoId, video?.isPlaying, video?.currentTime, video?.updatedAt]);

  const handleModSeekBy = (deltaSec) => {
    if (!isMod || !readyRef.current || !playerRef.current) return;
    const cur = Number(playerRef.current.getCurrentTime?.() || 0);
    const next = Math.max(0, cur + deltaSec);
    playerRef.current.seekTo?.(next, true);
    emitModState(localPlaying, next);
  };

  const handleModTogglePlay = () => {
    if (!isMod || !readyRef.current || !playerRef.current) return;
    if (localPlaying) {
      playerRef.current.pauseVideo?.();
      emitModState(false);
    } else {
      playerRef.current.playVideo?.();
      emitModState(true);
    }
  };

  if (!video?.videoId) return null;

  return (
    <div className="cr-yt-docked-stage" role="region" aria-label="Room YouTube Video">
      <div className="cr-yt-docked-head">
        <div className="cr-yt-docked-title-wrap">
          <span className="cr-yt-mini-badge">▶ YT</span>
          <span className="cr-yt-mini-title">{video.title || 'Playing YouTube'}</span>
        </div>
        <div className="cr-yt-docked-actions">
          {mutedForAutoplay && (
            <button
              type="button"
              className="cr-yt-docked-btn"
              onClick={() => {
                playerRef.current?.unMute?.();
                playerRef.current?.playVideo?.();
                setMutedForAutoplay(false);
              }}
            >
              🔊 Unmute
            </button>
          )}
          {isMod ? (
            <>
              <button
                type="button"
                className="cr-yt-docked-btn"
                onClick={onOpenSearch}
              >
                Change
              </button>
              <button
                type="button"
                className="cr-yt-docked-close"
                onClick={onClose}
                aria-label="Close YouTube for everyone"
                title="Close YouTube for everyone"
              >
                ✕
              </button>
            </>
          ) : (
            <span className="cr-yt-live-sync-pill">
              {localPlaying ? '● LIVE' : '❚❚ PAUSED'}
            </span>
          )}
        </div>
      </div>

      <div className="cr-yt-iframe-shell" style={{ position: 'relative' }}>
        <div ref={containerRef} className="cr-yt-iframe" />
        {!isMod && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 4,
              background: 'transparent',
            }}
          />
        )}
        {mutedForAutoplay && (
          <button
            type="button"
            onClick={() => {
              playerRef.current?.unMute?.();
              playerRef.current?.setVolume?.(100);
              playerRef.current?.playVideo?.();
              setMutedForAutoplay(false);
            }}
            style={{
              position: 'absolute',
              left: '50%',
              bottom: 12,
              transform: 'translateX(-50%)',
              zIndex: 8,
              border: '1px solid rgba(255, 255, 255, 0.35)',
              background: 'rgba(15, 23, 42, 0.92)',
              color: '#ffffff',
              borderRadius: 9999,
              padding: '7px 14px',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 6px 18px rgba(0, 0, 0, 0.5)',
            }}
          >
            🔊 Tap to Enable Sound
          </button>
        )}
      </div>

      {isMod && (
        <div className="cr-yt-mod-controls">
          <button type="button" className="cr-yt-mod-btn" onClick={() => handleModSeekBy(-60)}>
            -1m
          </button>
          <button type="button" className="cr-yt-mod-btn" onClick={() => handleModSeekBy(-10)}>
            -10s
          </button>
          <button
            type="button"
            className="cr-yt-mod-btn is-primary"
            onClick={handleModTogglePlay}
          >
            {localPlaying ? '❚❚ Pause' : '▶ Play'}
          </button>
          <button type="button" className="cr-yt-mod-btn" onClick={() => handleModSeekBy(10)}>
            +10s
          </button>
          <button type="button" className="cr-yt-mod-btn" onClick={() => handleModSeekBy(60)}>
            +1m
          </button>
          <button type="button" className="cr-yt-mod-btn" onClick={() => handleModSeekBy(300)}>
            +5m
          </button>
        </div>
      )}
    </div>
  );
}
