import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getAwsApiOrigin } from '../lib/supabase';
import { getStoredSessionToken } from '../services/profileService';
import { formatDiamondCount } from '../data/roomStickers';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import { CloseXIcon } from './Icons';

export function InviteGiftEmblemSvg() {
  return (
    <svg
      className="invite-emblem-svg"
      viewBox="0 0 180 124"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="invEmblemGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fb7185" stopOpacity="0.48" />
          <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="invBoxBody" x1="60" y1="54" x2="120" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#9f1239" />
        </linearGradient>
        <linearGradient id="invBoxLid" x1="54" y1="36" x2="126" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>

      <circle cx="90" cy="64" r="56" fill="url(#invEmblemGlow)" className="inv-svg-pulse" />

      {/* Left & Right Golden Laurel Leaves */}
      <g fill="#facc15" opacity="0.88">
        <ellipse cx="40" cy="78" rx="6" ry="3" transform="rotate(-35 40 78)" />
        <ellipse cx="33" cy="64" rx="6.5" ry="3" transform="rotate(-15 33 64)" />
        <ellipse cx="36" cy="50" rx="6" ry="3" transform="rotate(15 36 50)" />
        <ellipse cx="46" cy="38" rx="5.5" ry="2.8" transform="rotate(35 46 38)" />

        <ellipse cx="140" cy="78" rx="6" ry="3" transform="rotate(35 140 78)" />
        <ellipse cx="147" cy="64" rx="6.5" ry="3" transform="rotate(15 147 64)" />
        <ellipse cx="144" cy="50" rx="6" ry="3" transform="rotate(-15 144 50)" />
        <ellipse cx="134" cy="38" rx="5.5" ry="2.8" transform="rotate(-35 134 38)" />
      </g>

      {/* Floating Gift Box */}
      <g className="inv-svg-center-gem">
        <rect x="64" y="54" width="52" height="44" rx="10" fill="url(#invBoxBody)" stroke="#fda4af" strokeWidth="1.5" />
        <rect x="85" y="54" width="10" height="44" fill="#fde047" opacity="0.92" />
        <g transform="rotate(-8 90 48)">
          <rect x="59" y="39" width="62" height="15" rx="6" fill="url(#invBoxLid)" stroke="#fef08a" strokeWidth="1.2" />
          <path d="M90 39 C81 24 68 28 74 39 Z" fill="#fef08a" />
          <path d="M90 39 C99 24 112 28 106 39 Z" fill="#fde047" />
        </g>
        {/* Diamond emerging from top */}
        <polygon points="90,14 102,25 90,38 78,25" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.4" />
      </g>

      {/* Twinkling stars */}
      <path d="M52 24 L53.5 28 L57.5 29.5 L53.5 31 L52 35 L50.5 31 L46.5 29.5 L50.5 28 Z" fill="#fde047" className="inv-svg-star" />
      <path d="M128 22 L129.5 26 L133.5 27.5 L129.5 29 L128 33 L126.5 29 L122.5 27.5 L126.5 26 Z" fill="#7dd3fc" className="inv-svg-star" style={{ animationDelay: '0.7s' }} />
    </svg>
  );
}

