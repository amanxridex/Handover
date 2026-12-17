import React, { useId } from 'react';
import { getAvatarFrameById } from '../data/avatarFramesCatalog';

const EQ_BARS = Array.from({ length: 24 }, (_, idx) => {
  const angleDeg = idx * (360 / 24);
  const rad = (angleDeg * Math.PI) / 180;
  const rInner = 45.5;
  const barLen = 5.5 + ((idx * 7) % 5) * 1.5;
  return {
    idx,
    x1: 60 + Math.cos(rad) * rInner,
    y1: 60 + Math.sin(rad) * rInner,
    x2: 60 + Math.cos(rad) * (rInner + barLen),
    y2: 60 + Math.sin(rad) * (rInner + barLen),
    color: idx % 3 === 0 ? '#22c55e' : idx % 3 === 1 ? '#38bdf8' : '#e879f9',
    delay: `${(idx % 6) * 0.12}s`,
  };
});

const SOLAR_SPIKES = Array.from({ length: 12 }, (_, idx) => {
  const angle = idx * 30;
  return { idx, angle };
});

function DiamondStar({ cx, cy, r = 4.2, fill = '#ffffff', delay = '0s' }) {
  const d = `M ${cx} ${cy - r} L ${cx + r * 0.34} ${cy - r * 0.34} L ${cx + r} ${cy} L ${cx + r * 0.34} ${cy + r * 0.34} L ${cx} ${cy + r} L ${cx - r * 0.34} ${cy + r * 0.34} L ${cx - r} ${cy} L ${cx - r * 0.34} ${cy - r * 0.34} Z`;
  return (
    <path
      d={d}
      fill={fill}
      className="avframe-flash-node"
      style={{ animationDelay: delay }}
    />
  );
}

