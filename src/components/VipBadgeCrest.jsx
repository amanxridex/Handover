import React from 'react';
import { getVipBadgeForLevel } from '../data/profileLevels';

export default function VipBadgeCrest({ level = 1, size = 88, compact = false, className = '' }) {
  const lvl = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  const badgeSrc = getVipBadgeForLevel(lvl);

  return (
    <div
      className={`vip-badge-crest ${compact ? 'is-compact' : 'is-hero'} is-lvl-${lvl} ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-label={`VIP ${lvl}`}
    >
      <img
        src={badgeSrc}
        alt={`VIP ${lvl}`}
        className="vip-badge-crest-img"
        draggable={false}
      />
    </div>
  );
}
