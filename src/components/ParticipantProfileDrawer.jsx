import React, { useEffect, useMemo, useState } from 'react';
import { formatDiamondCount, ROOM_STICKERS, STICKER_PACKS } from '../data/roomStickers';
import { getRoomParticipantProfile } from '../services/privateCallsService';
import { fetchUserActiveTags } from '../services/profileService';
import { triggerLightHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';
import { AvatarFrameOverlay } from './AvatarFrameRing';
import VerifiedTickBadge from './VerifiedTickBadge';

export default function ParticipantProfileDrawer({
  roomId,
  participant,
  myUserId,
  myRole,
  myDiamonds = 10000,
  isPermanentRoom = false,
  outgoingRequest,
  onRequestCall,
  onCancelCall,
  onSendSticker,
  onModerate,
  onOpenFullProfile,
  onClose,
}) {
  const [profile, setProfile] = useState(null);
  const [userTags, setUserTags] = useState([]);
  const [busyAction, setBusyAction] = useState(false);
  const [activePack, setActivePack] = useState('all');
  const [, setCatalogVersion] = useState(0);

  useEffect(() => {
    const onCat = () => setCatalogVersion((v) => v + 1);
    window.addEventListener('handover-economy-catalog-updated', onCat);
    return () => window.removeEventListener('handover-economy-catalog-updated', onCat);
  }, []);

  const regularStickers = useMemo(
    () => ROOM_STICKERS.filter((s) => !s.isBigGift),
    []
  );

  const visiblePacks = useMemo(
    () =>
      STICKER_PACKS.filter(
        (pk) => pk.id === 'all' || regularStickers.some((s) => s.pack === pk.id)
      ),
    [regularStickers]
  );

  const visibleStickers = useMemo(() => {
    if (activePack === 'all') return regularStickers;
    return regularStickers.filter((s) => s.pack === activePack);
  }, [activePack, regularStickers]);

  const isSelf = participant?.user_id === myUserId;
  const isMod = myRole === 'host' || myRole === 'admin';
  const canModerateTarget =
    isMod &&
    !isSelf &&
    participant?.role !== 'host' &&
    !(myRole === 'admin' && participant?.role === 'admin');

  const isPendingToThisUser =
    outgoingRequest?.status === 'pending' &&
    outgoingRequest?.receiver_id === participant?.user_id;

  useEffect(() => {
    let active = true;
    setProfile(null);
    setUserTags([]);
    if (!roomId || !participant?.user_id) return undefined;
    getRoomParticipantProfile(roomId, participant.user_id)
      .then((data) => {
        if (active && data) setProfile(data);
      })
      .catch(() => {});
    fetchUserActiveTags(participant.user_id)
      .then((tags) => {
        if (active && Array.isArray(tags)) setUserTags(tags);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [roomId, participant?.user_id]);

  if (!participant) return null;

  const displayName = profile?.full_name || participant.full_name || 'Member';
  const username = profile?.username || participant.username || 'member';
  const avatar = profile?.avatar_url || participant.avatar_url || avatarDefault;
  const bio = profile?.bio || '';
  const online = profile ? Boolean(profile.online) : true;
  const roleLabel = (profile?.room_role || participant.role || 'listener').toUpperCase();
  const isBusy = Boolean(profile?.is_busy) && !isPendingToThisUser;
  const equippedFrameId =
    participant?.equipped_frame_id || profile?.equipped_frame_id || '';

  return (
    <div
      className="ppd-backdrop"
      onClick={() => onClose?.()}
      role="presentation"
    >
      <div
        className="ppd-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`${displayName} profile`}
      >
        <div className="sheet-handle" />

        <div className="ppd-top-row">
          <div
            className="ppd-avatar-wrap"
            style={{ cursor: onOpenFullProfile ? 'pointer' : 'default' }}
            onClick={() => {
              if (!onOpenFullProfile) return;
              triggerLightHaptic();
              onOpenFullProfile({
                id: participant.user_id,
                username,
                fullName: displayName,
                avatar,
              });
            }}
            title="Open full profile"
          >
            <img src={avatar} alt={displayName} className="ppd-avatar" />
            <AvatarFrameOverlay frameId={equippedFrameId} />
            {online && <span className="ppd-online-dot" aria-label="Online" />}
          </div>
          <div
            className="ppd-identity"
            style={{ cursor: onOpenFullProfile ? 'pointer' : 'default' }}
            onClick={() => {
              if (!onOpenFullProfile) return;
              triggerLightHaptic();
              onOpenFullProfile({
                id: participant.user_id,
                username,
                fullName: displayName,
                avatar,
              });
            }}
          >
            <div className="ppd-name-row">
              <h2 className="ppd-name">{displayName}</h2>
              <VerifiedTickBadge
                tickId={participant?.equipped_tick_id || profile?.equipped_tick_id || ''}
                size={16}
              />
              <span className="ppd-role-pill">{roleLabel}</span>
            </div>
            <div className="ppd-handle">
              @{username} · {online ? 'Online' : 'Offline'} · View Profile →
            </div>
          </div>
          <button
            type="button"
            className="ppd-close-btn"
            onClick={() => onClose?.()}
            aria-label="Close profile"
          >
            ✕
          </button>
        </div>

        {bio ? <p className="ppd-bio">{bio}</p> : null}

        {userTags.length > 0 && (
          <div className="profile-ref-tags-wrap" style={{ marginBottom: 10 }} aria-label="User Tags">
            {userTags.slice(0, 12).map((tag) => (
              <img
                key={tag.id}
                src={tag.svg_url || tag.svgUrl}
                alt={tag.name}
                title={`${tag.name} (${tag.category})`}
                className="profile-ref-tag-svg"
              />
            ))}
          </div>
        )}

        {!isSelf && onSendSticker && (
          <div className="ppd-sticker-section">
            <div className="ppd-sticker-head">
              <span className="ppd-mod-label">Send Sticker to @{username}</span>
              <span className="ppd-diamond-balance-pill" title="Your diamond balance">
                💎 {formatDiamondCount(myDiamonds)}
              </span>
            </div>
            <div className="ppd-sticker-packs" role="tablist" aria-label="Sticker packs">
              {visiblePacks.map((pk) => (
                <button
                  key={pk.id}
                  type="button"
                  role="tab"
                  aria-selected={activePack === pk.id}
                  className={`ppd-pack-pill ${activePack === pk.id ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    setActivePack(pk.id);
                  }}
                >
                  <span>{pk.badge}</span>
                  <span>{pk.label}</span>
                </button>
              ))}
            </div>
            <div className="ppd-sticker-grid" role="list" aria-label="Stickers">
              {visibleStickers.map((sticker) => {
                const canAfford = myDiamonds >= sticker.cost;
                return (
                  <button
                    key={sticker.id}
                    type="button"
                    className={`ppd-sticker-btn ${sticker.tier ? `is-${sticker.tier}` : ''} ${sticker.isBigGift ? 'is-big-gift' : ''} ${canAfford ? '' : 'is-unaffordable'}`}
                    title={`Send ${sticker.label} (${formatDiamondCount(sticker.cost)} diamonds) to @${username}`}
                    onClick={() => {
                      triggerLightHaptic();
                      onSendSticker(participant, sticker);
                    }}
                  >
                    {sticker.isBigGift && (
                      <span className="ppd-big-gift-badge">FULL ROOM</span>
                    )}
                    <img
                      src={sticker.url}
                      alt={sticker.label}
                      className="ppd-sticker-img"
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="ppd-sticker-label">{sticker.label}</span>
                    <span className="ppd-sticker-cost">💎 {formatDiamondCount(sticker.cost)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!isSelf && (
          <div className="ppd-call-section">
            {isPendingToThisUser ? (
              <div className="ppd-waiting-box">
                <span className="ppd-waiting-text">Calling @{username}... Waiting for response</span>
                <button
                  type="button"
                  className="ppd-cancel-call-btn"
                  disabled={busyAction}
                  onClick={async () => {
                    triggerLightHaptic();
                    setBusyAction(true);
                    try {
                      await onCancelCall?.(outgoingRequest);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                >
                  Cancel Request
                </button>
              </div>
            ) : isBusy ? (
              <div className="ppd-busy-pill">User is currently busy</div>
            ) : (
              <button
                type="button"
                className="ppd-call-btn"
                disabled={busyAction || Boolean(outgoingRequest)}
                onClick={async () => {
                  triggerLightHaptic();
                  setBusyAction(true);
                  try {
                    await onRequestCall?.(participant);
                  } finally {
                    setBusyAction(false);
                  }
                }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M5.5 4.5H9.2L10.9 8.8L8.6 10.3C9.6 12.4 11.6 14.4 13.7 15.4L15.2 13.1L19.5 14.8V18.5C19.5 19.6 18.6 20.5 17.5 20.5C10.3 20.1 3.9 13.7 3.5 6.5C3.5 5.4 4.4 4.5 5.5 4.5Z"
                    stroke="#FFFFFF"
                    strokeWidth="1.9"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>
                  {outgoingRequest ? 'Another call request pending' : 'Request 1:1 Call'}
                </span>
              </button>
            )}
          </div>
        )}

        {canModerateTarget && (
          <div className="ppd-mod-section">
            <div className="ppd-mod-label">Host / Admin Controls</div>
            <div className="ppd-mod-grid">
              {participant.role === 'listener' ? (
                <button
                  type="button"
                  className="ppd-mod-btn is-promote"
                  onClick={() => onModerate?.(participant, 'promote_speaker')}
                >
                  Invite to Stage
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="ppd-mod-btn"
                    onClick={() => onModerate?.(participant, 'mute_speaker')}
                  >
                    Mute Speaker
                  </button>
                  <button
                    type="button"
                    className="ppd-mod-btn"
                    onClick={() => onModerate?.(participant, 'move_to_audience')}
                  >
                    Move to Audience
                  </button>
                </>
              )}
              {myRole === 'host' && (
                <>
                  <button
                    type="button"
                    className="ppd-mod-btn"
                    onClick={() =>
                      onModerate?.(
                        participant,
                        participant.role === 'admin' ? 'revoke_admin' : 'grant_admin'
                      )
                    }
                  >
                    {participant.role === 'admin' ? 'Revoke Admin' : 'Make Admin'}
                  </button>
                  {!isPermanentRoom && (
                    <button
                      type="button"
                      className="ppd-mod-btn"
                      onClick={() => onModerate?.(participant, 'transfer_host')}
                    >
                      Transfer Host
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="ppd-mod-btn is-danger"
                onClick={() => onModerate?.(participant, 'remove_participant')}
              >
                Remove from Room
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