export function AvatarFrameOverlay({ frameId, compact = false }) {
  const uid = useId().replace(/:/g, '');
  const frame = getAvatarFrameById(frameId);
  if (!frame) return null;

  if (frame.svgUrl) {
    return (
      <span
        className={`avframe-overlay avframe-custom-svg${compact ? ' is-compact' : ''}`}
        aria-hidden="true"
      >
        <img
          src={frame.svgUrl}
          alt=""
          className="avframe-custom-svg-img"
        />
      </span>
    );
  }

  const [c1, c2, c3] = frame.colors;
  const gradId = `hgf_${frame.id}_${uid}`;

  return (
    <span
      className={`avframe-overlay avframe-${frame.id}${compact ? ' is-compact' : ''}`}
      style={{
        '--avf-c1': c1,
        '--avf-c2': c2,
        '--avf-c3': c3,
      }}
      aria-hidden="true"
    >
      {/* Ambient pulsing halo rim */}
      <span className="avframe-aura-glow" />

      <svg viewBox="0 0 120 120" className="avframe-svg" fill="none">
        <defs>
          <linearGradient id={`${gradId}_a`} x1="8" y1="8" x2="112" y2="112" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={c1} />
            <stop offset="50%" stopColor={c2} />
            <stop offset="100%" stopColor={c3} />
          </linearGradient>
          <linearGradient id={`${gradId}_b`} x1="112" y1="8" x2="8" y2="112" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={c3} />
            <stop offset="50%" stopColor="#ffffff" />
            <stop offset="100%" stopColor={c1} />
          </linearGradient>
          <filter id={`${gradId}_glow`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {frame.id === 'audio_equalizer' ? (
          <>
            <circle cx="60" cy="60" r="45" stroke={`url(#${gradId}_a)`} strokeWidth="2.8" opacity="0.85" />
            <circle cx="60" cy="60" r="55" stroke={`url(#${gradId}_b)`} strokeWidth="1.6" strokeDasharray="8 12" className="avframe-spin-reverse avframe-flash-ring" />
            <g className="avframe-spin-slow">
              {EQ_BARS.map((b) => (
                <line
                  key={b.idx}
                  x1={b.x1}
                  y1={b.y1}
                  x2={b.x2}
                  y2={b.y2}
                  stroke={b.color}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  className="avframe-flash-seg"
                  style={{ animationDelay: b.delay }}
                />
              ))}
            </g>
          </>
        ) : frame.id === 'cyber_circuit' || frame.id === 'neon_glitch' ? (
          <>
            <g className="avframe-spin-slow" filter={compact ? undefined : `url(#${gradId}_glow)`}>
              <circle
                cx="60"
                cy="60"
                r="47.5"
                stroke={`url(#${gradId}_a)`}
                strokeWidth="4.6"
                strokeDasharray="30 10 12 10"
                strokeLinecap="round"
              />
              <DiamondStar cx={60} cy={12} r={4.6} fill="#ffffff" delay="0s" />
              <DiamondStar cx={108} cy={60} r={4.2} fill={c1} delay="0.3s" />
              <DiamondStar cx={60} cy={108} r={4.6} fill="#ffffff" delay="0.6s" />
              <DiamondStar cx={12} cy={60} r={4.2} fill={c2} delay="0.9s" />
            </g>
            <g className="avframe-spin-reverse">
              <circle
                cx="60"
                cy="60"
                r="53.5"
                stroke={`url(#${gradId}_b)`}
                strokeWidth="2.6"
                strokeDasharray="20 18 6 18"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
            </g>
            {/* Corner HUD Targeting Brackets */}
            <path d="M16 30 L16 16 L30 16" stroke={c1} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
            <path d="M104 30 L104 16 L90 16" stroke={c2} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
            <path d="M16 90 L16 104 L30 104" stroke={c2} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
            <path d="M104 90 L104 104 L90 104" stroke={c1} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
          </>
        ) : frame.id === 'lightning_surge' ? (
          <>
            <g className="avframe-spin-slow" filter={compact ? undefined : `url(#${gradId}_glow)`}>
              <circle cx="60" cy="60" r="47.5" stroke={`url(#${gradId}_a)`} strokeWidth="4.5" />
              <path d="M14 34 L23 43 L14 51 L24 60" stroke="#fef08a" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
              <path d="M106 36 L97 45 L106 53 L96 62" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
              <path d="M40 105 L50 97 L58 106 L68 98" stroke="#fef08a" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
              <path d="M42 15 L51 22 L60 13 L68 21" stroke="#38bdf8" strokeWidth="3.0" strokeLinecap="round" strokeLinejoin="round" className="avframe-flash-seg" />
            </g>
            <circle
              cx="60"
              cy="60"
              r="53.5"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeDasharray="10 16"
              className="avframe-spin-reverse avframe-flash-ring"
            />
          </>
        ) : frame.id === 'solar_flare' ? (
          <>
            <g className="avframe-spin-slow" filter={compact ? undefined : `url(#${gradId}_glow)`}>
              <circle cx="60" cy="60" r="47.5" stroke={`url(#${gradId}_a)`} strokeWidth="5.0" />
              {SOLAR_SPIKES.map((sp) => (
                <path
                  key={sp.idx}
                  d="M57 12 L60 3.5 L63 12 Z"
                  fill={sp.idx % 2 === 0 ? '#fde047' : '#fb923c'}
                  transform={`rotate(${sp.angle} 60 60)`}
                  className="avframe-flash-seg"
                  style={{ animationDelay: `${(sp.idx % 4) * 0.18}s` }}
                />
              ))}
            </g>
            <circle cx="60" cy="60" r="53" stroke={`url(#${gradId}_b)`} strokeWidth="2.2" strokeDasharray="18 14" className="avframe-spin-reverse avframe-flash-ring" />
          </>
        ) : frame.id === 'golden_laurel' || frame.id === 'dragon_inferno' ? (
          <>
            <g className="avframe-spin-slow" filter={compact ? undefined : `url(#${gradId}_glow)`}>
              <circle cx="60" cy="60" r="47.5" stroke={`url(#${gradId}_a)`} strokeWidth="5.2" />
              <circle
                cx="60"
                cy="60"
                r="53"
                stroke={`url(#${gradId}_b)`}
                strokeWidth="2.6"
                strokeDasharray="16 8 6 8"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
            </g>
            {/* Layered Royal Wings / Dragon Horns Framing Avatar */}
            <path
              d="M17 85 C7 69, 7 47, 18 32 C14 48, 15 68, 22 81 Z"
              fill={`url(#${gradId}_a)`}
              className="avframe-flash-seg"
            />
            <path
              d="M103 85 C113 69, 113 47, 102 32 C106 48, 105 68, 98 81 Z"
              fill={`url(#${gradId}_a)`}
              className="avframe-flash-seg"
            />
            <path
              d="M12 72 C4 60, 5 44, 14 33"
              stroke={c2}
              strokeWidth="2.4"
              strokeLinecap="round"
              className="avframe-flash-seg"
            />
            <path
              d="M108 72 C116 60, 115 44, 106 33"
              stroke={c2}
              strokeWidth="2.4"
              strokeLinecap="round"
              className="avframe-flash-seg"
            />
            <DiamondStar cx={21} cy={22} r={4.8} fill="#ffffff" delay="0s" />
            <DiamondStar cx={99} cy={22} r={4.8} fill="#ffffff" delay="0.35s" />
            <DiamondStar cx={60} cy={110} r={5.0} fill={c2} delay="0.7s" />
          </>
        ) : (
          /* Prism Halo, Galaxy Vortex, Void Eclipse */
          <>
            <g className="avframe-spin-slow" filter={compact ? undefined : `url(#${gradId}_glow)`}>
              <circle cx="60" cy="60" r="47.5" stroke={`url(#${gradId}_a)`} strokeWidth="4.8" />
              <DiamondStar cx={60} cy={12} r={5.2} fill="#ffffff" delay="0s" />
              <DiamondStar cx={108} cy={60} r={4.6} fill={c2} delay="0.25s" />
              <DiamondStar cx={60} cy={108} r={5.2} fill="#ffffff" delay="0.5s" />
              <DiamondStar cx={12} cy={60} r={4.6} fill={c3} delay="0.75s" />
            </g>
            <g className="avframe-spin-reverse">
              <circle
                cx="60"
                cy="60"
                r="53.5"
                stroke={`url(#${gradId}_b)`}
                strokeWidth="2.8"
                strokeDasharray="24 12 8 12"
                strokeLinecap="round"
                className="avframe-flash-ring"
              />
              <circle cx="25" cy="25" r="2.6" fill="#ffffff" className="avframe-flash-node" />
              <circle cx="95" cy="95" r="2.6" fill={c1} className="avframe-flash-node" />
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
