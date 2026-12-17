import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { formatDiamondCount, getRoomStickerById } from '../data/roomStickers';

const CONFETTI_SLOTS = [
  { left: '8%', delay: '0s', dur: '2.9s', size: 18 },
  { left: '16%', delay: '0.35s', dur: '3.4s', size: 22 },
  { left: '25%', delay: '0.12s', dur: '2.7s', size: 16 },
  { left: '34%', delay: '0.58s', dur: '3.2s', size: 20 },
  { left: '43%', delay: '0.2s', dur: '2.8s', size: 18 },
  { left: '53%', delay: '0.44s', dur: '3.5s', size: 22 },
  { left: '62%', delay: '0.08s', dur: '2.6s', size: 17 },
  { left: '72%', delay: '0.5s', dur: '3.1s', size: 21 },
  { left: '81%', delay: '0.26s', dur: '2.9s', size: 18 },
  { left: '90%', delay: '0.62s', dur: '3.3s', size: 20 },
  { left: '12%', delay: '0.82s', dur: '3.0s', size: 15 },
  { left: '86%', delay: '0.76s', dur: '2.8s', size: 17 },
];

const SHOWCASE_DURATION_MS = 4200;

const FullRoomGiftOverlay = memo(function FullRoomGiftOverlay({
  roomId,
  reactions,
  participants = [],
}) {
  const seenIdsRef = useRef(new Set());
  const [queue, setQueue] = useState([]);
  const [activeGift, setActiveGift] = useState(null);

  useEffect(() => {
    seenIdsRef.current.clear();
    setQueue([]);
    setActiveGift(null);
  }, [roomId]);

  useEffect(() => {
    if (!Array.isArray(reactions) || reactions.length === 0) return;
    const incoming = [];
    for (const r of reactions) {
      if (r?.kind !== 'sticker' || !r.id || seenIdsRef.current.has(r.id)) continue;
      const meta = getRoomStickerById(r.stickerId);
      if (!meta?.isBigGift && !r.isBigGift) continue;
      seenIdsRef.current.add(r.id);
      incoming.push({
        id: r.id,
        stickerId: r.stickerId,
        label: meta?.label || r.stickerLabel || 'Grand Gift',
        headline: meta?.headline || 'Lit Up the Room!',
        url: meta?.url || r.stickerUrl,
        cost: Number(r.cost || meta?.cost || 500),
        glowColor: meta?.glowColor || '#ff4d8d',
        glowSecondary: meta?.glowSecondary || '#fde047',
        tier: meta?.tier || 'big-love',
        particleGlyphs: meta?.particleGlyphs || ['✨', '💎', '🌟', '❤️'],
        senderUsername: r.username || 'member',
        senderUserId: r.userId || '',
        targetUserId: r.targetUserId || '',
        targetUsername: r.targetUsername || '',
      });
    }
    if (incoming.length > 0) {
      setQueue((prev) => [...prev.slice(-4), ...incoming]);
    }
  }, [reactions]);

  useEffect(() => {
    if (activeGift || queue.length === 0) return undefined;
    const [next, ...rest] = queue;
    setQueue(rest);
    setActiveGift(next);
    return undefined;
  }, [activeGift, queue]);

  useEffect(() => {
    if (!activeGift) return undefined;
    const timer = setTimeout(() => {
      setActiveGift(null);
    }, SHOWCASE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [activeGift]);

  const avatarLookup = useMemo(() => {
    const map = new Map();
    if (Array.isArray(participants)) {
      for (const p of participants) {
        if (p?.user_id && p.avatar) {
          map.set(p.user_id, p.avatar);
        }
      }
    }
    return map;
  }, [participants]);

  if (!activeGift) return null;

  const senderAvatar = avatarLookup.get(activeGift.senderUserId) || '';
  const targetAvatar = avatarLookup.get(activeGift.targetUserId) || '';

  return (
    <div
      key={activeGift.id}
      className={`cr-fg-overlay ${activeGift.tier}`}
      style={{
        '--gift-c1': activeGift.glowColor,
        '--gift-c2': activeGift.glowSecondary,
      }}
      aria-live="polite"
      aria-atomic="true"
    >
      {/* Full-chat-room ambient color wash & pulsing border glow */}
      <div className="cr-fg-room-bloom" aria-hidden="true" />
      <div className="cr-fg-edge-glow" aria-hidden="true" />
      <div className="cr-fg-rays" aria-hidden="true" />

      {/* Raining glowing celebration glyphs across the full room */}
      <div className="cr-fg-confetti" aria-hidden="true">
        {CONFETTI_SLOTS.map((slot, idx) => (
          <span
            key={idx}
            className="cr-fg-particle"
            style={{
              left: slot.left,
              fontSize: `${slot.size}px`,
              animationDelay: slot.delay,
              animationDuration: slot.dur,
            }}
          >
            {activeGift.particleGlyphs[idx % activeGift.particleGlyphs.length]}
          </span>
        ))}
      </div>

      {/* Giant Centered Transparent Sticker Showcase */}
      <div className="cr-fg-stage">
        <div className="cr-fg-ring is-r1" aria-hidden="true" />
        <div className="cr-fg-ring is-r2" aria-hidden="true" />
        <div className="cr-fg-backlight" aria-hidden="true" />
        <img
          src={activeGift.url}
          alt={activeGift.label}
          className="cr-fg-artwork"
          decoding="async"
        />

        {/* Recipient & Sender Luxury Announcement Banner */}
        <div className="cr-fg-banner">
          <div className="cr-fg-banner-top">
            {senderAvatar ? (
              <img src={senderAvatar} alt="" className="cr-fg-avatar" />
            ) : (
              <span className="cr-fg-avatar-fallback">
                {(activeGift.senderUsername || 'U').slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="cr-fg-user">@{activeGift.senderUsername}</span>
            <span className="cr-fg-action">
              {activeGift.targetUsername ? '→' : '·'}
            </span>
            {activeGift.targetUsername ? (
              <>
                {targetAvatar ? (
                  <img src={targetAvatar} alt="" className="cr-fg-avatar" />
                ) : (
                  <span className="cr-fg-avatar-fallback">
                    {activeGift.targetUsername.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="cr-fg-user">@{activeGift.targetUsername}</span>
              </>
            ) : (
              <span className="cr-fg-room-tag">Full Room</span>
            )}
          </div>
          <div className="cr-fg-banner-sub">
            <span className="cr-fg-gift-title">
              {activeGift.label} · {activeGift.headline}
            </span>
            <span className="cr-fg-diamond-pill">
              💎 {formatDiamondCount(activeGift.cost)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});

export default FullRoomGiftOverlay;
