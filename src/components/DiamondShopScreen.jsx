import React, { useEffect, useState } from 'react';
import {
  AVATAR_FRAMES_CATALOG,
  getAvatarFrameById,
} from '../data/avatarFramesCatalog';
import {
  DIAMOND_TOPUP_PACKS_INR,
  formatInrPrice,
} from '../data/diamondTopupPacks';
import {
  getProfileLevelProgress,
  VIP_PURCHASE_TIERS_INR,
} from '../data/profileLevels';
import { formatDiamondCount } from '../data/roomStickers';
import {
  VERIFIED_TICKS_CATALOG,
  getVerifiedTickById,
} from '../data/verifiedTicksCatalog';
import VerifiedTickBadge from './VerifiedTickBadge';
import {
  buyAndEquipAvatarFrame,
  buyVerifiedTick,
  equipAvatarFrame,
  equipVerifiedTick,
  fetchDiamondStoreConfig,
  fetchMyAvatarFrames,
  fetchMyDiamondBalance,
  fetchMyTopupOrders,
  fetchMyVerifiedTicks,
  fetchProfileGiftingStats,
  getCachedAvatarFrames,
  getCachedDiamondBalance,
  getCachedVerifiedTicks,
  startStripeDiamondCheckout,
  verifyStripeDiamondSession,
} from '../services/profileService';
import avatarDefault from '../assets/avatar-default.jpg';
import { FramedCircleAvatar } from './AvatarFrameRing';
import VipBadgeCrest from './VipBadgeCrest';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import { BackTriangleIcon } from './Icons';

export function GlowingLootCrateGlyph({ size = 22 }) {
  return (
    <span className="lootcrate-glyph-wrap" aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        className="lootcrate-svg"
      >
        <defs>
          <linearGradient id="crateGold" x1="4" y1="6" x2="28" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="55%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#b45309" />
          </linearGradient>
          <linearGradient id="crateLid" x1="4" y1="5" x2="28" y2="15" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="100%" stopColor="#d97706" />
          </linearGradient>
        </defs>
        <rect x="4" y="12" width="24" height="15" rx="4" fill="url(#crateGold)" />
        <path
          d="M3.5 11.5C3.5 8.5 5.8 6 8.8 6H23.2C26.2 6 28.5 8.5 28.5 11.5V14H3.5V11.5Z"
          fill="url(#crateLid)"
        />
        <rect x="13.5" y="6" width="5" height="21" rx="1.5" fill="#7c2d12" opacity="0.45" />
        <rect x="3.5" y="12.5" width="25" height="2.6" rx="1" fill="#78350f" opacity="0.55" />
        <path
          d="M16 14.5L20 18.5L16 23L12 18.5L16 14.5Z"
          fill="#38bdf8"
        />
        <path
          d="M16 14.5L20 18.5L16 19.5V14.5Z"
          fill="#bae6fd"
        />
      </svg>
      <span className="lootcrate-sparkle">✨</span>
    </span>
  );
}

