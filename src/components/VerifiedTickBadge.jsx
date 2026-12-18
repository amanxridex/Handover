import React from 'react';
import { getVerifiedTickById } from '../data/verifiedTicksCatalog';

export default function VerifiedTickBadge({ tickId, size = 16, className = '' }) {
  const tick = getVerifiedTickById(tickId);
  if (!tick) return null;

  return (
    <img
      src={tick.src}
      alt={tick.name}
      title={tick.name}
      width={size}
      height={size}
      className={`verified-tick-badge ${className}`.trim()}
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        display: 'inline-block',
        verticalAlign: 'middle',
        objectFit: 'contain',
        flexShrink: 0,
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    />
  );
}
