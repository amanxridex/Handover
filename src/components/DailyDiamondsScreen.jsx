import React, { useEffect, useState } from 'react';
import {
  DAILY_DIAMOND_REWARDS,
  getRewardForDay,
  TOTAL_30_DAY_DIAMONDS,
} from '../data/dailyDiamondsSchedule';
import { formatDiamondCount } from '../data/roomStickers';
import {
  claimDailyDiamondsReward,
  fetchDailyDiamondStatus,
  getCachedDailyDiamondStatus,
  getCachedDiamondBalance,
} from '../services/profileService';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import { BackTriangleIcon } from './Icons';

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export default function DailyDiamondsScreen({ currentUser, onBack }) {
  const [status, setStatus] = useState(() => getCachedDailyDiamondStatus());
  const [loading, setLoading] = useState(() => !getCachedDailyDiamondStatus());
  const [claiming, setClaiming] = useState(false);
  const [claimBanner, setClaimBanner] = useState('');
  const [resetRemainingMs, setResetRemainingMs] = useState(() =>
    getCachedDailyDiamondStatus()?.next_reset_ms || 0
  );

  useEffect(() => {
    let active = true;
    fetchDailyDiamondStatus()
      .then((res) => {
        if (!active) return;
        if (res) {
          setStatus(res);
          setResetRemainingMs(Number(res.next_reset_ms) || 0);
        }
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!status?.claimed_today || resetRemainingMs <= 0) return undefined;
    const t = setInterval(() => {
      setResetRemainingMs((prev) => Math.max(0, prev - 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [status?.claimed_today, resetRemainingMs]);

  const balance = Number.isFinite(Number(status?.diamonds))
    ? Number(status.diamonds)
    : Number.isFinite(Number(currentUser?.diamonds))
      ? Number(currentUser.diamonds)
      : getCachedDiamondBalance();

  const claimedToday = Boolean(status?.claimed_today);
  const currentDay = Math.max(0, Math.min(30, Number(status?.current_day) || 0));
  const nextClaimDay = Math.max(
    1,
    Math.min(
      30,
      Number(status?.next_claim_day) || (claimedToday ? currentDay || 1 : currentDay >= 30 ? 1 : currentDay + 1)
    )
  );
  const nextRewardObj = getRewardForDay(nextClaimDay);
  const nextRewardAmt = Number(status?.next_reward_amount) || nextRewardObj.diamonds;
  const streakCount = Number(status?.streak) || 0;
  const totalEarned = Number(status?.total_claimed_diamonds) || 0;

  // How many days completed inside the current 30-day board
  const completedCount =
    !claimedToday && currentDay >= 30 ? 0 : currentDay;
  const progressPct = Math.round((completedCount / 30) * 100);

  const handleClaim = async () => {
    if (claiming || claimedToday) return;
    triggerLightHaptic();
    setClaiming(true);
    try {
      const res = await claimDailyDiamondsReward();
      if (res?.ok) {
        triggerSuccessHaptic();
        setStatus(res);
        setResetRemainingMs(Number(res.next_reset_ms) || 86400000);
        setClaimBanner(`+${formatDiamondCount(res.awarded)} 💎 claimed for Day ${res.claimed_day}!`);
        setTimeout(() => setClaimBanner(''), 3400);
      } else if (res?.error === 'ALREADY_CLAIMED_TODAY') {
        setStatus((prev) => ({ ...(prev || {}), ...res, ok: true, claimed_today: true }));
        setResetRemainingMs(Number(res.next_reset_ms) || 0);
        setClaimBanner('Already claimed today! Come back tomorrow.');
        setTimeout(() => setClaimBanner(''), 2800);
      } else {
        setClaimBanner(res?.error || 'Could not claim today.');
        setTimeout(() => setClaimBanner(''), 2800);
      }
    } catch (err) {
      setClaimBanner(err?.message || 'Could not claim daily reward.');
      setTimeout(() => setClaimBanner(''), 2800);
    } finally {
      setClaiming(false);
    }
  };

  return (
    <section className="daily-dia-screen" aria-label="30-Day Daily Diamond Rewards">
      <header className="daily-dia-topbar">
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

        <h1 className="daily-dia-heading">Daily Rewards</h1>

        <div className="daily-dia-balance-pill" title="Your Diamond Balance">
          <span>💎</span>
          <strong>{formatDiamondCount(balance)}</strong>
        </div>
      </header>

      <div className="daily-dia-scroll">
        {claimBanner && (
          <div className="daily-dia-banner-toast" role="status" aria-live="polite">
            {claimBanner}
          </div>
        )}

        {/* Hero Summary Card */}
        <div className="daily-dia-hero-card">
          <div className="daily-dia-hero-top">
            <img
              src={nextRewardObj.stickerUrl || '/stickers/gem.webp'}
              alt="Daily Reward"
              className="daily-dia-hero-sticker"
            />
            <div className="daily-dia-hero-info">
              <div className="daily-dia-chips">
                <span className="daily-dia-chip is-streak">
                  🔥 {streakCount} Day Streak
                </span>
                <span className="daily-dia-chip">
                  Day {completedCount} / 30
                </span>
              </div>
              <h2 className="daily-dia-hero-title">30-Day Login Calendar</h2>
              <p className="daily-dia-hero-sub">
                Start at <strong>100 💎</strong> on Day 1 and earn up to{' '}
                <strong>{formatDiamondCount(TOTAL_30_DAY_DIAMONDS)} 💎</strong> over 30 days.
              </p>
            </div>
          </div>

          <div className="daily-dia-progress-wrap" aria-label={`Progress ${completedCount} of 30 days`}>
            <div className="daily-dia-progress-bar">
              <div
                className="daily-dia-progress-fill"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
            <div className="daily-dia-progress-meta">
              <span>{completedCount} of 30 Days Claimed</span>
              <span>Total Won: 💎 {formatDiamondCount(totalEarned)}</span>
            </div>
          </div>

          {claimedToday ? (
            <div className="daily-dia-claimed-cta">
              <strong>✓ Day {currentDay} Claimed Today</strong>
              <span>Next reward unlocks in {formatCountdown(resetRemainingMs)}</span>
            </div>
          ) : (
            <button
              type="button"
              className="daily-dia-claim-btn"
              disabled={claiming || loading}
              onClick={handleClaim}
            >
              {loading
                ? 'Checking Reward...'
                : claiming
                  ? 'Claiming...'
                  : `Claim Day ${nextClaimDay} · +${formatDiamondCount(nextRewardAmt)} 💎`}
            </button>
          )}
        </div>

        {/* 30-Day Check-In Grid */}
        <div className="daily-dia-section-head">
          <span>Day 1 – Day 30 Rewards</span>
          <span>Tap Today&apos;s Card to Claim</span>
        </div>

        <div className="daily-dia-grid">
          {DAILY_DIAMOND_REWARDS.map((item) => {
            const isClaimed = item.day <= completedCount;
            const isToday = !claimedToday && item.day === nextClaimDay;
            const isGrandFinale = item.day === 30;

            return (
              <button
                key={item.day}
                type="button"
                disabled={!isToday || claiming || loading}
                onClick={() => {
                  if (isToday) handleClaim();
                }}
                className={[
                  'daily-dia-card',
                  isClaimed ? 'is-claimed' : isToday ? 'is-today' : 'is-locked',
                  item.isMilestone ? 'is-milestone' : '',
                  isGrandFinale ? 'is-finale' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="daily-dia-card-top">
                  <span className="daily-dia-day-tag">Day {item.day}</span>
                  <span className="daily-dia-state-pill">
                    {isClaimed ? '✓' : isToday ? 'TODAY' : 'LOCK'}
                  </span>
                </div>

                <img
                  src={item.stickerUrl}
                  alt={item.label}
                  loading="lazy"
                  decoding="async"
                  className="daily-dia-card-img"
                />

                <div className="daily-dia-card-amt">
                  💎 {formatDiamondCount(item.diamonds)}
                </div>

                {(item.isMilestone || isToday || isClaimed) && (
                  <div className="daily-dia-card-foot">
                    {isClaimed ? 'Claimed' : isToday ? 'Tap to Claim' : item.label}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
