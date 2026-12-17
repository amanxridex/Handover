import React from 'react';

const PARTICLE_SLOTS_BY_TIER = {
  1: [
    { left: '16%', delay: '0.2s', dur: '4.6s', size: 5 },
    { left: '36%', delay: '1.3s', dur: '4.1s', size: 4 },
    { left: '64%', delay: '0.7s', dur: '4.8s', size: 5 },
    { left: '84%', delay: '1.8s', dur: '4.3s', size: 4 },
  ],
  2: [
    { left: '14%', delay: '0s', dur: '4.2s', size: 6 },
    { left: '42%', delay: '1.1s', dur: '3.8s', size: 5 },
    { left: '72%', delay: '0.6s', dur: '4.6s', size: 7 },
    { left: '86%', delay: '1.9s', dur: '3.9s', size: 5 },
  ],
  3: [
    { left: '10%', delay: '0s', dur: '3.4s', size: 7 },
    { left: '28%', delay: '0.8s', dur: '3.9s', size: 6 },
    { left: '52%', delay: '0.3s', dur: '3.2s', size: 8 },
    { left: '70%', delay: '1.4s', dur: '3.7s', size: 6 },
    { left: '88%', delay: '0.5s', dur: '3.5s', size: 7 },
  ],
};

function getParticleList(level) {
  if (level <= 1) return PARTICLE_SLOTS_BY_TIER[1];
  if (level === 2) return PARTICLE_SLOTS_BY_TIER[2];
  if (level === 3) return PARTICLE_SLOTS_BY_TIER[3];
  const count = Math.min(14, 4 + level);
  return Array.from({ length: count }, (_, idx) => ({
    left: `${Math.round(((idx + 0.5) / count) * 92 + 4)}%`,
    delay: `${((idx * 0.37) % 2.4).toFixed(2)}s`,
    dur: `${Math.max(1.8, 3.6 - level * 0.14 + (idx % 3) * 0.35).toFixed(2)}s`,
    size: 5 + (idx % 4) * 2,
  }));
}

export default function ProfileLevelEffectsOverlay({ level = 1, alwaysShow = false }) {
  const lvl = Math.max(1, Math.min(10, Number(level) || 1));
  if (lvl < 2 && !alwaysShow) return null;

  const particles = getParticleList(lvl);

  return (
    <div
      className={`plvl-fx-layer is-lvl-${lvl}`}
      aria-hidden="true"
    >
      {/* Sweeping metallic / aurora gradient wave (intensifies per level) */}
      <div className="plvl-fx-aurora" />

      {/* Lv.3+ Rotating conic energy rays */}
      {lvl >= 3 && <div className="plvl-fx-rays" />}

      {/* Lv.5+ Secondary counter-rotating aura vortex */}
      {lvl >= 5 && <div className="plvl-fx-vortex" />}

      {/* Lv.7+ Strobe pulse ring bursts */}
      {lvl >= 7 && <div className="plvl-fx-shockwave" />}

      {/* Lv.9+ Supernova meteor streaks */}
      {lvl >= 9 && (
        <>
          <span className="plvl-fx-meteor is-m1" />
          <span className="plvl-fx-meteor is-m2" />
          <span className="plvl-fx-meteor is-m3" />
        </>
      )}

      {/* Rising animated sparkle / ember motes */}
      {particles.map((pt, idx) => (
        <span
          key={idx}
          className="plvl-fx-spark"
          style={{
            left: pt.left,
            width: pt.size,
            height: pt.size,
            animationDelay: pt.delay,
            animationDuration: pt.dur,
          }}
        />
      ))}
    </div>
  );
}
