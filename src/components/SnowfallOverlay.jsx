import React, { useMemo } from 'react';

const FLAKES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  left: ((i * 19 + 7) % 96) + 2,
  size: 2.5 + (i % 3) * 1.1,
  duration: 8.5 + (i % 5) * 1.9,
  delay: -((i * 1.4) % 9),
  opacity: 0.22 + (i % 4) * 0.09,
  drift: (i % 2 === 0 ? 1 : -1) * (8 + (i % 4) * 5),
}));

export default function SnowfallOverlay() {
  const flakes = useMemo(() => FLAKES, []);
  return (
    <div className="xmas-snow-layer" aria-hidden="true">
      {flakes.map((f) => (
        <span
          key={f.id}
          className="xmas-snowflake"
          style={{
            left: `${f.left}%`,
            width: `${f.size}px`,
            height: `${f.size}px`,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            '--snow-drift': `${f.drift}px`,
          }}
        />
      ))}
    </div>
  );
}
