import React, { useCallback, useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import { formatChestDiamonds, ROOM_CHEST_TIERS } from '../data/roomChests';
import { getStoredSessionToken, updateCachedDiamondBalance, fetchMyAvatarFrames } from '../services/profileService';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';

export default function RoomChestDrawer({
  open,
  roomId,
  roomName,
  myUserId,
  onClose,
  onChestSummaryUpdate,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [claimingLevel, setClaimingLevel] = useState(0);
  const [toast, setToast] = useState('');

  const loadChestData = useCallback(async () => {
    if (!roomId) return;
    setLoading(true);
    try {
      const resp = await fetch(`/api/rooms/chest?roomId=${encodeURIComponent(roomId)}`);
      const json = await resp.json().catch(() => null);
      if (resp.ok && json?.ok) {
        setData(json);
        onChestSummaryUpdate?.(json);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setLoading(false);
    }
  }, [roomId, onChestSummaryUpdate]);

  useEffect(() => {
    if (!open || !roomId) return undefined;
    loadChestData();
    const t = setInterval(loadChestData, 8000);
    return () => clearInterval(t);
  }, [open, roomId, loadChestData]);

  if (!open) return null;

  const totalDiamonds = Number(data?.totalDiamonds || 0);
  const topGifters = Array.isArray(data?.topGifters) ? data.topGifters : [];
  const claims = Array.isArray(data?.claims) ? data.claims : [];
  const claimsByLevel = Object.fromEntries(claims.map((c) => [Number(c.tier_level), c]));
  const leader = topGifters[0] || null;
  const amILeader = Boolean(leader && myUserId && String(leader.sender_id) === String(myUserId));

  const handleClaim = async (tier) => {
    if (claimingLevel) return;
    const token = getStoredSessionToken();
    if (!token) {
      setToast('Please sign in to claim rewards.');
      return;
    }
    triggerLightHaptic();
    setClaimingLevel(tier.level);
    setToast('');
    try {
      const resp = await fetch('/api/rooms/chest/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': token,
        },
        body: JSON.stringify({ roomId, tierLevel: tier.level }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.ok) {
        const msgMap = {
          NOT_TOP_GIFTER: 'Only the #1 Top Gifter in this room can claim this chest!',
          CHEST_LOCKED: 'Gift more diamonds to unlock this chest.',
          ALREADY_CLAIMED: 'This chest has already been claimed.',
        };
        setToast(msgMap[json?.error] || json?.error || 'Could not claim chest.');
        return;
      }
      triggerSuccessHaptic();
      if (Number.isFinite(Number(json.diamonds))) {
        updateCachedDiamondBalance(Number(json.diamonds));
      }
      fetchMyAvatarFrames().catch(() => {});
      setToast(`Claimed ${tier.rewardSummary}!`);
      await loadChestData();
    } catch {
      setToast('Network error while claiming chest.');
    } finally {
      setClaimingLevel(0);
    }
  };

  return (
    <div className="cr-chat-backdrop" onClick={onClose} role="presentation">
      <div
        className="cr-chat-sheet cr-chest-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Room Treasure Chest"
      >
        <div className="sheet-handle" />
        <div className="cr-chat-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <img
              src="/room-chest.png"
              alt="Room Chest"
              style={{ width: 28, height: 28, objectFit: 'contain', mixBlendMode: 'lighten' }}
            />
            <span>Room Treasure Chest</span>
          </div>
          <button type="button" className="cr-chat-close" onClick={onClose}>
            Done
          </button>
        </div>

        <div className="cr-chest-hero">
          <img
            src="/room-chest.png"
            alt="Treasure Chest"
            className="cr-chest-hero-img"
          />
          <div className="cr-chest-hero-meta">
            <span className="cr-chest-hero-label">Total Gifting in {roomName || 'Room'}</span>
            <strong className="cr-chest-hero-val">
              💎 {formatChestDiamonds(totalDiamonds)}
            </strong>
            <span className="cr-chest-hero-sub">
              {leader
                ? `#1 Leader: @${leader.username || 'member'} (${formatChestDiamonds(leader.total_spent)} 💎)`
                : 'Send gifts to fill the chest & win rewards!'}
            </span>
          </div>
        </div>

        {toast && <div className="cr-chest-toast">{toast}</div>}

        <div className="cr-chest-scroll">
          <div className="cr-chest-section-title">Chest Milestones &amp; Rewards</div>
          <div className="cr-chest-tiers">
            {ROOM_CHEST_TIERS.map((tier) => {
              const pct = Math.min(100, Math.round((totalDiamonds / tier.threshold) * 100));
              const unlocked = totalDiamonds >= tier.threshold;
              const claim = claimsByLevel[tier.level] || null;
              return (
                <div
                  key={tier.level}
                  className={`cr-chest-tier-card ${unlocked ? 'is-unlocked' : ''} ${claim ? 'is-claimed' : ''}`}
                  style={{ '--chest-accent': tier.accent }}
                >
                  <div className="cr-chest-tier-head">
                    <strong>{tier.name}</strong>
                    <span className="cr-chest-tier-pill">
                      {claim
                        ? `Claimed`
                        : unlocked
                          ? 'UNLOCKED!'
                          : `${pct}%`}
                    </span>
                  </div>

                  <div className="cr-chest-bar-track">
                    <div
                      className="cr-chest-bar-fill"
                      style={{ width: `${pct}%`, background: tier.accent }}
                    />
                  </div>

                  <div className="cr-chest-bar-stats">
                    <span>
                      {formatChestDiamonds(Math.min(totalDiamonds, tier.threshold))} /{' '}
                      {formatChestDiamonds(tier.threshold)} 💎
                    </span>
                    <span className="cr-chest-reward-txt">🎁 {tier.rewardSummary}</span>
                  </div>

                  <div className="cr-chest-tier-foot">
                    {claim ? (
                      <span className="cr-chest-claimed-by">
                        Won by @{claim.winner_username || 'top gifter'}
                      </span>
                    ) : unlocked && amILeader ? (
                      <button
                        type="button"
                        className="cr-chest-claim-btn"
                        disabled={Boolean(claimingLevel)}
                        onClick={() => handleClaim(tier)}
                      >
                        {claimingLevel === tier.level ? 'Claiming...' : 'Claim Chest Reward'}
                      </button>
                    ) : unlocked ? (
                      <span className="cr-chest-lock-note">
                        Ready for #1 gifter (@{leader?.username || 'leader'})
                      </span>
                    ) : (
                      <span className="cr-chest-lock-note">
                        Gift {formatChestDiamonds(Math.max(0, tier.threshold - totalDiamonds))} 💎 more · #1 Gifter wins
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="cr-chest-section-title" style={{ marginTop: 12 }}>
            Top Room Gifters Leaderboard
          </div>
          {loading && topGifters.length === 0 ? (
            <p className="cr-chat-empty">Loading room chest stats...</p>
          ) : topGifters.length === 0 ? (
            <p className="cr-chat-empty">No gifts sent in this room yet. Be the first #1!</p>
          ) : (
            <div className="cr-chest-leaders">
              {topGifters.map((g, idx) => (
                <div key={g.sender_id} className="cr-chest-leader-row">
                  <span className={`cr-chest-rank is-r${idx + 1}`}>#{idx + 1}</span>
                  <img
                    src={g.avatar_url || avatarDefault}
                    alt={g.full_name || g.username}
                    className="cr-chest-leader-avatar"
                  />
                  <div className="cr-chest-leader-meta">
                    <strong>
                      {g.full_name || g.username || 'Member'}
                      {String(g.sender_id) === String(myUserId) ? ' (You)' : ''}
                    </strong>
                    <span>@{g.username || 'member'}</span>
                  </div>
                  <span className="cr-chest-leader-amt">
                    💎 {formatChestDiamonds(g.total_spent)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
