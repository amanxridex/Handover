import React, { useCallback, useEffect, useState } from 'react';
import { getAwsApiOrigin } from '../lib/supabase';
import { getStoredSessionToken } from '../services/profileService';
import { formatDiamondCount } from '../data/roomStickers';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';
import { BackTriangleIcon } from './Icons';

export function InviteHeroAnimatedSvg() {
  return (
    <svg
      className="invite-hero-svg"
      viewBox="0 0 360 190"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="invGlowCenter" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#6366f1" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="invArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="50%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#a855f7" />
        </linearGradient>
        <linearGradient id="invGemGrad" x1="150" y1="55" x2="210" y2="125" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#e0f2fe" />
          <stop offset="45%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>

      {/* Ambient radial pulse */}
      <circle cx="180" cy="94" r="88" fill="url(#invGlowCenter)" className="inv-svg-pulse" />

      {/* Orbiting dashed rings */}
      <circle
        cx="180"
        cy="94"
        r="64"
        stroke="url(#invArcGrad)"
        strokeWidth="1.5"
        strokeDasharray="8 6"
        opacity="0.7"
        className="inv-svg-orbit-cw"
      />
      <circle
        cx="180"
        cy="94"
        r="82"
        stroke="#38bdf8"
        strokeWidth="1"
        strokeDasharray="4 10"
        opacity="0.4"
        className="inv-svg-orbit-ccw"
      />

      {/* Animated energy beams to friend nodes */}
      <path
        d="M180 94 Q120 48 64 78"
        stroke="url(#invArcGrad)"
        strokeWidth="2"
        strokeDasharray="6 6"
        className="inv-svg-beam"
      />
      <path
        d="M180 94 Q240 48 296 78"
        stroke="url(#invArcGrad)"
        strokeWidth="2"
        strokeDasharray="6 6"
        className="inv-svg-beam"
      />
      <path
        d="M180 94 Q115 142 74 136"
        stroke="#38bdf8"
        strokeWidth="1.6"
        strokeDasharray="5 5"
        className="inv-svg-beam"
      />
      <path
        d="M180 94 Q245 142 286 136"
        stroke="#a855f7"
        strokeWidth="1.6"
        strokeDasharray="5 5"
        className="inv-svg-beam"
      />

      {/* Friend avatar nodes */}
      {[
        { cx: 64, cy: 78, c: '#38bdf8', label: '+5K', delay: '0s' },
        { cx: 296, cy: 78, c: '#facc15', label: '+10K', delay: '0.4s' },
        { cx: 74, cy: 136, c: '#4ade80', label: '+15K', delay: '0.8s' },
        { cx: 286, cy: 136, c: '#c084fc', label: '+20K', delay: '1.2s' },
      ].map((n, idx) => (
        <g key={idx} className="inv-svg-node" style={{ animationDelay: n.delay }}>
          <circle cx={n.cx} cy={n.cy} r="20" fill="#0f172a" stroke={n.c} strokeWidth="2" />
          <text
            x={n.cx}
            y={n.cy + 4}
            textAnchor="middle"
            fill="#f8fafc"
            fontSize="10.5"
            fontWeight="800"
          >
            {n.label}
          </text>
        </g>
      ))}

      {/* Center floating 3D Diamond */}
      <g className="inv-svg-center-gem">
        <polygon
          points="180,54 214,82 180,130 146,82"
          fill="url(#invGemGrad)"
          stroke="#bae6fd"
          strokeWidth="1.8"
        />
        <polygon points="180,54 198,82 180,130 162,82" fill="#ffffff" opacity="0.22" />
        <line x1="146" y1="82" x2="214" y2="82" stroke="#e0f2fe" strokeWidth="1.4" opacity="0.8" />
      </g>

      {/* Twinkling stars */}
      {[
        { x: 122, y: 34, d: '0.1s' },
        { x: 242, y: 38, d: '0.6s' },
        { x: 135, y: 162, d: '1.0s' },
        { x: 230, y: 158, d: '0.3s' },
      ].map((s, idx) => (
        <path
          key={idx}
          d={`M${s.x} ${s.y - 6} L${s.x + 1.6} ${s.y - 1.6} L${s.x + 6} ${s.y} L${s.x + 1.6} ${s.y + 1.6} L${s.x} ${s.y + 6} L${s.x - 1.6} ${s.y + 1.6} L${s.x - 6} ${s.y} L${s.x - 1.6} ${s.y - 1.6} Z`}
          fill="#fde047"
          className="inv-svg-star"
          style={{ animationDelay: s.d }}
        />
      ))}
    </svg>
  );
}

