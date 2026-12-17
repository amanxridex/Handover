import React, { useCallback, useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  fetchBrandDealApplicants,
  fetchProfileBrandDeals,
  getCachedProfileBrandDeals,
  setBrandDealStatus,
} from '../services/dealsService';
import {
  fetchUserProfileOverview,
  getCachedProfileOverview,
} from '../services/feedService';
import {
  buyAndEquipAvatarFrame,
  checkIsFollowingProfile,
  equipAvatarFrame,
  fetchDailyDiamondStatus,
  fetchMyAvatarFrames,
  fetchMyDiamondBalance,
  fetchProfileGiftingStats,
  fetchPublicProfileByUsername,
  getCachedAvatarFrames,
  getCachedDailyDiamondStatus,
  getCachedDiamondBalance,
  toggleFollowProfile,
} from '../services/profileService';
import { AVATAR_FRAMES_CATALOG } from '../data/avatarFramesCatalog';
import { getProfileLevelProgress, PROFILE_LEVELS } from '../data/profileLevels';
import { formatDiamondCount } from '../data/roomStickers';
import { getRewardForDay } from '../data/dailyDiamondsSchedule';
import {
  DIAMOND_TOPUP_PACKS_INR,
  formatInrPrice,
} from '../data/diamondTopupPacks';
import {
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../utils/nativeBridge';
import BottomNav from './BottomNav';
import BrandLogoMark from './BrandLogoMark';
import { FramedCircleAvatar } from './AvatarFrameRing';
import { GlowingLootCrateGlyph } from './DiamondShopScreen';
import { BackTriangleIcon, CloseXIcon } from './Icons';
import ProfileLevelEffectsOverlay from './ProfileLevelEffectsOverlay';

function GearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3" stroke="#FFFFFF" strokeWidth="1.9" />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.02 1.51 1.08H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        stroke="#FFFFFF"
        strokeWidth="1.7"
      />
    </svg>
  );
}

