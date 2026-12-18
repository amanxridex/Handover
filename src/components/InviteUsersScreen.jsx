import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getAwsApiOrigin } from '../lib/supabase';
import { getStoredSessionToken } from '../services/profileService';
import { formatDiamondCount } from '../data/roomStickers';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import { CloseXIcon } from './Icons';

function MiniGemIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <polygon points="12,2 21,9 12,22 3,9" fill="#38bdf8" stroke="#bae6fd" strokeWidth="1.5" />
      <line x1="3" y1="9" x2="21" y2="9" stroke="#e0f2fe" strokeWidth="1.2" opacity="0.8" />
    </svg>
  );
}

function MiniLinkIcon({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"
        stroke="#93c5fd"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
        stroke="#93c5fd"
        strokeWidth="2"
        strokeLinecap="round"
      />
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
            <MiniGemIcon size={14} />
            <strong>{formatDiamondCount(myDiamonds)}</strong>
          </div>
          <div className="inv2-top-pill" title="Code">
            <MiniLinkIcon size={13} />
            <strong>{inviteCode}</strong>
          </div>
        </div>
      </header>

      <div className="inv2-scroll">
        {/* Hero Card (Reference 1 + 2 style) */}
        <div className="inv2-hero-card">
          <div className="inv2-hero-gift-wrap">
            <img
              src="/invite-gift-hero.webp"
              alt="Invite & Earn Luxury Gift"
              className="inv2-hero-gift-img"
            />
          </div>
          <h1 className="inv2-hero-title">
            Invite friends and earn <span>+5,000</span> more each!
          </h1>
          <p className="inv2-hero-sub">
            Invite #1 pays <strong>5,000</strong>, #2 pays <strong>10,000</strong>, #3 pays{' '}
            <strong>15,000</strong> — scaling up to <strong>100 friends</strong>!
          </p>

          <div className="inv2-stats-row">
            <div className="inv2-stat-tile">
              <strong>{totalInvites} / 100</strong>
              <span>Invited</span>
            </div>
            <div className="inv2-stat-tile">
              <strong style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                <MiniGemIcon size={16} />
                {formatDiamondCount(totalEarned)}
              </strong>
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
                      <MiniGemIcon size={12} />
                      <span>
                        {u ? `✓ +${formatDiamondCount(row.diamonds)}` : `+${formatDiamondCount(row.diamonds)}`}
                      </span>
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
