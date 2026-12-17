import React from 'react';
import { getVipBadgeForLevel } from '../data/profileLevels';

export default function VipBadgeCrest({ level = 1, size = 88, compact = false, className = '' }) {
  const lvl = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  const badgeSrc = getVipBadgeForLevel(lvl);
  const uid = `vipcrest_${lvl}_${compact ? 'sm' : 'lg'}`;

  return (
    <div
      className={`vip-badge-crest ${compact ? 'is-compact' : 'is-hero'} is-lvl-${lvl} ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-label={`VIP ${lvl}`}
    >
      <svg
        className="vip-badge-crest-svg"
        viewBox="0 0 120 120"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`${uid}_glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fde047" stopOpacity="0.65" />
            <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}_ring`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#f59e0b" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.9" />
          </linearGradient>
        </defs>

        {/* Soft radial aura */}
        <circle cx="60" cy="60" r="56" fill={`url(#${uid}_glow)`} className="vip-crest-aura" />

        {/* Rotating SVG sunbeam spokes */}
        <g className="vip-crest-rays" transform="translate(60 60)">
          {Array.from({ length: 12 }, (_, idx) => (
            <polygon
              key={idx}
              points="-3,-54 3,-54 1,-20 -1,-20"
              fill="#fde68a"
              opacity={idx % 2 === 0 ? '0.45' : '0.22'}
              transform={`rotate(${idx * 30})`}
            />
          ))}
        </g>

        {/* Counter-rotating dashed energy ring */}
        <circle
          cx="60"
          cy="60"
          r="46"
          fill="none"
          stroke={`url(#${uid}_ring)`}
          strokeWidth="1.6"
          strokeDasharray="10 6 3 6"
          className="vip-crest-ring-spin"
        />

        {/* Twinkling SVG 4-point star sparkles */}
        <g className="vip-crest-spark is-s1" transform="translate(18 24)">
          <path d="M0 -7 L1.8 -1.8 L7 0 L1.8 1.8 L0 7 L-1.8 1.8 L-7 0 L-1.8 -1.8 Z" fill="#fef9c3" />
        </g>
        <g className="vip-crest-spark is-s2" transform="translate(101 28)">
          <path d="M0 -6 L1.5 -1.5 L6 0 L1.5 1.5 L0 6 L-1.5 1.5 L-6 0 L-1.5 -1.5 Z" fill="#fde047" />
        </g>
        <g className="vip-crest-spark is-s3" transform="translate(98 94)">
          <path d="M0 -5.5 L1.4 -1.4 L5.5 0 L1.4 1.4 L0 5.5 L-1.4 1.4 L-5.5 0 L-1.4 -1.4 Z" fill="#7dd3fc" />
        </g>
        <g className="vip-crest-spark is-s4" transform="translate(22 92)">
          <path d="M0 -5 L1.3 -1.3 L5 0 L1.3 1.3 L0 5 L-1.3 1.3 L-5 0 L-1.3 -1.3 Z" fill="#fef08a" />
        </g>
      </svg>

      {/* Glossy diagonal shimmer + PNG VIP Badge */}
      <div className="vip-badge-crest-img-wrap">
        <img
          src={badgeSrc}
          alt={`VIP ${lvl}`}
          className="vip-badge-crest-img"
          draggable={false}
        />
        <span className="vip-badge-crest-sheen" aria-hidden="true" />
      </div>
    </div>
  );
}