export default function ProfileScreen({
  currentUser,
  roleDetails,
  isPublicView = false,
  viewedUsername = '',
  profileUser = null,
  onMessageUser,
  onOpenUserProfile,
  onOpenDeal,
  onEditDeal,
  onOpenCreateDeal,
  showBadges = true,
  onClose,
  selectedPost,
  onSelectPost,
  onClosePost,
  onOpenSettings,
  onOpenDailyDiamonds,
  onOpenDiamondShop,
  tabs,
  activeTab,
  onSelectTab,
}) {
  const [toastMsg, setToastMsg] = useState('');
  const [resolvedPublicUser, setResolvedPublicUser] = useState(profileUser);
  const [loadingProfile, setLoadingProfile] = useState(
    Boolean(isPublicView && !profileUser && viewedUsername)
  );
  const [isFollowing, setIsFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const initialCachedOverview = getCachedProfileOverview(
    isPublicView ? profileUser?.id : currentUser?.id,
    isPublicView ? viewedUsername : currentUser?.username
  );
  const initialCachedDeals = getCachedProfileBrandDeals(
    isPublicView ? profileUser?.id : currentUser?.id
  );
  const [loadingOverview, setLoadingOverview] = useState(!initialCachedOverview);
  const [overview, setOverview] = useState(
    initialCachedOverview || {
      posts: [],
      overs: [],
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      oversCount: 0,
    }
  );
  const [contentTab, setContentTab] = useState('posts'); // posts | overs | store
  const [storeSubTab, setStoreSubTab] = useState('frames'); // frames | topup
  const [frameState, setFrameState] = useState(() => getCachedAvatarFrames());
  const [busyFrameId, setBusyFrameId] = useState('');
  const [selectedOver, setSelectedOver] = useState(null);
  const [liveMyDiamonds, setLiveMyDiamonds] = useState(() =>
    Number.isFinite(Number(currentUser?.diamonds))
      ? Number(currentUser.diamonds)
      : getCachedDiamondBalance()
  );
  const [dailyStatus, setDailyStatus] = useState(() =>
    getCachedDailyDiamondStatus()
  );
  const [giftingStats, setGiftingStats] = useState(() => ({
    giftDiamondsSent: Number(
      (isPublicView ? profileUser?.giftDiamondsSent : initialCachedOverview?.giftDiamondsSent) || 0
    ),
    giftDiamondsReceived: Number(
      (isPublicView ? profileUser?.giftDiamondsReceived : initialCachedOverview?.giftDiamondsReceived) || 0
    ),
    giftingXp: Number(
      (isPublicView ? profileUser?.giftingXp : initialCachedOverview?.giftingXp) || 0
    ),
    profileLevel: Number(
      (isPublicView ? profileUser?.profileLevel : initialCachedOverview?.profileLevel) || 1
    ),
  }));
  const [showLevelRoadmap, setShowLevelRoadmap] = useState(false);
  const [profileDeals, setProfileDeals] = useState(initialCachedDeals || []);
  const [loadingDeals, setLoadingDeals] = useState(false);
  const [togglingDealId, setTogglingDealId] = useState(null);
  const [requestsDeal, setRequestsDeal] = useState(null);
  const [requestsList, setRequestsList] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  useEffect(() => {
    if (!isPublicView) {
      setResolvedPublicUser(null);
      setLoadingProfile(false);
      return;
    }
    if (profileUser && profileUser.username?.toLowerCase() === viewedUsername?.toLowerCase()) {
      setResolvedPublicUser(profileUser);
    }
    const targetHandle = profileUser?.username || viewedUsername;
    if (!targetHandle) {
      setLoadingProfile(false);
      return;
    }

    let active = true;
    if (!profileUser) setLoadingProfile(true);
    fetchPublicProfileByUsername(targetHandle).then((fetched) => {
      if (!active) return;
      if (fetched) {
        setResolvedPublicUser(fetched);
        setGiftingStats((prev) => ({
          giftDiamondsSent: Math.max(prev.giftDiamondsSent, Number(fetched.giftDiamondsSent) || 0),
          giftDiamondsReceived: Math.max(prev.giftDiamondsReceived, Number(fetched.giftDiamondsReceived) || 0),
          giftingXp: Math.max(prev.giftingXp, Number(fetched.giftingXp) || 0),
          profileLevel: Math.max(prev.profileLevel, Number(fetched.profileLevel) || 1),
        }));
      }
      setLoadingProfile(false);
    });
    return () => {
      active = false;
    };
  }, [isPublicView, viewedUsername, profileUser]);

  const activeProfileId = isPublicView
    ? resolvedPublicUser?.id || profileUser?.id || null
    : currentUser?.id;
  const activeUsername = isPublicView
    ? resolvedPublicUser?.username || profileUser?.username || viewedUsername || 'member'
    : currentUser?.username?.trim() || 'member';

  const isSelfProfile =
    !isPublicView ||
    Boolean(currentUser?.id && activeProfileId && currentUser.id === activeProfileId) ||
    Boolean(
      currentUser?.username &&
        activeUsername &&
        currentUser.username.trim().toLowerCase() === activeUsername.trim().toLowerCase()
    );
  const isViewingOtherUser = isPublicView && !isSelfProfile;

  const displayName = isPublicView
    ? resolvedPublicUser?.fullName || profileUser?.fullName || `@${activeUsername}`
    : currentUser?.name?.trim() || 'Handover Member';
  const username = activeUsername;
  const avatarSrc = isPublicView
    ? resolvedPublicUser?.avatar || profileUser?.avatar || avatarDefault
    : currentUser?.avatar || avatarDefault;
  const isFounder = isPublicView
    ? (resolvedPublicUser?.role || profileUser?.role) === 'founder'
    : roleDetails?.role === 'founder';
  const activeCompanyName = isPublicView
    ? resolvedPublicUser?.companyName || profileUser?.companyName || ''
    : roleDetails?.companyName || '';
  const activeCompanyLogo = isPublicView
    ? resolvedPublicUser?.companyLogoUrl || profileUser?.companyLogoUrl || ''
    : roleDetails?.companyLogoUrl || '';

  const bioText = isPublicView
    ? resolvedPublicUser?.bio?.trim() ||
      (isFounder
        ? [
            activeCompanyName ? `Founder of ${activeCompanyName}` : 'Founder',
            resolvedPublicUser?.sector,
            resolvedPublicUser?.companyPitch,
          ]
            .filter(Boolean)
            .join(' · ')
        : Array.isArray(resolvedPublicUser?.contentTypes) &&
            resolvedPublicUser.contentTypes.length > 0
          ? `Creator · ${resolvedPublicUser.contentTypes.join(', ')}`
          : '')
    : currentUser?.bio?.trim() ||
      (isFounder
        ? [
            roleDetails?.companyName
              ? `Founder of ${roleDetails.companyName}`
              : 'Founder',
            roleDetails?.sector,
            roleDetails?.companyPitch,
          ]
            .filter(Boolean)
            .join(' · ')
        : Array.isArray(roleDetails?.contentTypes) &&
            roleDetails.contentTypes.length > 0
          ? `Creator · ${roleDetails.contentTypes.join(', ')}`
          : '');

  useEffect(() => {
    if (!activeProfileId && !activeUsername) return;
    let active = true;
    const warm = getCachedProfileOverview(activeProfileId, activeUsername);
    if (warm) {
      setOverview(warm);
      setLoadingOverview(false);
      setGiftingStats({
        giftDiamondsSent: Number(warm.giftDiamondsSent) || 0,
        giftDiamondsReceived: Number(warm.giftDiamondsReceived) || 0,
        giftingXp: Number(warm.giftingXp) || 0,
        profileLevel: Number(warm.profileLevel) || 1,
      });
    } else {
      setLoadingOverview(true);
      setGiftingStats({
        giftDiamondsSent: Number(resolvedPublicUser?.giftDiamondsSent ?? profileUser?.giftDiamondsSent ?? 0) || 0,
        giftDiamondsReceived: Number(resolvedPublicUser?.giftDiamondsReceived ?? profileUser?.giftDiamondsReceived ?? 0) || 0,
        giftingXp: Number(resolvedPublicUser?.giftingXp ?? profileUser?.giftingXp ?? 0) || 0,
        profileLevel: Number(resolvedPublicUser?.profileLevel ?? profileUser?.profileLevel ?? 1) || 1,
      });
    }
    fetchUserProfileOverview(activeProfileId, activeUsername).then((data) => {
      if (!active) return;
      setOverview(data);
      setLoadingOverview(false);
      if (data) {
        setGiftingStats((prev) => ({
          giftDiamondsSent: Math.max(prev.giftDiamondsSent, Number(data.giftDiamondsSent) || 0),
          giftDiamondsReceived: Math.max(prev.giftDiamondsReceived, Number(data.giftDiamondsReceived) || 0),
          giftingXp: Math.max(prev.giftingXp, Number(data.giftingXp) || 0),
          profileLevel: Math.max(prev.profileLevel, Number(data.profileLevel) || 1),
        }));
      }
    });
    fetchProfileGiftingStats(activeProfileId, activeUsername).then((gs) => {
      if (!active || !gs) return;
      setGiftingStats({
        giftDiamondsSent: Number(gs.giftDiamondsSent) || 0,
        giftDiamondsReceived: Number(gs.giftDiamondsReceived) || 0,
        giftingXp: Number(gs.giftingXp) || 0,
        profileLevel: Number(gs.profileLevel) || 1,
      });
      if (!isViewingOtherUser && Number.isFinite(gs.diamonds)) {
        setLiveMyDiamonds(gs.diamonds);
      }
    });
    if (!isPublicView) {
      fetchMyDiamondBalance().then((bal) => {
        if (active && Number.isFinite(Number(bal))) {
          setLiveMyDiamonds(Number(bal));
        }
      });
      fetchDailyDiamondStatus().then((ds) => {
        if (active && ds) {
          setDailyStatus(ds);
        }
      });
      fetchMyAvatarFrames().then((fs) => {
        if (active && fs) {
          setFrameState(fs);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [activeProfileId, activeUsername, isPublicView]);

  useEffect(() => {
    if (isViewingOtherUser) return undefined;
    const onDailyUpdate = (e) => {
      const next = e?.detail || getCachedDailyDiamondStatus();
      if (next) setDailyStatus(next);
    };
    const onDiamondsUpdate = (e) => {
      const bal = Number(e?.detail?.diamonds ?? e?.detail);
      if (Number.isFinite(bal)) setLiveMyDiamonds(bal);
    };
    const onFramesUpdate = (e) => {
      if (e?.detail && typeof e.detail === 'object') {
        setFrameState(e.detail);
      }
    };
    const onGiftingStatsUpdate = (e) => {
      const d = e?.detail;
      if (!d || typeof d !== 'object') return;
      setGiftingStats((prev) => ({
        giftDiamondsSent: Number.isFinite(Number(d.sender_gift_diamonds_sent))
          ? Number(d.sender_gift_diamonds_sent)
          : prev.giftDiamondsSent,
        giftDiamondsReceived: Number.isFinite(Number(d.sender_gift_diamonds_received))
          ? Number(d.sender_gift_diamonds_received)
          : prev.giftDiamondsReceived,
        giftingXp: Number.isFinite(Number(d.sender_gifting_xp))
          ? Number(d.sender_gifting_xp)
          : prev.giftingXp,
        profileLevel: Number.isFinite(Number(d.sender_level))
          ? Number(d.sender_level)
          : prev.profileLevel,
      }));
      if (Number.isFinite(Number(d.diamonds))) {
        setLiveMyDiamonds(Number(d.diamonds));
      }
    };
    window.addEventListener('handover-daily-status-updated', onDailyUpdate);
    window.addEventListener('handover-diamonds-updated', onDiamondsUpdate);
    window.addEventListener('handover-avatar-frames-updated', onFramesUpdate);
    window.addEventListener('handover-gifting-stats-updated', onGiftingStatsUpdate);
    return () => {
      window.removeEventListener('handover-daily-status-updated', onDailyUpdate);
      window.removeEventListener('handover-diamonds-updated', onDiamondsUpdate);
      window.removeEventListener('handover-avatar-frames-updated', onFramesUpdate);
      window.removeEventListener('handover-gifting-stats-updated', onGiftingStatsUpdate);
    };
  }, [isViewingOtherUser]);

  useEffect(() => {
    if (Number.isFinite(Number(currentUser?.diamonds))) {
      setLiveMyDiamonds(Number(currentUser.diamonds));
    }
  }, [currentUser?.diamonds]);

  useEffect(() => {
    if (!isViewingOtherUser || !activeProfileId) {
      setIsFollowing(false);
      return;
    }
    let active = true;
    checkIsFollowingProfile(activeProfileId).then((following) => {
      if (!active) return;
      setIsFollowing(following);
    });
    return () => {
      active = false;
    };
  }, [isViewingOtherUser, activeProfileId]);

  const loadProfileDeals = useCallback(async () => {
    if (!activeProfileId) {
      setProfileDeals([]);
      return;
    }
    const warmDeals = getCachedProfileBrandDeals(activeProfileId);
    if (warmDeals) {
      setProfileDeals(warmDeals);
      setLoadingDeals(false);
    } else {
      setLoadingDeals(true);
    }
    const list = await fetchProfileBrandDeals(activeProfileId);
    setProfileDeals(Array.isArray(list) ? list : []);
    setLoadingDeals(false);
  }, [activeProfileId]);

  useEffect(() => {
    loadProfileDeals();
  }, [loadProfileDeals]);

  useEffect(() => {
    setContentTab('posts');
    setSelectedOver(null);
    setRequestsDeal(null);
    setRequestsList([]);
  }, [activeProfileId, isPublicView]);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 1800);
  };

  const handleToggleDealStatus = async (deal) => {
    if (!deal?.id || togglingDealId) return;
    triggerLightHaptic();
    const nextActive = !deal.isActive;
    setTogglingDealId(deal.id);
    const res = await setBrandDealStatus(deal.id, nextActive);
    setTogglingDealId(null);
    if (!res.ok) {
      showToast(res.error || 'Could not update deal status');
      return;
    }
    triggerSuccessHaptic();
    setProfileDeals((prev) =>
      prev.map((d) => (d.id === deal.id ? { ...d, isActive: res.isActive } : d))
    );
    showToast(res.isActive ? 'Brand deal opened' : 'Brand deal closed');
  };

  const handleOpenRequests = async (deal) => {
    if (!deal?.id) return;
    triggerLightHaptic();
    setRequestsDeal(deal);
    setRequestsList([]);
    setLoadingRequests(true);
    const res = await fetchBrandDealApplicants(deal.id);
    setRequestsList(Array.isArray(res.applicants) ? res.applicants : []);
    setLoadingRequests(false);
  };

  const handleToggleFollow = async () => {
    if (!isViewingOtherUser || !activeProfileId || followBusy) return;
    triggerLightHaptic();
    const prevFollowing = isFollowing;
    const prevCount = overview.followersCount;

    setFollowBusy(true);
    setIsFollowing(!prevFollowing);
    setOverview((prev) => ({
      ...prev,
      followersCount: Math.max(0, prev.followersCount + (prevFollowing ? -1 : 1)),
    }));

    const res = await toggleFollowProfile(activeProfileId);
    setFollowBusy(false);

    if (!res.ok) {
      setIsFollowing(prevFollowing);
      setOverview((prev) => ({ ...prev, followersCount: prevCount }));
      showToast(res.error || 'Could not update follow');
      return;
    }

    if (res.following) triggerSuccessHaptic();
    setIsFollowing(res.following);
    setOverview((prev) => ({ ...prev, followersCount: res.followersCount }));
  };

  const handleCopyHandle = async () => {
    triggerLightHaptic();
    const handle = `@${username}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(handle);
      }
      showToast(`Copied ${handle}`);
    } catch {
      showToast(handle);
    }
  };

  const handleOpenPost = (post) => {
    triggerLightHaptic();
    onSelectPost(post);
  };

  const giftReceived = Math.max(
    0,
    Number(
      giftingStats.giftDiamondsReceived ??
        overview?.giftDiamondsReceived ??
        resolvedPublicUser?.giftDiamondsReceived ??
        0
    ) || 0
  );
  const giftSent = Math.max(
    0,
    Number(
      giftingStats.giftDiamondsSent ??
        overview?.giftDiamondsSent ??
        resolvedPublicUser?.giftDiamondsSent ??
        0
    ) || 0
  );
  const giftingXp = Math.max(
    giftReceived + giftSent,
    Number(
      giftingStats.giftingXp ??
        overview?.giftingXp ??
        resolvedPublicUser?.giftingXp ??
        0
    ) || 0
  );
  const levelInfo = getProfileLevelProgress(giftingXp);

  return (
    <section
      className={`profile-screen is-lvl-${levelInfo.level}`}
      aria-label={`${displayName} profile`}
    >
      {/* Pinned Top Controls */}
      <header className="profile-top-bar">
        <button
          type="button"
          className="profile-circle-btn"
          onClick={() => {
            triggerLightHaptic();
            onClose();
          }}
          aria-label={isPublicView ? 'Go back' : 'Close profile'}
        >
          {isPublicView ? <BackTriangleIcon /> : <CloseXIcon />}
        </button>

        {isViewingOtherUser || !onOpenSettings ? (
          <button
            type="button"
            className="profile-circle-btn"
            onClick={handleCopyHandle}
            aria-label={`Copy handle @${username}`}
            title="Copy handle"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <rect
                x="9"
                y="9"
                width="11"
                height="11"
                rx="2.5"
                stroke="#FFFFFF"
                strokeWidth="2"
              />
              <path
                d="M6 15H5C3.9 15 3 14.1 3 13V5C3 3.9 3.9 3 5 3H13C14.1 3 15 3.9 15 5V6"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        ) : (
          <div className="profile-top-right-actions">
            {onOpenDiamondShop && (
              <button
                type="button"
                className="profile-lootcrate-btn"
                onClick={() => {
                  triggerLightHaptic();
                  onOpenDiamondShop();
                }}
                aria-label="Open Diamond Shop"
                title="Diamond Store (₹ INR)"
              >
                <GlowingLootCrateGlyph size={20} />
                <span className="profile-lootcrate-tag">Shop</span>
              </button>
            )}
            <button
              type="button"
              className="profile-circle-btn"
              onClick={() => {
                triggerLightHaptic();
                onOpenSettings?.();
              }}
              aria-label="Open settings"
            >
              <GearIcon />
            </button>
          </div>
        )}
      </header>

      {/* Scrollable Real User Profile */}
      <div className="profile-scroll">
        {/* User Portrait Backdrop + Progressive Blur Scrim */}
        <div className="profile-backdrop" aria-hidden="true">
          <img src={avatarSrc} alt="" className="profile-hero-img" />
          <img src={avatarSrc} alt="" className="profile-hero-blur" />
          <div className="profile-scrim" />
          <ProfileLevelEffectsOverlay level={levelInfo.level} />
        </div>

        <div className="profile-first-fold">
          <div className="profile-spacer" />

          <div className="profile-body">
            <div className="profile-name-row">
              <h1 className="profile-name">
                {loadingProfile ? 'Loading...' : displayName}
              </h1>
              {showBadges &&
                isFounder &&
                (activeCompanyLogo ? (
                  <img
                    src={activeCompanyLogo}
                    alt={activeCompanyName || 'Company badge'}
                    title={
                      activeCompanyName
                        ? `Founder of ${activeCompanyName}`
                        : 'Founder'
                    }
                    className="profile-founder-badge"
                  />
                ) : activeCompanyName ? (
                  <span
                    className="profile-founder-monogram"
                    title={`Founder of ${activeCompanyName}`}
                  >
                    {activeCompanyName.trim().charAt(0).toUpperCase()}
                  </span>
                ) : null)}
              <button
                type="button"
                className={`profile-lvl-pill is-lvl-${levelInfo.level}`}
                onClick={() => {
                  triggerLightHaptic();
                  setShowLevelRoadmap(true);
                }}
                title="View profile levels & rewards"
              >
                <span aria-hidden="true">{levelInfo.icon}</span>
                <span>
                  Lv.{levelInfo.level} {levelInfo.name}
                </span>
              </button>
            </div>
            <p className="profile-handle">@{username}</p>

            {isViewingOtherUser ? (
              <div className="profile-actions">
                <button
                  type="button"
                  className={`profile-follow-btn ${
                    isFollowing ? 'following' : ''
                  }`}
                  onClick={handleToggleFollow}
                  disabled={followBusy || !activeProfileId}
                >
                  {isFollowing ? 'Following' : 'Follow'}
                </button>

                <button
                  type="button"
                  className="profile-msg-pill-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    const peer = resolvedPublicUser ||
                      profileUser || {
                        id: activeProfileId,
                        fullName: displayName,
                        username,
                        avatar: avatarSrc,
                      };
                    onMessageUser?.(peer);
                  }}
                  disabled={!activeProfileId}
                >
                  Message
                </button>
              </div>
            ) : (
              <div className="profile-actions">
                {onOpenSettings && (
                  <button
                    type="button"
                    className="profile-follow-btn"
                    onClick={() => {
                      triggerLightHaptic();
                      onOpenSettings();
                    }}
                  >
                    Settings &amp; Edit
                  </button>
                )}

                <button
                  type="button"
                  className="profile-msg-btn"
                  onClick={handleCopyHandle}
                  aria-label={`Copy handle @${username}`}
                  title="Copy handle"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <rect
                      x="9"
                      y="9"
                      width="11"
                      height="11"
                      rx="2.5"
                      stroke="currentColor"
                      strokeWidth="2"
                    />
                    <path
                      d="M6 15H5C3.9 15 3 14.1 3 13V5C3 3.9 3.9 3 5 3H13C14.1 3 15 3.9 15 5V6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </div>
            )}

            {!isViewingOtherUser && onOpenDailyDiamonds && (() => {
              const dailyClaimedToday = Boolean(dailyStatus?.claimed_today);
              const dailyCurrentDay = Math.max(
                0,
                Math.min(30, Number(dailyStatus?.current_day) || 0)
              );
              const dailyNextDay = Math.max(
                1,
                Math.min(
                  30,
                  Number(dailyStatus?.next_claim_day) ||
                    (dailyClaimedToday
                      ? dailyCurrentDay || 1
                      : dailyCurrentDay >= 30
                        ? 1
                        : dailyCurrentDay + 1)
                )
              );
              const dailyNextAmt =
                Number(dailyStatus?.next_reward_amount) ||
                getRewardForDay(dailyNextDay).diamonds;

              return (
                <button
                  type="button"
                  className={`profile-daily-claim-btn${dailyClaimedToday ? ' is-claimed' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    onOpenDailyDiamonds();
                  }}
                >
                  <span className="profile-daily-claim-left">
                    <span className="profile-daily-claim-gem" aria-hidden="true">
                      💎
                    </span>
                    <span className="profile-daily-claim-copy">
                      <strong>
                        {dailyClaimedToday
                          ? `Day ${dailyCurrentDay || 1}/30 Claimed Today`
                          : `Claim Day ${dailyNextDay} · +${formatDiamondCount(dailyNextAmt)} 💎`}
                      </strong>
                      <span>
                        {dailyClaimedToday
                          ? 'Tap to view your 30-day login calendar'
                          : 'Daily Login Reward Ready · Day 1 to Day 30'}
                      </span>
                    </span>
                  </span>
                  <span className="profile-daily-claim-pill">
                    {dailyClaimedToday ? 'Calendar' : 'Claim'}
                  </span>
                </button>
              );
            })()}

            <div className="profile-stats">
              <div className="profile-stat">
                <div className="profile-stat-value">
                  {overview.followingCount}
                </div>
                <div className="profile-stat-label">Following</div>
              </div>
              <div className="profile-stat">
                <div className="profile-stat-value">
                  {overview.followersCount}
                </div>
                <div className="profile-stat-label">Followers</div>
              </div>
              <div className="profile-stat">
                <div className="profile-stat-value">{overview.postsCount}</div>
                <div className="profile-stat-label">Posts</div>
              </div>
              <div
                className={`profile-stat${!isViewingOtherUser && onOpenDailyDiamonds ? ' is-tappable' : ''}`}
                role={!isViewingOtherUser && onOpenDailyDiamonds ? 'button' : undefined}
                tabIndex={!isViewingOtherUser && onOpenDailyDiamonds ? 0 : undefined}
                onClick={() => {
                  if (!isViewingOtherUser && onOpenDailyDiamonds) {
                    triggerLightHaptic();
                    onOpenDailyDiamonds();
                  }
                }}
                onKeyDown={(e) => {
                  if (
                    !isViewingOtherUser &&
                    onOpenDailyDiamonds &&
                    (e.key === 'Enter' || e.key === ' ')
                  ) {
                    e.preventDefault();
                    triggerLightHaptic();
                    onOpenDailyDiamonds();
                  }
                }}
                title={
                  !isViewingOtherUser && onOpenDailyDiamonds
                    ? 'Tap to claim daily login diamonds'
                    : 'Diamonds balance for sending room stickers'
                }
              >
                <div className="profile-stat-value profile-stat-diamonds">
                  💎{' '}
                  {formatDiamondCount(
                    isViewingOtherUser
                      ? resolvedPublicUser?.diamonds ?? overview?.diamonds ?? 10000
                      : liveMyDiamonds
                  )}
                </div>
                <div className="profile-stat-label">Diamonds</div>
              </div>
            </div>

            {/* Profile Level & Diamond Gifts Received Progress Card (visible on own & public profiles) */}
            <div className={`profile-level-card is-lvl-${levelInfo.level}`}>
              <div className="profile-level-head">
                <button
                  type="button"
                  className="profile-level-tier-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    setShowLevelRoadmap(true);
                  }}
                >
                  <span className="profile-level-badge-icon" aria-hidden="true">
                    {levelInfo.icon}
                  </span>
                  <div className="profile-level-tier-copy">
                    <span className="profile-level-tier-title">
                      Level {levelInfo.level} · {levelInfo.name}
                    </span>
                    <span className="profile-level-tier-perk">
                      {levelInfo.perk} · All Tiers →
                    </span>
                  </div>
                </button>
                <div
                  className="profile-level-recv-pill"
                  title="Total diamonds received as gifts in rooms"
                >
                  🎁 {formatDiamondCount(giftReceived)} 💎
                </div>
              </div>

              <div
                className="profile-level-bar-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={levelInfo.progressPct}
                aria-label={`Level ${levelInfo.level} ${levelInfo.name} progress`}
              >
                <div
                  className={`profile-level-bar-fill is-lvl-${levelInfo.level}`}
                  style={{
                    width: `${
                      levelInfo.isMaxLevel
                        ? 100
                        : Math.max(
                            levelInfo.xpIntoTier > 0 || levelInfo.giftingXp > 0 ? 4 : 0,
                            levelInfo.progressPct
                          )
                    }%`,
                  }}
                />
              </div>

              <div className="profile-level-progress-meta">
                <span>
                  {levelInfo.isMaxLevel
                    ? `Max Level Reached (${formatDiamondCount(levelInfo.giftingXp)} 💎 total gifting)`
                    : `${formatDiamondCount(levelInfo.giftingXp)} / ${formatDiamondCount(
                        levelInfo.nextLevel.minXp
                      )} 💎 → Lv.${levelInfo.nextLevel.level} ${levelInfo.nextLevel.name}`}
                </span>
                <strong>{levelInfo.progressPct}%</strong>
              </div>

              <div className="profile-level-metrics">
                <div className="profile-level-metric">
                  <span>Gifts Received</span>
                  <strong>💎 {formatDiamondCount(giftReceived)}</strong>
                </div>
                <div className="profile-level-metric">
                  <span>Gifts Sent</span>
                  <strong>💎 {formatDiamondCount(giftSent)}</strong>
                </div>
                <div className="profile-level-metric">
                  <span>Total Gifting</span>
                  <strong>💎 {formatDiamondCount(giftingXp)}</strong>
                </div>
              </div>
            </div>

            <div className="profile-bio-card">
              <p className="profile-bio-text">
                {bioText ||
                  (isViewingOtherUser
                    ? `${displayName} hasn't added a bio yet.`
                    : 'No bio yet — customize your profile in Settings.')}
              </p>
            </div>

            {(() => {
              const userPosts = Array.isArray(overview.posts) ? overview.posts : [];
              const userOvers = Array.isArray(overview.overs) ? overview.overs : [];
              return (
                <>
                  <div
                    className={`profile-content-tabs${
                      !isViewingOtherUser && onOpenDiamondShop ? ' has-three' : ''
                    }`}
                    role="tablist"
                    aria-label="Profile content"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={contentTab === 'posts'}
                      className={`profile-content-tab ${contentTab === 'posts' ? 'active' : ''}`}
                      onClick={() => {
                        triggerLightHaptic();
                        setContentTab('posts');
                      }}
                    >
                      Posts ({userPosts.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={contentTab === 'overs'}
                      className={`profile-content-tab ${contentTab === 'overs' ? 'active' : ''}`}
                      onClick={() => {
                        triggerLightHaptic();
                        setContentTab('overs');
                      }}
                    >
                      Overs ({userOvers.length})
                    </button>
                    {!isViewingOtherUser && onOpenDiamondShop && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={contentTab === 'store'}
                        className={`profile-content-tab is-store ${contentTab === 'store' ? 'active' : ''}`}
                        onClick={() => {
                          triggerLightHaptic();
                          setContentTab('store');
                        }}
                      >
                        🎁 Store
                      </button>
                    )}
                  </div>

                  {contentTab === 'store' && !isViewingOtherUser && onOpenDiamondShop ? (() => {
                    const ownedSet = new Set(frameState?.owned_frame_ids || []);
                    const eqFrameId = String(frameState?.equipped_frame_id || '');
                    const handleProfileFrameTap = async (frame) => {
                      if (busyFrameId) return;
                      triggerLightHaptic();
                      setBusyFrameId(frame.id);
                      try {
                        if (eqFrameId === frame.id) {
                          const r = await equipAvatarFrame(null);
                          setFrameState(r);
                          showToast(`Removed ${frame.name}`);
                        } else if (ownedSet.has(frame.id)) {
                          const r = await equipAvatarFrame(frame.id);
                          setFrameState(r);
                          triggerSuccessHaptic();
                          showToast(`${frame.name} applied in Rooms!`);
                        } else {
                          const r = await buyAndEquipAvatarFrame(frame.id, true);
                          setFrameState(r);
                          if (Number.isFinite(Number(r.diamonds))) {
                            setLiveMyDiamonds(Number(r.diamonds));
                          }
                          triggerSuccessHaptic();
                          showToast(`${frame.name} bought & applied!`);
                        }
                      } catch (err) {
                        if (err?.code === 'INSUFFICIENT_DIAMONDS') {
                          showToast(`Need ${formatDiamondCount(err.required || frame.priceDiamonds)} 💎 — Top up ₹`);
                          setStoreSubTab('topup');
                        } else {
                          showToast(err?.message || 'Could not update frame');
                        }
                      } finally {
                        setBusyFrameId('');
                      }
                    };

                    return (
                      <div className="profile-store-section">
                        <div className="profile-store-header">
                          <div className="profile-store-header-left">
                            <FramedCircleAvatar
                              src={avatarSrc}
                              alt={displayName}
                              frameId={eqFrameId}
                              size={44}
                              compact
                            />
                            <div>
                              <div className="profile-store-title">Handover Store</div>
                              <div className="profile-store-sub">
                                Balance: 💎 {formatDiamondCount(liveMyDiamonds)} · Frames &amp; ₹ Top-Up
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="profile-store-open-btn"
                            onClick={() => {
                              triggerLightHaptic();
                              onOpenDiamondShop();
                            }}
                          >
                            Full Shop
                          </button>
                        </div>

                        <div className="profile-store-subtabs" role="tablist" aria-label="Store categories">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={storeSubTab === 'frames'}
                            className={`profile-store-subtab${storeSubTab === 'frames' ? ' is-active' : ''}`}
                            onClick={() => {
                              triggerLightHaptic();
                              setStoreSubTab('frames');
                            }}
                          >
                            ✨ Buy Frames (💎)
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={storeSubTab === 'topup'}
                            className={`profile-store-subtab${storeSubTab === 'topup' ? ' is-active' : ''}`}
                            onClick={() => {
                              triggerLightHaptic();
                              setStoreSubTab('topup');
                            }}
                          >
                            💎 Top-Up (₹)
                          </button>
                        </div>

                        {storeSubTab === 'frames' ? (
                          <div className="profile-store-grid">
                            {AVATAR_FRAMES_CATALOG.map((frame) => {
                              const isOwned = ownedSet.has(frame.id);
                              const isEq = eqFrameId === frame.id;
                              const isBusy = busyFrameId === frame.id;
                              return (
                                <button
                                  key={frame.id}
                                  type="button"
                                  className={`profile-store-pack-card${isEq ? ' is-equipped' : ''}`}
                                  disabled={Boolean(busyFrameId)}
                                  onClick={() => handleProfileFrameTap(frame)}
                                >
                                  <span
                                    className="profile-store-pack-badge"
                                    style={{ background: isEq ? '#16a34a' : frame.colors[0] }}
                                  >
                                    {isEq ? 'ACTIVE' : isOwned ? 'OWNED' : frame.tier}
                                  </span>
                                  <div style={{ margin: '4px 0' }}>
                                    <FramedCircleAvatar
                                      src={avatarSrc}
                                      alt={frame.name}
                                      frameId={frame.id}
                                      size={58}
                                    />
                                  </div>
                                  <div className="profile-store-pack-name">{frame.name}</div>
                                  <span
                                    className="profile-store-pack-price"
                                    style={{
                                      background: isEq
                                        ? '#14532d'
                                        : isOwned
                                          ? '#1d4ed8'
                                          : frame.colors[0],
                                    }}
                                  >
                                    {isBusy
                                      ? '...'
                                      : isEq
                                        ? '✓ Equipped'
                                        : isOwned
                                          ? 'Equip'
                                          : `💎 ${formatDiamondCount(frame.priceDiamonds)}`}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="profile-store-grid">
                            {DIAMOND_TOPUP_PACKS_INR.map((pack) => (
                              <button
                                key={pack.id}
                                type="button"
                                className="profile-store-pack-card"
                                onClick={() => {
                                  triggerLightHaptic();
                                  onOpenDiamondShop();
                                }}
                              >
                                {pack.badge && (
                                  <span
                                    className="profile-store-pack-badge"
                                    style={{ background: pack.accent }}
                                  >
                                    {pack.badge}
                                  </span>
                                )}
                                <img
                                  src={pack.stickerUrl}
                                  alt={pack.title}
                                  className="profile-store-pack-img"
                                  loading="lazy"
                                  decoding="async"
                                />
                                <div className="profile-store-pack-dia">
                                  💎 {formatDiamondCount(pack.diamonds)}
                                </div>
                                <div className="profile-store-pack-name">{pack.title}</div>
                                <span
                                  className="profile-store-pack-price"
                                  style={{ background: pack.accent }}
                                >
                                  {formatInrPrice(pack.amountPaise)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })() : contentTab === 'overs' ? (
                    loadingOverview && userOvers.length === 0 ? (
                      <div className="profile-empty-state">
                        <p className="profile-empty-sub">Loading overs...</p>
                      </div>
                    ) : userOvers.length === 0 ? (
                      <div className="profile-empty-state">
                        <div className="profile-empty-title">No overs yet</div>
                        <p className="profile-empty-sub">
                          {isViewingOtherUser
                            ? `${displayName} hasn't posted any Overs yet.`
                            : "You haven't posted any Overs yet. Share your first short clip and it will show up right here."}
                        </p>
                        <button
                          type="button"
                          className="profile-empty-cta"
                          onClick={() => {
                            triggerLightHaptic();
                            if (!isViewingOtherUser && onSelectTab) {
                              onSelectTab('overs');
                            } else {
                              onClose();
                            }
                          }}
                        >
                          {isViewingOtherUser ? 'Go Back' : 'Explore Overs'}
                        </button>
                      </div>
                    ) : (
                      <div className="profile-overs-grid">
                        {userOvers.map((over) => (
                          <button
                            key={over.id}
                            type="button"
                            className="profile-over-card"
                            onClick={() => {
                              triggerLightHaptic();
                              setSelectedOver(over);
                            }}
                            aria-label={over.caption || 'Play Over'}
                          >
                            {over.thumbnailUrl ? (
                              <img
                                src={over.thumbnailUrl}
                                alt={over.caption || 'Over thumbnail'}
                                className="profile-gallery-img"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : over.videoUrl ? (
                              <video
                                src={`${over.videoUrl}#t=0.1`}
                                className="profile-gallery-img"
                                muted
                                playsInline
                                preload="metadata"
                              />
                            ) : (
                              <img
                                src={over.media}
                                alt={over.caption || 'Over'}
                                className="profile-gallery-img"
                                loading="lazy"
                                decoding="async"
                              />
                            )}
                            <div className="profile-over-scrim" aria-hidden="true" />
                            {over.duration && (
                              <span className="profile-over-duration">{over.duration}</span>
                            )}
                            <span className="profile-over-meta">
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M8 5v14l11-7z" />
                              </svg>
                              {over.likes ?? 0}
                            </span>
                          </button>
                        ))}
                      </div>
                    )
                  ) : loadingOverview ? (
                    <div className="profile-empty-state">
                      <p className="profile-empty-sub">Loading posts...</p>
                    </div>
                  ) : userPosts.length === 0 ? (
                    <div className="profile-empty-state">
                      <div className="profile-empty-title">No posts yet</div>
                      <p className="profile-empty-sub">
                        {isViewingOtherUser
                          ? `${displayName} hasn't posted anything yet.`
                          : "You haven't posted anything yet. Share your first post from the Home feed and it will show up right here."}
                      </p>
                      <button
                        type="button"
                        className="profile-empty-cta"
                        onClick={() => {
                          triggerLightHaptic();
                          onClose();
                        }}
                      >
                        {isViewingOtherUser ? 'Go Back' : 'Back to Home Feed'}
                      </button>
                    </div>
                  ) : (
                    <div className="profile-gallery">
                      {userPosts.map((post) => (
                        <button
                          key={post.id}
                          type="button"
                          className="profile-gallery-card"
                          onClick={() => handleOpenPost(post)}
                          aria-label={post.title}
                        >
                          {post.image ? (
                            <img
                              src={post.image}
                              alt={post.alt}
                              className="profile-gallery-img"
                            />
                          ) : (
                            <div className="profile-text-post-tile">{post.title}</div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {tabs && onSelectTab && (
        <BottomNav
          tabs={tabs}
          activeTab={activeTab}
          onSelectTab={onSelectTab}
          dark
          floating
        />
      )}

      {toastMsg && (
        <div className="profile-toast" role="status">
          {toastMsg}
        </div>
      )}

      {selectedPost && (
        <div
          className="post-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={selectedPost.title}
          onClick={onClosePost}
        >
          <div className="post-modal-card" onClick={(e) => e.stopPropagation()}>
            {selectedPost.image && (
              <img
                src={selectedPost.image}
                alt={selectedPost.alt}
                className="post-modal-img"
              />
            )}
            <div className="post-modal-meta">
              <div>
                <div className="post-modal-title">{selectedPost.title}</div>
                <div className="post-modal-tag">
                  @{username} · {selectedPost.likesCount ?? 0} likes ·{' '}
                  {selectedPost.time}
                </div>
              </div>
              <button
                type="button"
                className="post-modal-close"
                onClick={onClosePost}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedOver && (
        <div
          className="post-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={selectedOver.caption || 'Over preview'}
          onClick={() => setSelectedOver(null)}
        >
          <div className="post-modal-card" onClick={(e) => e.stopPropagation()}>
            {selectedOver.videoUrl ? (
              <video
                src={selectedOver.videoUrl}
                poster={selectedOver.thumbnailUrl || undefined}
                controls
                autoPlay
                playsInline
                className="profile-over-modal-video"
              />
            ) : (
              <img
                src={selectedOver.media || selectedOver.thumbnailUrl}
                alt={selectedOver.caption || 'Over'}
                className="profile-over-modal-video"
              />
            )}
            <div className="post-modal-meta">
              <div>
                <div className="post-modal-title">
                  {selectedOver.caption || selectedOver.tag || 'Handover Over'}
                </div>
                <div className="post-modal-tag">
                  @{username} · {selectedOver.likes ?? 0} likes · {selectedOver.time}
                </div>
              </div>
              <button
                type="button"
                className="post-modal-close"
                onClick={() => setSelectedOver(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {requestsDeal && (
        <div
          className="deal-applicants-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Creator requests for ${requestsDeal.headline}`}
          onClick={() => setRequestsDeal(null)}
        >
          <div
            className="deal-applicants-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="deal-applicants-header">
              <div>
                <h2 className="deal-applicants-title">Creator Requests</h2>
                <p className="deal-applicants-sub">
                  {requestsDeal.headline} · {requestsDeal.paymentAmount}
                </p>
              </div>
              <button
                type="button"
                className="feed-create-close"
                onClick={() => setRequestsDeal(null)}
                aria-label="Close requests"
              >
                <CloseXIcon />
              </button>
            </div>

            <div className="deal-applicants-list">
              {loadingRequests ? (
                <div className="profile-empty-state">
                  <p className="profile-empty-sub">Loading creator requests...</p>
                </div>
              ) : requestsList.length === 0 ? (
                <div className="profile-empty-state">
                  <span className="profile-empty-title">No requests yet</span>
                  <p className="profile-empty-sub">
                    When creators submit interest on this brand deal, they will
                    appear here.
                  </p>
                </div>
              ) : (
                requestsList.map((creator) => (
                  <div key={creator.applicationId} className="deal-applicant-row">
                    <button
                      type="button"
                      className="deal-applicant-person"
                      onClick={() => {
                        triggerLightHaptic();
                        setRequestsDeal(null);
                        if (creator.username && onOpenUserProfile) {
                          onOpenUserProfile(creator.username);
                        }
                      }}
                    >
                      <img
                        src={creator.avatar || avatarDefault}
                        alt={creator.fullName}
                        className="deal-applicant-avatar"
                      />
                      <div className="deal-applicant-copy">
                        <div className="deal-applicant-name">
                          {creator.fullName}
                        </div>
                        <div className="deal-applicant-handle">
                          @{creator.username}
                          {Array.isArray(creator.contentTypes) &&
                          creator.contentTypes.length > 0
                            ? ` · ${creator.contentTypes.slice(0, 2).join(', ')}`
                            : ''}
                        </div>
                      </div>
                    </button>

                    <div className="deal-applicant-actions">
                      {creator.username && onOpenUserProfile && (
                        <button
                          type="button"
                          className="deal-applicant-btn"
                          onClick={() => {
                            triggerLightHaptic();
                            setRequestsDeal(null);
                            onOpenUserProfile(creator.username);
                          }}
                        >
                          Profile
                        </button>
                      )}
                      {onMessageUser && (
                        <button
                          type="button"
                          className="deal-applicant-btn is-primary"
                          onClick={() => {
                            triggerLightHaptic();
                            setRequestsDeal(null);
                            onMessageUser({
                              id: creator.id,
                              fullName: creator.fullName,
                              name: creator.fullName,
                              username: creator.username,
                              avatar: creator.avatar || avatarDefault,
                            });
                          }}
                        >
                          Message
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showLevelRoadmap && (
        <div
          className="deal-applicants-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Profile levels roadmap"
          onClick={() => setShowLevelRoadmap(false)}
        >
          <div
            className="deal-applicants-sheet profile-level-roadmap-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="deal-applicants-header">
              <div>
                <h2 className="deal-applicants-title">Profile Levels (1 – 10)</h2>
                <p className="deal-applicants-sub">
                  Gifts sent & received earn Level XP (recipient gets XP, never spendable diamonds)
                </p>
              </div>
              <button
                type="button"
                className="feed-create-close"
                onClick={() => setShowLevelRoadmap(false)}
                aria-label="Close levels roadmap"
              >
                <CloseXIcon />
              </button>
            </div>

            <div className="profile-level-roadmap-list">
              {PROFILE_LEVELS.map((tier) => {
                const isCurrent = tier.level === levelInfo.level;
                const isUnlocked = tier.level <= levelInfo.level;
                return (
                  <div
                    key={tier.level}
                    className={`profile-level-roadmap-row is-lvl-${tier.level}${
                      isCurrent ? ' is-current' : isUnlocked ? ' is-unlocked' : ''
                    }`}
                  >
                    <div className="profile-level-roadmap-icon">{tier.icon}</div>
                    <div className="profile-level-roadmap-copy">
                      <div className="profile-level-roadmap-title">
                        <span>
                          Level {tier.level} · {tier.name}
                        </span>
                        {isCurrent && (
                          <span className="profile-level-roadmap-tag">Current</span>
                        )}
                      </div>
                      <div className="profile-level-roadmap-perk">{tier.perk}</div>
                    </div>
                    <div className="profile-level-roadmap-req">
                      {tier.minXp === 0 ? 'Starter' : `💎 ${formatDiamondCount(tier.minXp)}`}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
