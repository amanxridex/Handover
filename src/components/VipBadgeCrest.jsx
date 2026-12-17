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
            <stop offset="0%" stopColor="#fde047" stopOpacity="0.55" />
            <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Centered soft radial aura */}
        <circle cx="60" cy="60" r="54" fill={`url(#${uid}_glow)`} className="vip-crest-aura" />

        {/* Subtle twinkling SVG star glints */}
        <g className="vip-crest-spark is-s1" transform="translate(22 26)">
          <path d="M0 -6 L1.5 -1.5 L6 0 L1.5 1.5 L0 6 L-1.5 1.5 L-6 0 L-1.5 -1.5 Z" fill="#fef9c3" />
        </g>
        <g className="vip-crest-spark is-s2" transform="translate(98 28)">
          <path d="M0 -5 L1.3 -1.3 L5 0 L1.3 1.3 L0 5 L-1.3 1.3 L-5 0 L-1.3 -1.3 Z" fill="#fde047" />
        </g>
        <g className="vip-crest-spark is-s3" transform="translate(95 92)">
          <path d="M0 -4.5 L1.2 -1.2 L4.5 0 L1.2 1.2 L0 4.5 L-1.2 1.2 L-4.5 0 L-1.2 -1.2 Z" fill="#7dd3fc" />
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
