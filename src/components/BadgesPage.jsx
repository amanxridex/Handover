import React, { useState } from 'react';
import { BackTriangleIcon } from './Icons';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';

const BADGE_CATALOG = [
  {
    id: 'early-adopter',
    name: 'Early Adopter',
    category: 'Verified',
    priceInr: 0,
    priceLabel: 'Free',
    accent: '#3b82f6',
    desc: 'Joined Handover Founding Wave',
    perks: 'Shown on your public profile card',
    ownedDefault: true,
  },
  {
    id: 'verified-tick',
    name: 'Verified Blue Tick',
    category: 'Verified',
    priceInr: 99,
    priceLabel: '₹99',
    accent: '#0ea5e9',
    desc: 'Official blue verification checkmark',
    perks: 'Displays across Feed, Overs & Rooms',
  },
  {
    id: 'creator-pro',
    name: 'Creator Pro',
    category: 'Creator',
    priceInr: 199,
    priceLabel: '₹199',
    accent: '#8b5cf6',
    desc: 'Boosted creator identity badge',
    perks: 'Priority placement in Overs & comments',
  },
  {
    id: 'rising-star',
    name: 'Rising Star',
    category: 'Creator',
    priceInr: 299,
    priceLabel: '₹299',
    accent: '#f59e0b',
    desc: 'Golden star emblem for top voices',
    perks: 'Gold ring highlight in Trending Rooms',
  },
  {
    id: 'studio-vip',
    name: 'Studio VIP',
    category: 'VIP',
    priceInr: 499,
    priceLabel: '₹499',
    accent: '#ec4899',
    desc: 'Backstage access & custom badge flair',
    perks: 'Early access to new Overs filters & audio',
  },
  {
    id: 'founder-crown',
    name: 'Founder Crown',
    category: 'VIP',
    priceInr: 999,
    priceLabel: '₹999',
    accent: '#eab308',
    desc: 'Royal crown emblem for community hosts',
    perks: 'Top Host priority slot in Chat Rooms',
  },
  {
    id: 'diamond-patron',
    name: 'Diamond Patron',
    category: 'Limited',
    priceInr: 1499,
    priceLabel: '₹1,499',
    accent: '#22d3ee',
    desc: 'Limited-edition shimmering diamond crest',
    perks: 'Numbered collector badge on your profile',
  },
  {
    id: 'handover-legend',
    name: 'Handover Legend',
    category: 'Limited',
    priceInr: 2499,
    priceLabel: '₹2,499',
    accent: '#f43f5e',
    desc: 'Ultimate lifetime status emblem',
    perks: 'All-access perks + dedicated VIP support',
  },
];

const CATEGORIES = ['All', 'Verified', 'Creator', 'VIP', 'Limited'];

export default function BadgesPage({
  showBadges,
  onToggleShowBadges,
  onBack,
}) {
  const [category, setCategory] = useState('All');
  const [ownedIds, setOwnedIds] = useState(() => ({ 'early-adopter': true }));
  const [equippedId, setEquippedId] = useState('early-adopter');
  const [toastMsg, setToastMsg] = useState('');

  const visibleBadges =
    category === 'All'
      ? BADGE_CATALOG
      : BADGE_CATALOG.filter((b) => b.category === category);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2000);
  };

  const handleBadgeAction = (badge) => {
    if (ownedIds[badge.id]) {
      triggerLightHaptic();
      setEquippedId(badge.id);
      showToast(`Equipped ${badge.name}`);
      return;
    }
    triggerSuccessHaptic();
    setOwnedIds((prev) => ({ ...prev, [badge.id]: true }));
    setEquippedId(badge.id);
    showToast(`Unlocked ${badge.name} (${badge.priceLabel})`);
  };

  return (
    <div className="badges-page">
      <header className="badges-topbar">
        <button
          type="button"
          className="back-btn top-back-btn"
          onClick={() => {
            triggerLightHaptic();
            onBack?.();
          }}
          aria-label="Back to Settings"
        >
          <BackTriangleIcon />
        </button>
        <div className="badges-topbar-titles">
          <h1 className="badges-title">Badges</h1>
          <span className="badges-subtitle">
            {Object.keys(ownedIds).length} of {BADGE_CATALOG.length} unlocked
          </span>
        </div>
        <button
          type="button"
          className={`badges-vis-pill ${showBadges ? 'is-on' : ''}`}
          onClick={() => {
            triggerLightHaptic();
            onToggleShowBadges?.(!showBadges);
          }}
        >
          {showBadges ? 'Visible' : 'Hidden'}
        </button>
      </header>

      {/* Category Filter Row */}
      <div className="badges-cat-row" role="tablist" aria-label="Badge categories">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={category === cat}
            className={`badges-cat-pill ${category === cat ? 'active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setCategory(cat);
            }}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Badges Grid */}
      <div className="badges-scroll">
        <div className="badges-grid">
          {visibleBadges.map((badge) => {
            const isOwned = Boolean(ownedIds[badge.id]);
            const isEquipped = equippedId === badge.id;

            return (
              <article
                key={badge.id}
                className={`badge-store-card ${isEquipped ? 'is-equipped' : ''}`}
                style={{ '--badge-accent': badge.accent }}
              >
                <div className="badge-card-top">
                  <span className="badge-emblem">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M12 2.8L14.6 5.2L18.1 5.1L19.1 8.5L21.8 10.7L20.3 14L21.1 17.5L17.9 19L16.2 22.1L12.7 21.1L9.5 22.7L7.4 19.9L4 19.1L4.2 15.6L2.2 12.6L4.4 9.8L4.9 6.3L8.3 5.7L10.7 3.1L12 2.8Z"
                        fill={badge.accent}
                        fillOpacity="0.22"
                        stroke={badge.accent}
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M8.8 12.3L11 14.5L15.4 10.1"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <span className="badge-price-tag">{badge.priceLabel}</span>
                </div>

                <div className="badge-card-body">
                  <h2 className="badge-card-name">{badge.name}</h2>
                  <p className="badge-card-desc">{badge.desc}</p>
                  <p className="badge-card-perks">{badge.perks}</p>
                </div>

                <button
                  type="button"
                  className={`badge-buy-btn ${isEquipped ? 'is-equipped' : isOwned ? 'is-owned' : ''}`}
                  onClick={() => handleBadgeAction(badge)}
                >
                  {isEquipped
                    ? 'Equipped'
                    : isOwned
                      ? 'Equip Badge'
                      : `Get for ${badge.priceLabel}`}
                </button>
              </article>
            );
          })}
        </div>
      </div>

      {toastMsg && (
        <div className="badges-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