export default function DiamondShopScreen({
  currentUser,
  onBack,
  onOpenDailyRewards,
  stripeReturn,
  onClearStripeReturn,
}) {
  const [balance, setBalance] = useState(() =>
    Number.isFinite(Number(currentUser?.diamonds))
      ? Number(currentUser.diamonds)
      : getCachedDiamondBalance()
  );
  const [storeConfig, setStoreConfig] = useState(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [orders, setOrders] = useState([]);
  const [buyingPackId, setBuyingPackId] = useState('');
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });
  const [shopSection, setShopSection] = useState('frames');
  const [frameState, setFrameState] = useState(() => getCachedAvatarFrames());
  const [busyFrameId, setBusyFrameId] = useState('');
  const [tickState, setTickState] = useState(() => getCachedVerifiedTicks());
  const [busyTickId, setBusyTickId] = useState('');
  const [previewTickId, setPreviewTickId] = useState(
    () => getCachedVerifiedTicks()?.equipped_tick_id || VERIFIED_TICKS_CATALOG[0].id
  );
  const [largePreviewFrame, setLargePreviewFrame] = useState(null);
  const [myVipLevel, setMyVipLevel] = useState(1);
  const [, setCatalogVersion] = useState(0);
  const [previewFrameId, setPreviewFrameId] = useState(
    () => getCachedAvatarFrames()?.equipped_frame_id || AVATAR_FRAMES_CATALOG[0].id
  );

  useEffect(() => {
    if (Number.isFinite(Number(currentUser?.diamonds))) {
      setBalance(Number(currentUser.diamonds));
    }
  }, [currentUser?.diamonds]);

  useEffect(() => {
    const onDiaUpdate = (e) => {
      const next = Number(e?.detail?.diamonds ?? e?.detail);
      if (Number.isFinite(next)) {
        setBalance(Math.max(0, Math.floor(next)));
      }
    };
    window.addEventListener('handover-diamonds-updated', onDiaUpdate);
    const onFramesUpdate = (e) => {
      if (e?.detail && typeof e.detail === 'object') {
        setFrameState(e.detail);
      }
    };
    window.addEventListener('handover-avatar-frames-updated', onFramesUpdate);
    const onTicksUpdate = (e) => {
      if (e?.detail && typeof e.detail === 'object') {
        setTickState(e.detail);
      }
    };
    window.addEventListener('handover-verified-ticks-updated', onTicksUpdate);
    const onCat = () => setCatalogVersion((v) => v + 1);
    window.addEventListener('handover-economy-catalog-updated', onCat);
    return () => {
      window.removeEventListener('handover-diamonds-updated', onDiaUpdate);
      window.removeEventListener('handover-avatar-frames-updated', onFramesUpdate);
      window.removeEventListener('handover-verified-ticks-updated', onTicksUpdate);
      window.removeEventListener('handover-economy-catalog-updated', onCat);
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchDiamondStoreConfig(),
      fetchMyDiamondBalance(),
      fetchMyTopupOrders(10),
      fetchMyAvatarFrames(),
      fetchMyVerifiedTicks(),
      currentUser?.id ? fetchProfileGiftingStats(currentUser.id) : Promise.resolve(null),
    ])
      .then(([cfg, bal, ordersRes, framesRes, ticksRes, statsRes]) => {
        if (!active) return;
        if (cfg) setStoreConfig(cfg);
        if (Number.isFinite(Number(bal))) setBalance(Number(bal));
        if (ticksRes?.ok) setTickState(ticksRes);
        if (Array.isArray(ordersRes?.orders)) setOrders(ordersRes.orders);
        if (framesRes) setFrameState(framesRes);
        if (statsRes) {
          const xp = Math.max(
            Number(statsRes.giftingXp) || 0,
            (Number(statsRes.giftDiamondsReceived) || 0) + (Number(statsRes.giftDiamondsSent) || 0)
          );
          setMyVipLevel(getProfileLevelProgress(xp).level);
        }
        setLoadingConfig(false);
      })
      .catch(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!stripeReturn?.status) return;
    setShopSection('topup');
    if (stripeReturn.status === 'cancelled') {
      setBanner({
        type: 'info',
        text: 'Checkout cancelled — your account was not charged.',
      });
      onClearStripeReturn?.();
      return;
    }
    if (stripeReturn.status === 'success' && stripeReturn.sessionId) {
      let active = true;
      setVerifyingSession(true);
      verifyStripeDiamondSession(stripeReturn.sessionId)
        .then(async (res) => {
          if (!active) return;
          if (res?.ok) {
            triggerSuccessHaptic();
            const credited = Number(res.credited || res.diamonds_amount || 0);
            const unlockedVip = Number(res.vip_level || 0);
            if (unlockedVip > 0) {
              setMyVipLevel((prev) => Math.max(prev, unlockedVip));
              setShopSection('vip');
            }
            setBanner({
              type: 'success',
              text:
                unlockedVip > 0
                  ? `VIP ${unlockedVip} unlocked on your profile!`
                  : res.already_fulfilled
                    ? `Payment confirmed! Your balance is ${formatDiamondCount(res.diamonds)} 💎.`
                    : `+${formatDiamondCount(credited)} 💎 added to your wallet!`,
            });
            if (Number.isFinite(Number(res.diamonds))) {
              setBalance(Number(res.diamonds));
            }
            const nextOrders = await fetchMyTopupOrders(10);
            if (active && Array.isArray(nextOrders?.orders)) {
              setOrders(nextOrders.orders);
            }
          } else {
            setBanner({
              type: 'info',
              text: res?.pending
                ? 'Payment is processing with Stripe — diamonds will credit automatically via webhook.'
                : res?.error || 'Could not confirm Stripe payment yet.',
            });
          }
        })
        .catch((err) => {
          if (!active) return;
          setBanner({
            type: 'error',
            text: err?.message || 'Could not verify Stripe payment.',
          });
        })
        .finally(() => {
          if (active) {
            setVerifyingSession(false);
            onClearStripeReturn?.();
          }
        });
      return () => {
        active = false;
      };
    }
  }, [stripeReturn, onClearStripeReturn]);

  const handleBuyPack = async (pack) => {
    if (!pack || buyingPackId) return;
    triggerLightHaptic();
    setBuyingPackId(pack.id);
    setBanner({ type: '', text: '' });

    try {
      const checkout = await startStripeDiamondCheckout(pack.id);
      if (checkout?.checkoutUrl) {
        if (window.Capacitor?.isNativePlatform?.()) {
          window.open(checkout.checkoutUrl, '_blank', 'noopener,noreferrer');
          setBanner({
            type: 'info',
            text: `Stripe INR checkout opened for ${pack.title} (${formatInrPrice(pack.amountPaise)}).`,
          });
        } else {
          window.location.assign(checkout.checkoutUrl);
        }
      } else {
        setBanner({
          type: 'error',
          text: 'Stripe did not return a checkout URL.',
        });
      }
    } catch (err) {
      if (err?.code === 'STRIPE_NOT_CONFIGURED') {
        setBanner({
          type: 'info',
          text:
            'Stripe INR Checkout is wired & ready! Add your STRIPE_SECRET_KEY in AWS Lightsail .env.lightsail to accept live ₹ payments.',
        });
      } else {
        setBanner({
          type: 'error',
          text: err?.message || 'Could not start checkout.',
        });
      }
    } finally {
      setBuyingPackId('');
    }
  };

  const handleVerifiedTickAction = async (tick) => {
    if (!tick || busyTickId) return;
    triggerLightHaptic();
    setPreviewTickId(tick.id);
    const ownedSet = new Set(tickState?.owned_tick_ids || []);
    const isOwned = ownedSet.has(tick.id);
    const isEquipped = tickState?.equipped_tick_id === tick.id;
    setBusyTickId(tick.id);
    setBanner({ type: '', text: '' });
    try {
      if (isEquipped) {
        const res = await equipVerifiedTick(null);
        setTickState(res);
        setBanner({ type: 'info', text: `Unequipped ${tick.name}.` });
      } else if (isOwned) {
        const res = await equipVerifiedTick(tick.id);
        setTickState(res);
        triggerSuccessHaptic();
        setBanner({ type: 'success', text: `${tick.name} is now live after your name everywhere!` });
      } else {
        const res = await buyVerifiedTick(tick.id);
        setTickState(res);
        if (Number.isFinite(Number(res.diamonds))) {
          setBalance(Number(res.diamonds));
        }
        triggerSuccessHaptic();
        setBanner({
          type: 'success',
          text: `${tick.name} unlocked & applied after your name everywhere!`,
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Could not update verified tick.',
      });
    } finally {
      setBusyTickId('');
    }
  };

  const handleFrameAction = async (frame) => {
    if (!frame || busyFrameId) return;
    triggerLightHaptic();
    setPreviewFrameId(frame.id);
    const ownedSet = new Set(frameState?.owned_frame_ids || []);
    const isOwned = ownedSet.has(frame.id);
    const isEquipped = frameState?.equipped_frame_id === frame.id;
    if (!isOwned && frame.isAdminOnly) {
      setBanner({ type: 'info', text: `${frame.name} is Admin-Grant Only.` });
      return;
    }

    setBusyFrameId(frame.id);
    setBanner({ type: '', text: '' });
    try {
      if (isEquipped) {
        const res = await equipAvatarFrame(null);
        setFrameState(res);
        setBanner({ type: 'info', text: `Unequipped ${frame.name}.` });
      } else if (isOwned) {
        const res = await equipAvatarFrame(frame.id);
        setFrameState(res);
        triggerSuccessHaptic();
        setBanner({ type: 'success', text: `${frame.name} equipped on your Room circle!` });
      } else {
        const res = await buyAndEquipAvatarFrame(frame.id, true);
        setFrameState(res);
        if (Number.isFinite(Number(res.diamonds))) {
          setBalance(Number(res.diamonds));
        }
        triggerSuccessHaptic();
        setBanner({
          type: 'success',
          text: `${frame.name} unlocked & equipped on your Room circle!`,
        });
      }
    } catch (err) {
      if (err?.code === 'INSUFFICIENT_DIAMONDS') {
        setBanner({
          type: 'info',
          text: `Need ${formatDiamondCount(err.required || frame.priceDiamonds)} 💎 for ${frame.name}. Top up Diamonds in Rupees (₹) below!`,
        });
        setShopSection('topup');
      } else {
        setBanner({ type: 'error', text: err?.message || 'Could not update frame.' });
      }
    } finally {
      setBusyFrameId('');
    }
  };

  const handleUnequipFrame = async () => {
    if (busyFrameId || !frameState?.equipped_frame_id) return;
    triggerLightHaptic();
    setBusyFrameId('unequip');
    try {
      const res = await equipAvatarFrame(null);
      setFrameState(res);
      setBanner({ type: 'info', text: 'Avatar frame removed.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Could not remove frame.' });
    } finally {
      setBusyFrameId('');
    }
  };

  const myAvatarSrc = currentUser?.avatar || avatarDefault;
  const ownedFrameSet = new Set(frameState?.owned_frame_ids || []);
  const equippedFrameId = String(frameState?.equipped_frame_id || '');
  const activePreviewMeta = getAvatarFrameById(previewFrameId || equippedFrameId);
  const stripeConnected = Boolean(storeConfig?.configured);
  const stripeMode = String(storeConfig?.mode || 'unconfigured').toUpperCase();

  return (
    <section className="dia-shop-screen" aria-label="Diamond Top-Up Store">
      <header className="dia-shop-topbar">
        <button
          type="button"
          className="daily-dia-back-btn"
          onClick={() => {
            triggerLightHaptic();
            onBack?.();
          }}
          aria-label="Back to Profile"
        >
          <BackTriangleIcon size={18} color="#FFFFFF" />
        </button>

        <h1 className="daily-dia-heading">Diamond Store</h1>

        <div className="daily-dia-balance-pill" title="Your Diamond Balance">
          <span>💎</span>
          <strong>{formatDiamondCount(balance)}</strong>
        </div>
      </header>

      <div className="dia-shop-scroll">
        {(verifyingSession || banner.text) && (
          <div
            className={`dia-shop-banner is-${
              verifyingSession ? 'info' : banner.type || 'info'
            }`}
            role="status"
            aria-live="polite"
          >
            {verifyingSession
              ? 'Verifying Stripe INR payment...'
              : banner.text}
          </div>
        )}

        <div className="dia-shop-hero">
          <div className="dia-shop-hero-left">
            <div className="dia-shop-hero-crate">
              <GlowingLootCrateGlyph size={26} />
            </div>
            <div className="dia-shop-hero-copy">
              <div className="dia-shop-hero-title-row">
                <h2 className="dia-shop-hero-title">Store</h2>
                <span className="dia-shop-currency-pill">₹ INR</span>
                <span
                  className={`dia-shop-stripe-pill ${
                    stripeConnected ? 'is-connected' : 'is-awaiting'
                  }`}
                >
                  {loadingConfig
                    ? 'Checking...'
                    : stripeConnected
                      ? `Stripe ${stripeMode === 'LIVE' ? 'Live' : 'Test'}`
                      : 'Stripe Ready'}
                </span>
              </div>
              <p className="dia-shop-hero-sub">
                Frames, animated gifts &amp; instant ₹ top-ups.
              </p>
            </div>
            {onOpenDailyRewards && (
              <button
                type="button"
                className="dia-shop-daily-link"
                onClick={() => {
                  triggerLightHaptic();
                  onOpenDailyRewards();
                }}
              >
                <span>🎁 Daily</span>
              </button>
            )}
          </div>
        </div>

        <div className="dia-shop-mode-tabs" role="tablist" aria-label="Store categories">
          <button
            type="button"
            role="tab"
            aria-selected={shopSection === 'frames'}
            className={`dia-shop-mode-tab${shopSection === 'frames' ? ' is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setShopSection('frames');
            }}
          >
            ✨ Frames ({AVATAR_FRAMES_CATALOG.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={shopSection === 'vip'}
            className={`dia-shop-mode-tab${shopSection === 'vip' ? ' is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setShopSection('vip');
            }}
          >
            👑 VIP (1–12)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={shopSection === 'verified'}
            className={`dia-shop-mode-tab${shopSection === 'verified' ? ' is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setShopSection('verified');
            }}
          >
            ✓ Verified ({VERIFIED_TICKS_CATALOG.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={shopSection === 'topup'}
            className={`dia-shop-mode-tab${shopSection === 'topup' ? ' is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setShopSection('topup');
            }}
          >
            💎 Diamonds (₹)
          </button>
        </div>

        {shopSection === 'frames' ? (
          <>
            <div
              className="dia-frame-preview-card"
              onClick={() => {
                if (activePreviewMeta) {
                  triggerLightHaptic();
                  setLargePreviewFrame(activePreviewMeta);
                }
              }}
              style={{ cursor: activePreviewMeta ? 'pointer' : 'default' }}
            >
              <FramedCircleAvatar
                src={myAvatarSrc}
                alt={currentUser?.name || 'Your Avatar'}
                frameId={activePreviewMeta?.id || equippedFrameId}
                size={56}
                compact
              />
              <div className="dia-frame-preview-copy">
                <div className="dia-frame-preview-head">
                  <h3>{activePreviewMeta?.name || 'Room Avatar'}</h3>
                  <span className="dia-frame-tier-pill">
                    {activePreviewMeta?.tier || 'STYLE'}
                  </span>
                </div>
                <p>
                  {equippedFrameId && equippedFrameId === activePreviewMeta?.id
                    ? 'Active on your profile & rooms'
                    : activePreviewMeta?.tagline || 'Tap a frame to preview or equip'}
                </p>
              </div>
              {equippedFrameId && (
                <button
                  type="button"
                  className="dia-frame-unequip-btn"
                  disabled={Boolean(busyFrameId)}
                  onClick={handleUnequipFrame}
                >
                  Remove
                </button>
              )}
            </div>

            <div className="dia-shop-section-head">
              <span>Avatar Frames</span>
              <span>Rooms &amp; Feed</span>
            </div>

            <div className="dia-shop-grid">
              {AVATAR_FRAMES_CATALOG.filter(
                (frame) => !frame.isAdminOnly || ownedFrameSet.has(frame.id)
              ).map((frame) => {
                const isOwned = ownedFrameSet.has(frame.id);
                const isEquipped = equippedFrameId === frame.id;
                const isBusy = busyFrameId === frame.id;
                return (
                  <div
                    key={frame.id}
                    className={`dia-shop-pack-card dia-frame-card${
                      isEquipped ? ' is-equipped' : isOwned ? ' is-owned' : ''
                    }`}
                    onClick={() => {
                      triggerLightHaptic();
                      setPreviewFrameId(frame.id);
                      setLargePreviewFrame(frame);
                    }}
                  >
                    <div className="dia-shop-card-top">
                      <span
                        className="dia-shop-pack-badge"
                        style={{ background: isEquipped ? '#16a34a' : frame.colors[0] }}
                      >
                        {isEquipped ? 'EQUIPPED' : isOwned ? 'OWNED' : frame.tier}
                      </span>
                    </div>

                    <div className="dia-frame-card-avatar">
                      <FramedCircleAvatar
                        src={myAvatarSrc}
                        alt={frame.name}
                        frameId={frame.id}
                        size={52}
                        compact
                      />
                    </div>

                    <div className="dia-shop-pack-name">{frame.name}</div>
                    <div className="dia-shop-pack-sub">{frame.tagline}</div>

                    <button
                      type="button"
                      className="dia-shop-buy-btn"
                      style={{
                        background: isEquipped
                          ? '#14532d'
                          : isOwned
                            ? '#1d4ed8'
                            : frame.colors[0],
                      }}
                      disabled={Boolean(busyFrameId)}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleFrameAction(frame);
                      }}
                    >
                      {isBusy
                        ? '...'
                        : isEquipped
                          ? '✓ Equipped'
                          : isOwned
                            ? 'Equip'
                            : `💎 ${formatDiamondCount(frame.priceDiamonds)}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        ) : shopSection === 'verified' ? (
          <>
            {(() => {
              const equippedTickId = String(tickState?.equipped_tick_id || '');
              const ownedTicks = new Set(tickState?.owned_tick_ids || []);
              const previewTick =
                getVerifiedTickById(previewTickId || equippedTickId) || VERIFIED_TICKS_CATALOG[0];
              const previewName = currentUser?.fullName || currentUser?.username || 'You';
              return (
                <>
                  <div className="dia-frame-preview-card">
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 16,
                        background: 'rgba(15, 23, 42, 0.85)',
                        border: `1px solid ${previewTick.accent}55`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <VerifiedTickBadge tickId={previewTick.id} size={40} />
                    </div>
                    <div className="dia-frame-preview-info">
                      <div className="dia-frame-preview-head">
                        <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span>{previewName}</span>
                          <VerifiedTickBadge tickId={previewTick.id} size={18} />
                        </h3>
                        <span className="dia-frame-tier-pill">{previewTick.tier}</span>
                      </div>
                      <p>
                        {previewTick.name} · {previewTick.desc}. Appears after your name everywhere!
                      </p>
                      {equippedTickId && (
                        <button
                          type="button"
                          className="dia-frame-unequip-link"
                          disabled={Boolean(busyTickId)}
                          onClick={() => equipVerifiedTick(null).then(setTickState).catch(() => {})}
                        >
                          Remove active tick
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="dia-shop-grid">
                    {VERIFIED_TICKS_CATALOG.map((tick) => {
                      const isOwned = ownedTicks.has(tick.id);
                      const isEquipped = equippedTickId === tick.id;
                      const isBusy = busyTickId === tick.id;
                      return (
                        <div
                          key={tick.id}
                          className={`dia-shop-pack-card dia-frame-card${
                            isEquipped ? ' is-equipped' : isOwned ? ' is-owned' : ''
                          }`}
                          onClick={() => {
                            triggerLightHaptic();
                            setPreviewTickId(tick.id);
                          }}
                        >
                          <div className="dia-shop-card-top">
                            <span
                              className="dia-shop-pack-badge"
                              style={{ background: isEquipped ? '#16a34a' : tick.accent }}
                            >
                              {isEquipped ? 'ACTIVE' : isOwned ? 'OWNED' : tick.tier}
                            </span>
                          </div>

                          <div
                            className="dia-frame-card-avatar"
                            style={{ display: 'flex', justifyContent: 'center', padding: '6px 0' }}
                          >
                            <VerifiedTickBadge tickId={tick.id} size={46} />
                          </div>

                          <div className="dia-shop-pack-name">{tick.name}</div>
                          <div className="dia-shop-pack-sub">{tick.desc}</div>

                          <button
                            type="button"
                            className="dia-shop-buy-btn"
                            style={{
                              background: isEquipped
                                ? '#14532d'
                                : isOwned
                                  ? '#1d4ed8'
                                  : tick.accent,
                            }}
                            disabled={Boolean(busyTickId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleVerifiedTickAction(tick);
                            }}
                          >
                            {isBusy
                              ? '...'
                              : isEquipped
                                ? '✓ Active'
                                : isOwned
                                  ? 'Equip'
                                  : `💎 ${formatDiamondCount(tick.priceDiamonds)}`}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </>
        ) : shopSection === 'vip' ? (
          <>
            <div className="dia-vip-current-card">
              <VipBadgeCrest level={myVipLevel} size={48} compact />
              <div className="dia-vip-current-copy">
                <div className="dia-frame-preview-head">
                  <h3>Current Tier: VIP {myVipLevel}</h3>
                  <span className="dia-frame-tier-pill">₹ INR</span>
                </div>
                <p>Instant VIP upgrade · starts ₹2,000 and doubles per tier.</p>
              </div>
            </div>

            <div className="dia-shop-section-head">
              <span>VIP Tiers (1 – 12)</span>
              <span>Instant Unlock · ₹ INR</span>
            </div>

            <div className="dia-shop-grid">
              {VIP_PURCHASE_TIERS_INR.map((tier) => {
                const isBusy = buyingPackId === tier.id;
                const isUnlocked = myVipLevel >= tier.level;
                return (
                  <div
                    key={tier.id}
                    className={`dia-shop-pack-card dia-vip-card${
                      tier.level === myVipLevel ? ' is-featured' : ''
                    }`}
                  >
                    <div className="dia-shop-card-top">
                      <span
                        className="dia-shop-pack-badge"
                        style={{
                          background: `linear-gradient(135deg, ${tier.colors[0]}, ${tier.colors[1]})`,
                          color: '#0b0f19',
                        }}
                      >
                        VIP {tier.level}
                      </span>
                    </div>

                    <div className="dia-vip-art">
                      <VipBadgeCrest level={tier.level} size={56} compact />
                    </div>

                    <div className="dia-shop-pack-name">{tier.name}</div>
                    <div className="dia-shop-pack-sub">{tier.perk}</div>

                    <button
                      type="button"
                      className={`dia-shop-buy-btn${isUnlocked ? ' is-unlocked' : ''}`}
                      style={
                        isUnlocked
                          ? undefined
                          : {
                              background: `linear-gradient(135deg, ${tier.colors[0]}, ${tier.colors[1]})`,
                              color: '#0b0f19',
                            }
                      }
                      disabled={isUnlocked || Boolean(buyingPackId)}
                      onClick={() =>
                        handleBuyPack({
                          id: tier.id,
                          title: tier.name,
                          amountPaise: tier.amountPaise,
                        })
                      }
                    >
                      {isUnlocked
                        ? myVipLevel === tier.level
                          ? 'Active VIP'
                          : 'Unlocked'
                        : isBusy
                          ? 'Opening...'
                          : formatInrPrice(tier.amountPaise)}
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="dia-shop-section-head">
              <span>Diamond Packs</span>
              <span>Instant Credit · ₹ INR</span>
            </div>

        <div className="dia-shop-grid">
          {DIAMOND_TOPUP_PACKS_INR.map((pack) => {
            const isBusy = buyingPackId === pack.id;
            return (
              <div
                key={pack.id}
                className={`dia-shop-pack-card${
                  pack.badge === 'BEST VALUE' || pack.badge === 'POPULAR'
                    ? ' is-featured'
                    : ''
                }`}
              >
                <div className="dia-shop-card-top">
                  {pack.badge ? (
                    <span
                      className="dia-shop-pack-badge"
                      style={{ background: pack.accent }}
                    >
                      {pack.badge}
                    </span>
                  ) : (
                    <span className="dia-shop-pack-badge-spacer" aria-hidden="true" />
                  )}
                </div>

                <div className="dia-shop-pack-art">
                  <img
                    src={pack.stickerUrl}
                    alt={pack.title}
                    className="dia-shop-pack-img"
                    loading="lazy"
                    decoding="async"
                  />
                </div>

                <div className="dia-shop-pack-name">{pack.title}</div>
                <div className="dia-shop-pack-diamonds">
                  💎 {formatDiamondCount(pack.diamonds)}
                </div>
                <div className="dia-shop-pack-sub">{pack.subtitle}</div>

                <button
                  type="button"
                  className="dia-shop-buy-btn"
                  style={{ background: pack.accent }}
                  disabled={Boolean(buyingPackId)}
                  onClick={() => handleBuyPack(pack)}
                >
                  {isBusy
                    ? 'Opening...'
                    : `${formatInrPrice(pack.amountPaise)}`}
                </button>
              </div>
            );
          })}
        </div>

        <div className="dia-shop-stripe-footer">
          <div className="dia-shop-stripe-footer-title">
            Stripe Account Integration
          </div>
          <p className="dia-shop-stripe-footer-sub">
            {stripeConnected
              ? `Connected to Stripe (${stripeMode} mode, INR ₹). Payments are verified by Checkout + Webhook signature before crediting diamonds.`
              : 'Stripe Checkout (/api/stripe/checkout) and Webhook (/api/stripe/webhook) are active and waiting for your STRIPE_SECRET_KEY & STRIPE_WEBHOOK_SECRET keys.'}
          </p>
        </div>

            {orders.length > 0 && (
              <div className="dia-shop-orders">
                <div className="dia-shop-section-head">
                  <span>Recent Top-Up Orders</span>
                  <span>{orders.length} orders</span>
                </div>
                <div className="dia-shop-orders-list">
                  {orders.map((ord) => (
                    <div key={ord.id} className="dia-shop-order-row">
                      <div className="dia-shop-order-left">
                        <strong>+{formatDiamondCount(ord.diamonds_amount)} 💎</strong>
                        <span>
                          {formatInrPrice(ord.amount_paise)} ·{' '}
                          {ord.created_at
                            ? new Date(ord.created_at).toLocaleDateString('en-IN')
                            : 'Recent'}
                        </span>
                      </div>
                      <span className={`dia-shop-order-status is-${ord.status}`}>
                        {String(ord.status || 'pending').toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {largePreviewFrame && (() => {
        const lpOwned = ownedFrameSet.has(largePreviewFrame.id);
        const lpEquipped = equippedFrameId === largePreviewFrame.id;
        const lpBusy = busyFrameId === largePreviewFrame.id;
        return (
          <div
            className="dia-frame-lightbox-backdrop"
            onClick={() => setLargePreviewFrame(null)}
            role="dialog"
            aria-modal="true"
            aria-label={`${largePreviewFrame.name} preview`}
          >
            <div
              className="dia-frame-lightbox-card"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="dia-frame-lightbox-close"
                onClick={() => setLargePreviewFrame(null)}
                aria-label="Close preview"
              >
                ✕
              </button>

              <div className="dia-frame-lightbox-stage">
                <FramedCircleAvatar
                  src={myAvatarSrc}
                  alt={largePreviewFrame.name}
                  frameId={largePreviewFrame.id}
                  size={168}
                />
              </div>

              <span
                className="dia-shop-pack-badge"
                style={{
                  background: lpEquipped
                    ? '#16a34a'
                    : largePreviewFrame.colors?.[0] || '#38bdf8',
                }}
              >
                {lpEquipped ? 'EQUIPPED' : lpOwned ? 'OWNED' : largePreviewFrame.tier}
              </span>

              <h3 className="dia-frame-lightbox-title">{largePreviewFrame.name}</h3>
              <p className="dia-frame-lightbox-sub">{largePreviewFrame.tagline}</p>

              <div className="dia-frame-lightbox-actions">
                <button
                  type="button"
                  className="dia-shop-buy-btn"
                  style={{
                    background: lpEquipped
                      ? '#14532d'
                      : lpOwned
                        ? '#1d4ed8'
                        : largePreviewFrame.colors?.[0] || '#2563eb',
                    padding: '11px 16px',
                    fontSize: '13px',
                  }}
                  disabled={Boolean(busyFrameId)}
                  onClick={() => handleFrameAction(largePreviewFrame)}
                >
                  {lpBusy
                    ? 'Updating...'
                    : lpEquipped
                      ? '✓ Equipped (Tap to Remove)'
                      : lpOwned
                        ? 'Equip Frame'
                        : `Unlock for 💎 ${formatDiamondCount(largePreviewFrame.priceDiamonds)}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
