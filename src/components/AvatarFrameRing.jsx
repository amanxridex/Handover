import React, { useId } from 'react';
import { getAvatarFrameById } from '../data/avatarFramesCatalog';

const EQ_BARS = Array.from({ length: 24 }, (_, idx) => {
  const angleDeg = idx * (360 / 24);
  const rad = (angleDeg * Math.PI) / 180;
  const rInner = 46;
  const barLen = 5 + ((idx * 7) % 5) * 1.4;
  return {
    idx,
    x1: 60 + Math.cos(rad) * rInner,
    y1: 60 + Math.sin(rad) * rInner,
    x2: 60 + Math.cos(rad) * (rInner + barLen),
    y2: 60 + Math.sin(rad) * (rInner + barLen),
    color: idx % 3 === 0 ? '#22c55e' : idx % 3 === 1 ? '#38bdf8' : '#a855f7',
    delay: `${(idx % 6) * 0.14}s`,
  };
});

export function AvatarFrameOverlay({ frameId, compact = false }) {
  const uid = useId().replace(/:/g, '');
  const frame = getAvatarFrameById(frameId);
  if (!frame) return null;

  const [c1, c2, c3] = frame.colors;
  const gradId = `hgf_${frame.id}_${uid}`;

  return (
    <span
      className={`avframe-overlay avframe-${frame.id}${compact ? ' is-compact' : ''}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 120 120" className="avframe-svg" fill="none">
        <defs>
          <linearGradient id={`${gradId}_a`} x1="10" y1="10" x2="110" y2="110" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={c1} />
            <stop offset="50%" stopColor={c2} />
            <stop offset="100%" stopColor={c3} />
          </linearGradient>
          <linearGradient id={`${gradId}_b`} x1="110" y1="10" x2="10" y2="110" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={c3} />
            <stop offset="50%" stopColor="#ffffff" />
            <stop offset="100%" stopColor={c1} />
          </linearGradient>
        </defs>

        {frame.id === 'audio_equalizer' ? (
          <g className="avframe-spin-slow">
            <circle cx="60" cy="60" r="45" stroke={`url(#${gradId}_a)`} strokeWidth="2.4" opacity="0.65" />
            {EQ_BARS.map((b) => (
              <line
                key={b.idx}
                x1={b.x1}
                y1={b.y1}
                x2={b.x2}
                y2={b.y2}
                stroke={b.color}
                strokeWidth="3.1"
                strokeLinecap="round"
                className="avframe-flash-seg"
                style={{ animationDelay: b.delay }}
              />
            ))}
          </g>
        ) : frame.id === 'cyber_circuit' || frame.id === 'neon_glitch' ? (
          <>
            <g className="avframe-spin-slow">
              <circle
                cx="60"
                cy="60"
                r="49"
                stroke={`url(#${gradId}_a)`}
                strokeWidth="4.4"
                strokeDasharray="34 14 14 14"
                strokeLinecap="round"
              />
              <circle cx="60" cy="11" r="3.4" fill="#ffffff" className="avframe-flash-node" />
              <circle cx="109" cy="60" r="3.4" fill={c1} className="avframe-flash-node" />
              <circle cx="60" cy="109" r="3.4" fill="#ffffff" className="avframe-flash-node" />
              <circle cx="11" cy="60" r="3.4" fill={c2} className="avframe-flash-node" />
            </g>
            <g className="avframe-spin-reverse">
              <circle
                cx="60"
                cy="60"
                r="53.5"
                stroke={c3}
                strokeWidth="2.5"
                strokeDasharray="22 24"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
            </g>
          </>
        ) : frame.id === 'lightning_surge' ? (
          <>
            <g className="avframe-spin-slow">
              <circle cx="60" cy="60" r="48" stroke={`url(#${gradId}_a)`} strokeWidth="4.2" />
              <path
                d="M16 36 L22 44 L15 51 L23 59"
                stroke="#fef08a"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="avframe-flash-seg"
              />
              <path
                d="M104 38 L98 46 L105 53 L97 62"
                stroke="#38bdf8"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="avframe-flash-seg"
              />
              <path
                d="M42 104 L51 98 L58 106 L67 99"
                stroke="#fef08a"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="avframe-flash-seg"
              />
            </g>
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="#ffffff"
              strokeWidth="2"
              strokeDasharray="12 20"
              className="avframe-spin-reverse avframe-flash-ring"
            />
          </>
        ) : frame.id === 'golden_laurel' || frame.id === 'dragon_inferno' ? (
          <>
            <g className="avframe-spin-slow">
              <circle cx="60" cy="60" r="48" stroke={`url(#${gradId}_a)`} strokeWidth="4.8" />
              <circle
                cx="60"
                cy="60"
                r="52.5"
                stroke={`url(#${gradId}_b)`}
                strokeWidth="2.4"
                strokeDasharray="18 10 8 10"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
            </g>
            {/* Symmetrical Game Wing / Laurel Arcs Left & Right */}
            <path
              d="M18 82 C10 68, 10 50, 18 36"
              stroke={c1}
              strokeWidth="3.6"
              strokeLinecap="round"
              className="avframe-flash-seg"
            />
            <path
              d="M102 82 C110 68, 110 50, 102 36"
              stroke={c1}
              strokeWidth="3.6"
              strokeLinecap="round"
              className="avframe-flash-seg"
            />
            <circle cx="22" cy="24" r="3" fill="#ffffff" className="avframe-flash-node" />
            <circle cx="98" cy="24" r="3" fill="#ffffff" className="avframe-flash-node" />
          </>
        ) : (
          /* Prism Halo, Solar Flare, Galaxy Vortex, Void Eclipse */
          <>
            <g className="avframe-spin-slow">
              <circle cx="60" cy="60" r="48" stroke={`url(#${gradId}_a)`} strokeWidth="4.6" />
              <circle cx="60" cy="12" r="3.6" fill="#ffffff" className="avframe-flash-node" />
              <circle cx="108" cy="60" r="3.2" fill={c2} className="avframe-flash-node" />
              <circle cx="60" cy="108" r="3.6" fill="#ffffff" className="avframe-flash-node" />
              <circle cx="12" cy="60" r="3.2" fill={c3} className="avframe-flash-node" />
            </g>
            <g className="avframe-spin-reverse">
              <circle
                cx="60"
                cy="60"
                r="52.5"
                stroke={`url(#${gradId}_b)`}
                strokeWidth="2.4"
                strokeDasharray="24 14 8 14"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
            </g>
          </>
        )}
      </svg>

      {!compact && frame.crestSticker && (
        <img
          src={frame.crestSticker}
          alt=""
          className="avframe-crest-sticker"
          loading="lazy"
          decoding="async"
        />
      )}
    </span>
  );
}

export function FramedCircleAvatar({
  src,
  alt = 'Avatar',
  frameId = '',
  size = 68,
  compact = false,
  className = '',
  imgClassName = '',
  children = null,
}) {
  return (
    <div
      className={`avframe-avatar-host${frameId ? ' has-frame' : ''} ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt={alt}
        className={`avframe-circle-img ${imgClassName}`.trim()}
      />
      <AvatarFrameOverlay frameId={frameId} compact={compact || size < 46} />
      {children}
    </div>
  );
}