export default function InviteUsersScreen({ currentUser, onBack }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [copied, setCopied] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [claimingCode, setClaimingCode] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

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
  const totalInvites = Number(data?.totalInvites || 0);
  const totalEarned = Number(data?.totalDiamondsEarned || 0);
  const nextReward = Number(data?.nextRewardDiamonds || (totalInvites + 1) * 5000);
  const referrals = Array.isArray(data?.referrals) ? data.referrals : [];

  const milestones = Array.from({ length: 6 }, (_, idx) => {
    const step = idx + 1;
    return {
      step,
      diamonds: step * 5000,
      unlocked: totalInvites >= step,
      isNext: totalInvites + 1 === step,
    };
  });

  const handleCopy = async (text, kind) => {
    triggerLightHaptic();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(''), 1800);
    } catch {
      setStatusMsg(`Share link: ${text}`);
    }
  };

  const handleNativeShare = async () => {
    triggerSuccessHaptic();
    const shareText = `Join me on Handover! Download the APK & sign up with my invite link (${inviteCode}) to join live audio rooms: ${inviteUrl}`;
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
    handleCopy(inviteUrl, 'link');
  };

  const handleApplyInviteCode = async (e) => {
    e.preventDefault();
    const clean = manualCode.trim();
    if (!clean || claimingCode) return;
    const token = getStoredSessionToken();
    if (!token) return;
    setClaimingCode(true);
    setStatusMsg('');
    try {
      const res = await fetch(`${apiBase}/api/referrals/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': token,
        },
        body: JSON.stringify({ inviteCode: clean }),
      });
      const json = await res.json().catch(() => null);
      if (json?.ok && !json.already_claimed) {
        triggerSuccessHaptic();
        setStatusMsg(
          `Applied @${json.referrer_username || clean}'s invite! They earned +${formatDiamondCount(json.reward_diamonds)} 💎.`
        );
        setManualCode('');
      } else if (json?.already_claimed) {
        setStatusMsg('You already claimed an invite referral.');
      } else {
        setStatusMsg(json?.error || 'Invalid invite code.');
      }
    } catch {
      setStatusMsg('Could not apply invite code.');
    } finally {
      setClaimingCode(false);
    }
  };

  return (
    <section className="invite-screen" aria-label="Invite Friends & Earn Diamonds">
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
        <h1 className="daily-dia-heading">Invite &amp; Earn 💎</h1>
        <div className="daily-dia-balance-pill">
          <span>👥</span>
          <strong>{totalInvites}</strong>
        </div>
      </header>

      <div className="invite-scroll">
        {/* Animated SVG Hero Banner */}
        <div className="invite-hero-card">
          <InviteHeroAnimatedSvg />
          <h2 className="invite-hero-title">
            Invite Friends, Earn <span>+5,000 💎</span> More Every Time
          </h2>
          <p className="invite-hero-sub">
            1st invite gives <strong>5,000 💎</strong>, 2nd gives <strong>10,000 💎</strong>, 3rd gives{' '}
            <strong>15,000 💎</strong> — and keeps scaling by +5K forever!
          </p>
          <div className="invite-stats-strip">
            <div className="invite-stat-box">
              <span>Invites</span>
              <strong>{totalInvites}</strong>
            </div>
            <div className="invite-stat-box">
              <span>Earned</span>
              <strong>💎 {formatDiamondCount(totalEarned)}</strong>
            </div>
            <div className="invite-stat-box is-highlight">
              <span>Next Invite</span>
              <strong>+{formatDiamondCount(nextReward)} 💎</strong>
            </div>
          </div>
        </div>

        {/* Share Link & Code Card */}
        <div className="invite-share-card">
          <div className="invite-code-row">
            <div>
              <span className="invite-code-label">YOUR INVITE CODE</span>
              <strong className="invite-code-val">{inviteCode}</strong>
            </div>
            <button
              type="button"
              className="invite-copy-btn"
              onClick={() => handleCopy(inviteCode, 'code')}
            >
              {copied === 'code' ? '✓ Copied' : 'Copy Code'}
            </button>
          </div>

          <div className="invite-link-preview">{inviteUrl}</div>

          <div className="invite-share-actions">
            <button
              type="button"
              className="invite-primary-share-btn"
              onClick={handleNativeShare}
            >
              🚀 Share Invite Link
            </button>
            <button
              type="button"
              className="invite-secondary-share-btn"
              onClick={() => handleCopy(inviteUrl, 'link')}
            >
              {copied === 'link' ? '✓ Link Copied' : 'Copy Link'}
            </button>
          </div>
        </div>

        {/* Progressive Milestone Ladder */}
        <div className="invite-milestones-card">
          <div className="dia-shop-section-head">
            <span>Reward Ladder</span>
            <span>+5,000 💎 / invite</span>
          </div>
          <div className="invite-milestones-grid">
            {milestones.map((m) => (
              <div
                key={m.step}
                className={`invite-milestone-tile${m.unlocked ? ' is-unlocked' : ''}${
                  m.isNext ? ' is-next' : ''
                }`}
              >
                <span className="invite-ms-step">Invite #{m.step}</span>
                <strong className="invite-ms-amt">+{formatDiamondCount(m.diamonds)} 💎</strong>
                <span className="invite-ms-status">
                  {m.unlocked ? '✓ Claimed' : m.isNext ? 'Next Goal' : 'Locked'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Fallback: Enter a Friend's Invite Code */}
        <form className="invite-apply-card" onSubmit={handleApplyInviteCode}>
          <span className="invite-code-label">HAVE A FRIEND&apos;S INVITE CODE?</span>
          <div className="invite-apply-row">
            <input
              type="text"
              className="invite-apply-input"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Enter invite code (e.g. MADHAV)"
            />
            <button
              type="submit"
              className="invite-copy-btn"
              disabled={!manualCode.trim() || claimingCode}
            >
              {claimingCode ? '...' : 'Apply'}
            </button>
          </div>
          {statusMsg && <p className="invite-status-msg">{statusMsg}</p>}
        </form>

        {/* Invited Friends List */}
        <div className="invite-list-card">
          <div className="dia-shop-section-head">
            <span>Your Invited Friends ({referrals.length})</span>
            <span>Auto-Tracked</span>
          </div>
          {loading ? (
            <p className="invite-empty-copy">Loading invite history...</p>
          ) : referrals.length === 0 ? (
            <p className="invite-empty-copy">
              No friends joined yet. Share your link — even if they download the APK from{' '}
              <strong>playstax.xyz</strong>, our deferred tracker credits you automatically!
            </p>
          ) : (
            <div className="invite-friends-list">
              {referrals.map((item) => (
                <div key={item.id} className="invite-friend-row">
                  <div className="invite-friend-left">
                    <span className="invite-friend-num">#{item.invite_number}</span>
                    <div>
                      <strong>{item.referred_full_name || item.referred_username}</strong>
                      <span>@{item.referred_username}</span>
                    </div>
                  </div>
                  <span className="invite-friend-reward">
                    +{formatDiamondCount(item.reward_diamonds)} 💎
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