export default function InviteUsersScreen({ currentUser, onBack }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [copied, setCopied] = useState(false);
  const [ladderFilter, setLadderFilter] = useState('all'); // all | claimed

  const apiBase = getAwsApiOrigin();

  const loadReferrals = useCallback(async () => {
    const token = getStoredSessionToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${apiBase}/api/referrals/me`, {
        headers: { 'x-session-token': token },
      });
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        setData(json);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    loadReferrals();
  }, [loadReferrals]);

  const inviteCode =
    data?.inviteCode ||
    String(currentUser?.username || 'HANDOVER')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 10);
  const inviteUrl = data?.inviteUrl || `https://handover.playstax.xyz/r/${inviteCode}`;
  const myDiamonds = Number.isFinite(Number(data?.diamonds))
    ? Number(data.diamonds)
    : Number(currentUser?.diamonds || 0);
  const totalInvites = Number(data?.totalInvites || 0);
  const totalEarned = Number(data?.totalDiamondsEarned || 0);
  const referrals = Array.isArray(data?.referrals) ? data.referrals : [];

  const referralsByStep = useMemo(() => {
    const map = new Map();
    for (const r of referrals) {
      const num = Number(r?.invite_number || 0);
      if (num >= 1) map.set(num, r);
    }
    return map;
  }, [referrals]);

  const ladderRows = useMemo(() => {
    const rows = Array.from({ length: 100 }, (_, idx) => {
      const step = idx + 1;
      const claimedUser = referralsByStep.get(step) || null;
      return {
        step,
        diamonds: step * 5000,
        claimedUser,
        unlocked: Boolean(claimedUser) || totalInvites >= step,
        isNext: !claimedUser && totalInvites + 1 === step,
      };
    });
    if (ladderFilter === 'claimed') {
      return rows.filter((r) => Boolean(r.claimedUser));
    }
    return rows;
  }, [referralsByStep, totalInvites, ladderFilter]);

  const handleCopyLink = async () => {
    triggerLightHaptic();
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleShare = async () => {
    triggerSuccessHaptic();
    const shareText = `Join me on Handover! Download the APK & sign up with my invite link (${inviteCode}): ${inviteUrl}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join Handover App',
          text: shareText,
          url: inviteUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    handleCopyLink();
  };

  return (
    <section className="inv2-screen" aria-label="Invite Friends">
      {/* Top Bar matching reference */}
      <header className="inv2-topbar">
        <button
          type="button"
          className="inv2-close-btn"
          onClick={() => {
            triggerLightHaptic();
            onBack?.();
          }}
          aria-label="Close"
        >
          <CloseXIcon size={16} color="#FFFFFF" />
        </button>

        <div className="inv2-top-pills">
          <div className="inv2-top-pill" title="Your Diamond Balance">
            <span>💎</span>
            <strong>{formatDiamondCount(myDiamonds)}</strong>
          </div>
          <div className="inv2-top-pill" title="Code">
            <span>🔗</span>
            <strong>{inviteCode}</strong>
          </div>
        </div>
      </header>

      <div className="inv2-scroll">
        {/* Hero Card (Reference 1 + 2 style) */}
        <div className="inv2-hero-card">
          <InviteGiftEmblemSvg />
          <h1 className="inv2-hero-title">
            Invite friends and earn <span>+5,000 💎</span> more each!
          </h1>
          <p className="inv2-hero-sub">
            Invite #1 pays <strong>5,000 💎</strong>, #2 pays <strong>10,000 💎</strong>, #3 pays{' '}
            <strong>15,000 💎</strong> — scaling up to <strong>100 friends</strong>!
          </p>

          <div className="inv2-stats-row">
            <div className="inv2-stat-tile">
              <strong>{totalInvites} / 100</strong>
              <span>Invited</span>
            </div>
            <div className="inv2-stat-tile">
              <strong>💎 {formatDiamondCount(totalEarned)}</strong>
              <span>Earned</span>
            </div>
          </div>

          <div className="inv2-cta-row">
            <button
              type="button"
              className="inv2-invite-btn"
              onClick={handleShare}
            >
              Invite
            </button>
            <button
              type="button"
              className="inv2-copy-square-btn"
              onClick={handleCopyLink}
              aria-label="Copy invite link"
              title="Copy invite link"
            >
              {copied ? '✓' : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <rect x="9" y="9" width="11" height="11" rx="2.5" stroke="#FFFFFF" strokeWidth="2" />
                  <path d="M6 15H5C3.9 15 3 14.1 3 13V5C3 3.9 3.9 3 5 3H13C14.1 3 15 3.9 15 5V6" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
                </svg>
              )}
            </button>
          </div>
          {copied && <div className="inv2-copied-note">Invite link copied: {inviteUrl}</div>}
        </div>

        {/* 3-Step Checklist (Reference 2 style) */}
        <div className="inv2-steps-card">
          <div className="inv2-step-row">
            <span className="inv2-step-num">1</span>
            <div>
              <strong>Share your invite</strong>
              <p>Send your link ({inviteCode}) to friends to download the APK from playstax.xyz.</p>
            </div>
          </div>
          <div className="inv2-step-row">
            <span className="inv2-step-num">2</span>
            <div>
              <strong>They sign up on Handover</strong>
              <p>Your code locks automatically from the link (or they enter it at signup).</p>
            </div>
          </div>
          <div className="inv2-step-row">
            <span className="inv2-step-num">3</span>
            <div>
              <strong>Unlock your diamond reward</strong>
              <p>Every signup unlocks the next tier up to Invite #100 (5,00,000 💎).</p>
            </div>
          </div>
        </div>

        {/* 1-100 Reward Ladder + Invited Usernames (Reference 1 + 3 style) */}
        <div className="inv2-ladder-section">
          <div className="inv2-ladder-head">
            <h2>Reward Ladder (1 – 100)</h2>
            <div className="inv2-filter-pills">
              <button
                type="button"
                className={`inv2-filter-pill${ladderFilter === 'all' ? ' is-active' : ''}`}
                onClick={() => setLadderFilter('all')}
              >
                All (100)
              </button>
              <button
                type="button"
                className={`inv2-filter-pill${ladderFilter === 'claimed' ? ' is-active' : ''}`}
                onClick={() => setLadderFilter('claimed')}
              >
                Claimed ({totalInvites})
              </button>
            </div>
          </div>

          <div className="inv2-ladder-list">
            {loading && ladderRows.length === 0 ? (
              <div className="inv2-empty-row">Loading 100-tier reward ladder...</div>
            ) : ladderRows.length === 0 ? (
              <div className="inv2-empty-row">
                No claimed invites yet. Share your link to unlock Invite #1 (+5,000 💎)!
              </div>
            ) : (
              ladderRows.map((row) => {
                const u = row.claimedUser;
                return (
                  <div
                    key={row.step}
                    className={`inv2-ladder-row${u ? ' is-claimed' : ''}${row.isNext ? ' is-next' : ''}`}
                  >
                    <div className="inv2-ladder-left">
                      {u ? (
                        u.referred_avatar_url ? (
                          <img
                            src={u.referred_avatar_url}
                            alt={u.referred_username || 'friend'}
                            className="inv2-friend-avatar"
                          />
                        ) : (
                          <span className="inv2-friend-avatar-fallback">
                            {(u.referred_username || u.referred_full_name || '?').slice(0, 1).toUpperCase()}
                          </span>
                        )
                      ) : (
                        <span className="inv2-tier-num">#{row.step}</span>
                      )}

                      <div className="inv2-ladder-copy">
                        {u ? (
                          <>
                            <strong>@{u.referred_username}</strong>
                            <span>
                              Invite #{row.step} · {u.referred_full_name || 'Joined'}
                            </span>
                          </>
                        ) : (
                          <>
                            <strong>Invite #{row.step}</strong>
                            <span>{row.isNext ? 'Next reward goal' : 'Waiting for friend'}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className={`inv2-reward-pill${u ? ' is-claimed' : ''}`}>
                      {u ? `✓ +${formatDiamondCount(row.diamonds)} 💎` : `+${formatDiamondCount(row.diamonds)} 💎`}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
