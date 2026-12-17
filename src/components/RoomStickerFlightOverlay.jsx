import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getRoomStickerById } from '../data/roomStickers';

function FlyingStickerNode({ item, onDone }) {
  const elRef = useRef(null);

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return undefined;

    const fx = Math.round(item.fromX);
    const fy = Math.round(item.fromY);
    const tx = Math.round(item.toX);
    const ty = Math.round(item.toY);
    const mx = Math.round((fx + tx) * 0.5);
    const my = Math.round((fy + ty) * 0.5 - 42);

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onDone?.(item.id);
    };

    if (typeof el.animate === 'function') {
      const anim = el.animate(
        [
          {
            transform: `translate3d(${fx}px, ${fy}px, 0) scale(0.48) rotate(-10deg)`,
            opacity: 0.92,
          },
          {
            transform: `translate3d(${mx}px, ${my}px, 0) scale(1.24) rotate(7deg)`,
            opacity: 1,
            offset: 0.46,
          },
          {
            transform: `translate3d(${tx}px, ${ty}px, 0) scale(1.06) rotate(-3deg)`,
            opacity: 1,
            offset: 0.86,
          },
          {
            transform: `translate3d(${tx}px, ${ty}px, 0) scale(0.84) rotate(0deg)`,
            opacity: 0,
          },
        ],
        {
          duration: 680,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        }
      );
      anim.onfinish = finish;
      anim.oncancel = finish;
      const safetyTimer = setTimeout(finish, 760);
      return () => {
        clearTimeout(safetyTimer);
        anim.cancel();
      };
    }

    el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    const fallbackTimer = setTimeout(finish, 680);
    return () => clearTimeout(fallbackTimer);
  }, [item.id, item.fromX, item.fromY, item.toX, item.toY, onDone]);

  return (
    <div ref={elRef} className="cr-flying-sticker-node">
      <img
        src={item.url}
        alt=""
        width={64}
        height={64}
        decoding="async"
        className="cr-flying-sticker-img"
      />
    </div>
  );
}

const RoomStickerFlightOverlay = memo(function RoomStickerFlightOverlay({
  roomId,
  reactions,
  crScreenRef,
  participantTileRefs,
}) {
  const seenIdsRef = useRef(new Set());
  const [flights, setFlights] = useState([]);

  useEffect(() => {
    setFlights([]);
    seenIdsRef.current.clear();
  }, [roomId]);

  useEffect(() => {
    if (!Array.isArray(reactions) || reactions.length === 0) return undefined;

    const unseen = [];
    for (const r of reactions) {
      if (r?.kind !== 'sticker' || !r.id || seenIdsRef.current.has(r.id)) continue;
      seenIdsRef.current.add(r.id);
      unseen.push(r);
    }
    if (unseen.length === 0) return undefined;

    const rafId = requestAnimationFrame(() => {
      const screenEl = crScreenRef?.current;
      const screenRect = screenEl?.getBoundingClientRect?.();
      if (!screenRect || screenRect.width <= 0 || screenRect.height <= 0) return;

      const launched = [];
      for (const r of unseen) {
        const meta = getRoomStickerById(r.stickerId);
        if (meta?.isBigGift || r.isBigGift) continue;
        const resolvedUrl = meta?.url || r.stickerUrl;
        if (!resolvedUrl) continue;

        const senderRect = r.userId
          ? participantTileRefs?.current?.[r.userId]?.getBoundingClientRect?.()
          : null;
        const targetRect = r.targetUserId
          ? participantTileRefs?.current?.[r.targetUserId]?.getBoundingClientRect?.()
          : null;

        launched.push({
          id: r.id,
          url: resolvedUrl,
          fromX: senderRect
            ? senderRect.left - screenRect.left + senderRect.width / 2
            : screenRect.width * 0.5,
          fromY: senderRect
            ? senderRect.top - screenRect.top + senderRect.height / 2
            : screenRect.height - 64,
          toX: targetRect
            ? targetRect.left - screenRect.left + targetRect.width / 2
            : screenRect.width * 0.5,
          toY: targetRect
            ? targetRect.top - screenRect.top + targetRect.height * 0.42
            : screenRect.height * 0.34,
        });
      }

      if (launched.length > 0) {
        setFlights((prev) => [...prev.slice(-6), ...launched]);
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [reactions, crScreenRef, participantTileRefs]);

  const handleDone = useRef((doneId) => {
    setFlights((prev) => prev.filter((item) => item.id !== doneId));
  }).current;

  if (flights.length === 0) return null;

  return (
    <div className="cr-sticker-flight-layer" aria-hidden="true">
      {flights.map((item) => (
        <FlyingStickerNode key={`fly-${item.id}`} item={item} onDone={handleDone} />
      ))}
    </div>
  );
});

export default RoomStickerFlightOverlay;
