import React, { useState } from 'react';

export default function BottomNav({
  tabs,
  activeTab,
  onSelectTab,
  dark = false,
  floating = false,
}) {
  const [rippleTab, setRippleTab] = useState(null);

  const handleTap = (id) => {
    setRippleTab(id);
    setTimeout(() => {
      setRippleTab((prev) => (prev === id ? null : prev));
    }, 340);
    onSelectTab(id);
  };

  return (
    <div className={`bottom-nav-wrap ${floating ? 'feed-bottom-nav-wrap' : ''}`}>
      <nav
        className={`bottom-nav ${dark ? 'feed-bottom-nav' : ''} is-christmas-nav`}
        aria-label="Primary navigation"
      >
        <svg
          className="xmas-nav-svg"
          viewBox="0 0 420 72"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="xmasGarland" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#14532d" />
              <stop offset="50%" stopColor="#166534" />
              <stop offset="100%" stopColor="#14532d" />
            </linearGradient>
            <linearGradient id="xmasGoldTrim" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#fde047" stopOpacity="0.2" />
              <stop offset="25%" stopColor="#facc15" stopOpacity="0.95" />
              <stop offset="50%" stopColor="#fef9c3" stopOpacity="1" />
              <stop offset="75%" stopColor="#f59e0b" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#fde047" stopOpacity="0.2" />
            </linearGradient>
            <linearGradient id="xmasSweepGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="50%" stopColor="#fde68a" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Sweeping shimmer */}
          <g className="xmas-nav-sweep">
            <rect x="-120" y="0" width="110" height="72" fill="url(#xmasSweepGrad)" transform="skewX(-22)" />
          </g>

          {/* Top golden rim & festive garland curve */}
          <path
            d="M0 1.5 H420"
            stroke="url(#xmasGoldTrim)"
            strokeWidth="2"
            fill="none"
          />
          <path
            d="M0 4 Q35 12 70 4 T140 4 T210 4 T280 4 T350 4 T420 4"
            stroke="url(#xmasGarland)"
            strokeWidth="2.4"
            fill="none"
            opacity="0.85"
          />

          {/* Twinkling fairy lights along the garland */}
          {[
            { cx: 22, cy: 7, c: '#ff3b5c', d: '0s' },
            { cx: 56, cy: 8, c: '#ffd859', d: '0.4s' },
            { cx: 92, cy: 6, c: '#38bdf8', d: '0.8s' },
            { cx: 126, cy: 8, c: '#4ade80', d: '1.2s' },
            { cx: 162, cy: 6, c: '#ff3b5c', d: '0.2s' },
            { cx: 196, cy: 8, c: '#ffd859', d: '0.6s' },
            { cx: 230, cy: 6, c: '#38bdf8', d: '1.0s' },
            { cx: 264, cy: 8, c: '#4ade80', d: '1.4s' },
            { cx: 300, cy: 6, c: '#ff3b5c', d: '0.3s' },
            { cx: 334, cy: 8, c: '#ffd859', d: '0.7s' },
            { cx: 370, cy: 6, c: '#38bdf8', d: '1.1s' },
            { cx: 400, cy: 8, c: '#4ade80', d: '0.5s' },
          ].map((b, i) => (
            <g key={i} className="xmas-nav-bulb" style={{ animationDelay: b.d }}>
              <circle cx={b.cx} cy={b.cy} r="5.2" fill={b.c} opacity="0.28" />
              <circle cx={b.cx} cy={b.cy} r="2.3" fill={b.c} />
              <circle cx={b.cx} cy={b.cy - 0.6} r="0.9" fill="#ffffff" />
            </g>
          ))}

          {/* Diamond sparkles & micro snowflakes */}
          {[
            { x: 42, y: 24, d: '0.1s', s: 0.75 },
            { x: 112, y: 18, d: '0.9s', s: 0.65 },
            { x: 182, y: 22, d: '0.5s', s: 0.8 },
            { x: 248, y: 19, d: '1.3s', s: 0.7 },
            { x: 318, y: 24, d: '0.7s', s: 0.75 },
            { x: 386, y: 20, d: '1.1s', s: 0.65 },
          ].map((sp, i) => (
            <g
              key={i}
              transform={`translate(${sp.x} ${sp.y}) scale(${sp.s})`}
              className="xmas-nav-sparkle"
              style={{ animationDelay: sp.d }}
            >
              <path
                d="M0 -6 Q1 -1 5 0 Q1 1 0 6 Q-1 1 -5 0 Q-1 -1 0 -6 Z"
                fill="#fef9c3"
              />
            </g>
          ))}

          {[
            { cx: 74, cy: 36, r: 1.5, d: '0s' },
            { cx: 148, cy: 44, r: 1.8, d: '1.1s' },
            { cx: 215, cy: 38, r: 1.4, d: '0.6s' },
            { cx: 286, cy: 48, r: 1.7, d: '1.7s' },
            { cx: 356, cy: 34, r: 1.5, d: '0.4s' },
          ].map((sn, i) => (
            <circle
              key={i}
              cx={sn.cx}
              cy={sn.cy}
              r={sn.r}
              fill="#e0f2fe"
              className="xmas-nav-snow"
              style={{ animationDelay: sn.d }}
            />
          ))}
        </svg>
        {tabs.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          const isRippling = rippleTab === id;
          return (
            <button
              key={id}
              type="button"
              className={`nav-item ${dark ? 'feed-nav-item' : ''} ${
                isActive ? 'active' : ''
              } ${isRippling ? 'is-rippling' : ''}`}
              onClick={() => handleTap(id)}
              aria-current={isActive ? 'page' : undefined}
            >
              {isRippling && <span className="nav-tap-ripple" aria-hidden="true" />}
              <span className="nav-icon-wrap">
                <Icon active={isActive} dark={dark} />
              </span>
              <span className="nav-label">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
