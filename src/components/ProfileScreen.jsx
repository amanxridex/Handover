import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  checkIsFollowingProfile,
  fetchDailyDiamondStatus,
  fetchMyAvatarFrames,
  fetchMyDiamondBalance,
  fetchMyVerifiedTicks,
  fetchProfileGiftingStats,
  fetchPublicProfileByUsername,
  fetchUserActiveTags,
  getCachedAvatarFrames,
  getCachedDailyDiamondStatus,
  getCachedDiamondBalance,
  getCachedVerifiedTicks,
  toggleFollowProfile,
} from '../services/profileService';
import VerifiedTickBadge from './VerifiedTickBadge';
import {
  getCachedVipVideoSrc,
  getProfileLevelProgress,
  getVipBackdropForLevel,
  getVipBackdropVideoForLevel,
  PROFILE_LEVELS,
} from '../data/profileLevels';
import { formatDiamondCount } from '../data/roomStickers';
import { getRewardForDay } from '../data/dailyDiamondsSchedule';
import {
  triggerLightHaptic,
  triggerSuccessHaptic,
} from '../utils/nativeBridge';
import { FramedCircleAvatar } from './AvatarFrameRing';
import BottomNav from './BottomNav';
import BrandLogoMark from './BrandLogoMark';
import { GlowingLootCrateGlyph } from './DiamondShopScreen';
import { BackTriangleIcon, CloseXIcon } from './Icons';
import ProfileLevelEffectsOverlay from './ProfileLevelEffectsOverlay';
import VipBadgeCrest from './VipBadgeCrest';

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
  onOpenInviteUsers,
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
  const [contentTab, setContentTab] = useState('posts'); // posts | overs
  const [selectedOver, setSelectedOver] = useState(null);
  const [userTags, setUserTags] = useState([]);
  const [selectedTagInfo, setSelectedTagInfo] = useState(null);
  const [myEquippedFrameId, setMyEquippedFrameId] = useState(() =>
    String(getCachedAvatarFrames()?.equipped_frame_id || '')
  );
  const [myEquippedTickId, setMyEquippedTickId] = useState(() =>
    String(getCachedVerifiedTicks()?.equipped_tick_id || '')
  );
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

  // VIP Stage + Pull-up Drawer state
  const [drawerPhase, setDrawerPhase] = useState('reveal');
  const [drawerDragOffset, setDrawerDragOffset] = useState(0);
  const drawerTouchStartYRef = useRef(null);
  const drawerStartPhaseRef = useRef('open');
  const vipVideoRef = useRef(null);
  const [vipVideoSrc, setVipVideoSrc] = useState('');
  const [vipMuted, setVipMuted] = useState(false);

  useEffect(() => {
    setDrawerPhase('reveal');
    setDrawerDragOffset(0);
    const timer = setTimeout(() => {
      setDrawerPhase((prev) => (prev === 'reveal' ? 'open' : prev));
    }, 900);
    return () => clearTimeout(timer);
  }, [activeProfileId, viewedUsername]);

  const handleDrawerTouchStart = useCallback(
    (e) => {
      const touchY = e.touches?.[0]?.clientY;
      if (typeof touchY !== 'number') return;
      drawerTouchStartYRef.current = touchY;
      drawerStartPhaseRef.current = drawerPhase === 'peek' ? 'peek' : 'open';
    },
    [drawerPhase]
  );

  const handleDrawerTouchMove = useCallback((e) => {
    if (drawerTouchStartYRef.current == null) return;
    const touchY = e.touches?.[0]?.clientY;
    if (typeof touchY !== 'number') return;
    const deltaY = touchY - drawerTouchStartYRef.current;
    if (drawerStartPhaseRef.current === 'open') {
      if (deltaY > 0) {
        setDrawerDragOffset(Math.min(360, deltaY));
      }
    } else if (deltaY < 0) {
      setDrawerDragOffset(Math.max(-320, deltaY));
    }
  }, []);

  const handleDrawerTouchEnd = useCallback(() => {
    if (drawerTouchStartYRef.current == null) return;
    const offset = drawerDragOffset;
    drawerTouchStartYRef.current = null;
    setDrawerDragOffset(0);
    if (drawerStartPhaseRef.current === 'open' && offset > 70) {
      triggerLightHaptic();
      setDrawerPhase('peek');
    } else if (drawerStartPhaseRef.current === 'peek' && offset < -55) {
      triggerLightHaptic();
      setDrawerPhase('open');
    }
  }, [drawerDragOffset]);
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

  const activeEquippedFrameId = isViewingOtherUser
    ? String(
        resolvedPublicUser?.equippedFrameId ||
          profileUser?.equippedFrameId ||
          ''
      )
    : myEquippedFrameId;

  const activeEquippedTickId = isViewingOtherUser
    ? String(
        resolvedPublicUser?.equippedTickId ||
          profileUser?.equippedTickId ||
          profileOverview?.equippedTickId ||
          ''
      )
    : myEquippedTickId;

  useEffect(() => {
    if (isViewingOtherUser) return undefined;
    let active = true;
    fetchMyAvatarFrames().then((fs) => {
      if (active && fs && typeof fs.equipped_frame_id === 'string') {
        setMyEquippedFrameId(fs.equipped_frame_id);
      }
    });
    fetchMyVerifiedTicks().then((ts) => {
      if (active && ts && typeof ts.equipped_tick_id === 'string') {
        setMyEquippedTickId(ts.equipped_tick_id);
      }
    });
    const onFramesUpdate = (e) => {
      if (e?.detail && typeof e.detail.equipped_frame_id === 'string') {
        setMyEquippedFrameId(e.detail.equipped_frame_id);
      }
    };
    const onTicksUpdate = (e) => {
      if (e?.detail && typeof e.detail.equipped_tick_id === 'string') {
        setMyEquippedTickId(e.detail.equipped_tick_id);
      }
    };
    window.addEventListener('handover-avatar-frames-updated', onFramesUpdate);
    window.addEventListener('handover-verified-ticks-updated', onTicksUpdate);
    return () => {
      active = false;
      window.removeEventListener('handover-avatar-frames-updated', onFramesUpdate);
      window.removeEventListener('handover-verified-ticks-updated', onTicksUpdate);
    };
  }, [isViewingOtherUser]);

  useEffect(() => {
    if (!activeProfileId) return undefined;
    let active = true;
    const loadTags = () => {
      fetchUserActiveTags(activeProfileId).then((tags) => {
        if (active && Array.isArray(tags)) setUserTags(tags);
      });
    };
    loadTags();
    window.addEventListener('focus', loadTags);
    return () => {
      active = false;
      window.removeEventListener('focus', loadTags);
    };
  }, [activeProfileId]);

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
        if (Array.isArray(data.tags)) {
          setUserTags((prev) => (prev.length > 0 ? prev : data.tags));
        }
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
    window.addEventListener('handover-gifting-stats-updated', onGiftingStatsUpdate);
    return () => {
      window.removeEventListener('handover-daily-status-updated', onDailyUpdate);
      window.removeEventListener('handover-diamonds-updated', onDiamondsUpdate);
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
  const explicitProfileLevel =
    Number(
      giftingStats.profileLevel ??
        overview?.profileLevel ??
        resolvedPublicUser?.profileLevel ??
        profileUser?.profileLevel ??
        profileUser?.profile_level ??
        (!isViewingOtherUser ? (currentUser?.profile_level ?? currentUser?.profileLevel) : null) ??
        0
    ) || null;
  const hasResolvedVipStage = Boolean(
    explicitProfileLevel ||
      giftingXp > 0 ||
      (!loadingProfile && !loadingOverview)
  );
  const levelInfo = getProfileLevelProgress(giftingXp, explicitProfileLevel);
  const vipBackdropUrl = getVipBackdropForLevel(levelInfo.level);
  const vipVideoRawUrl = hasResolvedVipStage
    ? getVipBackdropVideoForLevel(levelInfo.level)
    : null;

  useEffect(() => {
    let active = true;
    if (!vipVideoRawUrl) {
      setVipVideoSrc('');
      return () => {
        active = false;
      };
    }
    getCachedVipVideoSrc(vipVideoRawUrl).then((resolvedSrc) => {
      if (active) {
        setVipVideoSrc(resolvedSrc || vipVideoRawUrl);
      }
    });
    return () => {
      active = false;
    };
  }, [vipVideoRawUrl]);

  useEffect(() => {
    const vid = vipVideoRef.current;
    if (!vid || !vipVideoSrc) return undefined;
    vid.muted = vipMuted;
    vid.play().catch(() => {
      if (!vid.muted) {
        vid.muted = true;
        setVipMuted(true);
        vid.play().catch(() => {});
      }
    });
    return () => {
      try {
        vid.pause();
      } catch {
        // Ignore pause cleanup
      }
    };
  }, [vipVideoSrc, activeProfileId]);

  return (
    <section
      className={`profile-screen is-lvl-${levelInfo.level} is-drawer-${drawerPhase}`}
      aria-label={`${displayName} profile`}
    >
      {/* Full-Stage VIP Level Backdrop (Reveals first, stays behind pulled-up profile drawer) */}
      <div className={`profile-vip-stage is-lvl-${levelInfo.level} is-${drawerPhase}`} aria-hidden="true">
        {hasResolvedVipStage && vipVideoRawUrl ? (
          <video
            ref={vipVideoRef}
            key={vipVideoRawUrl}
            src={vipVideoSrc || vipVideoRawUrl}
            className="profile-vip-backdrop-img profile-vip-backdrop-video"
            autoPlay
            loop
            playsInline
            muted={vipMuted}
            preload="auto"
          />
        ) : hasResolvedVipStage ? (
          <img
            src={vipBackdropUrl}
            alt=""
            className="profile-vip-backdrop-img"
          />
        ) : null}
        <div className="profile-vip-backdrop-scrim" />
        <div className="profile-vip-sunbeam" />
        <ProfileLevelEffectsOverlay level={levelInfo.level} alwaysShow />
        <div className={`profile-vip-reveal-crest ${drawerPhase === 'reveal' ? 'is-flashing' : ''}`}>
          <VipBadgeCrest level={levelInfo.level} size={96} />
        </div>
      </div>

      {/* Pinned Top Controls */}
      <header className="profile-top-bar">
        <div className="profile-top-left-group">
          {isPublicView && (
            <button
              type="button"
              className="profile-circle-btn"
              onClick={() => {
                triggerLightHaptic();
                onClose();
              }}
              aria-label="Go back"
            >
              <BackTriangleIcon />
            </button>
          )}

          {!isViewingOtherUser && (
            <button
              type="button"
              className="profile-top-diamond-pill"
              onClick={() => {
                if (onOpenDiamondShop) {
                  triggerLightHaptic();
                  onOpenDiamondShop();
                }
              }}
              title="Diamond Balance"
            >
              <span>💎</span>
              <strong>{formatDiamondCount(liveMyDiamonds)}</strong>
              {onOpenDiamondShop && (
                <span className="profile-top-diamond-plus">+</span>
              )}
            </button>
          )}

          {vipVideoRawUrl && (
            <button
              type="button"
              className="profile-circle-btn"
              onClick={() => {
                triggerLightHaptic();
                setVipMuted((prev) => {
                  const next = !prev;
                  if (vipVideoRef.current) {
                    vipVideoRef.current.muted = next;
                    if (!next) {
                      vipVideoRef.current.play().catch(() => {});
                    }
                  }
                  return next;
                });
              }}
              aria-label={vipMuted ? 'Unmute VIP video' : 'Mute VIP video'}
              title={vipMuted ? 'Unmute VIP sound' : 'Mute VIP sound'}
            >
              {vipMuted ? '🔇' : '🔊'}
            </button>
          )}
        </div>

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
            {onOpenInviteUsers && (
              <button
                type="button"
                className="profile-invite-top-btn"
                onClick={() => {
                  triggerLightHaptic();
                  onOpenInviteUsers();
                }}
                aria-label="Invite friends"
                title="Invite Friends & Earn 💎"
              >
                <span>🎁</span>
                <span>Invite</span>
              </button>
            )}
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
      <div className={`profile-scroll is-drawer-${drawerPhase}`}>
        {/* Transparent VIP Stage Window (tap to peek full VIP artwork) */}
        <div
          className="profile-vip-spacer"
          onClick={() => {
            triggerLightHaptic();
            setDrawerPhase((prev) => (prev === 'peek' ? 'open' : 'peek'));
          }}
        />

        <div
          className={`profile-ref-sheet is-drawer-${drawerPhase}`}
          style={
            drawerDragOffset
              ? { transform: `translateY(${drawerDragOffset}px)`, transition: 'none' }
              : undefined
          }
        >
          <div
            className="profile-drawer-handle-bar"
            onTouchStart={handleDrawerTouchStart}
            onTouchMove={handleDrawerTouchMove}
            onTouchEnd={handleDrawerTouchEnd}
            onClick={() => {
              triggerLightHaptic();
              setDrawerPhase((prev) => (prev === 'peek' ? 'open' : 'peek'));
            }}
            role="button"
            tabIndex={0}
            aria-label="Toggle profile drawer"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDrawerPhase((prev) => (prev === 'peek' ? 'open' : 'peek'));
              }
            }}
          >
            <span className="profile-drawer-handle-pill" />
          </div>

          {/* Overlapping Left Avatar + Top-Right Action Chips */}
          <div className="profile-ref-top-row">
            <div className="profile-ref-avatar-overlap">
              <FramedCircleAvatar
                src={avatarSrc}
                alt={displayName}
                frameId={activeEquippedFrameId}
                size={84}
              />
            </div>

            <div className="profile-ref-top-actions">
              {isViewingOtherUser ? (
                <>
                  <button
                    type="button"
                    className={`profile-ref-action-btn is-primary ${
                      isFollowing ? 'following' : ''
                    }`}
                    onClick={handleToggleFollow}
                    disabled={followBusy || !activeProfileId}
                  >
                    {isFollowing ? 'Following' : '+ Follow'}
                  </button>
                  <button
                    type="button"
                    className="profile-ref-action-btn"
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
                </>
              ) : (
                <>
                  {onOpenDailyDiamonds && (() => {
                    const dailyClaimedToday = Boolean(dailyStatus?.claimed_today);
                    const dailyNextDay = Math.max(
                      1,
                      Math.min(
                        30,
                        Number(dailyStatus?.next_claim_day) ||
                          (Number(dailyStatus?.current_day) || 0) + 1
                      )
                    );
                    return (
                      <button
                        type="button"
                        className={`profile-ref-action-btn ${dailyClaimedToday ? '' : 'is-primary'}`}
                        onClick={() => {
                          triggerLightHaptic();
                          onOpenDailyDiamonds();
                        }}
                      >
                        🎁 {dailyClaimedToday ? `Day ${dailyStatus?.current_day || 1}` : `Claim Day ${dailyNextDay}`}
                      </button>
                    );
                  })()}
                  {onOpenSettings && (
                    <button
                      type="button"
                      className="profile-ref-action-btn"
                      onClick={() => {
                        triggerLightHaptic();
                        onOpenSettings();
                      }}
                    >
                      Edit
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="profile-body">
            {/* Left-Aligned Identity Block */}
            <div className="profile-ref-identity">
              <div className="profile-ref-name-line">
                <h1 className="profile-name">
                  {loadingProfile ? 'Loading...' : displayName}
                </h1>
                <VerifiedTickBadge tickId={activeEquippedTickId} size={20} />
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
              </div>

              <button
                type="button"
                className="profile-ref-id-row"
                onClick={handleCopyHandle}
                title="Copy handle"
              >
                <span>@{username}</span>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="9" y="9" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="2" />
                  <path d="M6 15H5C3.9 15 3 14.1 3 13V5C3 3.9 3.9 3 5 3H13C14.1 3 15 3.9 15 5V6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>

              <div className="profile-ref-badges">
                <button
                  type="button"
                  className="profile-vip-badge-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    setShowLevelRoadmap(true);
                  }}
                  title={`View ${levelInfo.name} levels & rewards`}
                >
                  <VipBadgeCrest level={levelInfo.level} size={36} compact />
                </button>

                <span className={`profile-ref-role-pill ${isFounder ? 'is-founder' : 'is-creator'}`}>
                  {isFounder ? 'Founder' : 'Creator'}
                </span>

                <span className="profile-ref-gift-pill" title="Gifts received">
                  🎁 {formatDiamondCount(giftReceived)} 💎
                </span>
              </div>

              {(() => {
                const visibleTags =
                  userTags.length > 0
                    ? userTags
                    : Array.isArray(overview?.tags) && overview.tags.length > 0
                      ? overview.tags
                      : Array.isArray(resolvedPublicUser?.tags)
                        ? resolvedPublicUser.tags
                        : Array.isArray(profileUser?.tags)
                          ? profileUser.tags
                          : [];
                if (visibleTags.length === 0) return null;
                return (
                  <div className="profile-ref-tags-wrap" aria-label="Profile Tags">
                    {visibleTags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        className="profile-ref-tag-btn"
                        onClick={() => {
                          triggerLightHaptic();
                          setSelectedTagInfo(tag);
                        }}
                        title={`${tag.name} (${tag.category})`}
                      >
                        <img
                          src={tag.svg_url || tag.svgUrl}
                          alt={tag.name}
                          className="profile-ref-tag-svg"
                        />
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* 3-Column Stats Card (Following | Followers | Posts) */}
            <div className="profile-ref-stats-card">
              <div className="profile-stat">
                <div className="profile-stat-value">{overview.followingCount}</div>
                <div className="profile-stat-label">Following</div>
              </div>
              <div className="profile-stat">
                <div className="profile-stat-value">{overview.followersCount}</div>
                <div className="profile-stat-label">Followers</div>
              </div>
              <div className="profile-stat">
                <div className="profile-stat-value">{overview.postsCount}</div>
                <div className="profile-stat-label">Posts</div>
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
                  <VipBadgeCrest level={levelInfo.level} size={44} compact />
                  <div className="profile-level-tier-copy">
                    <span className="profile-level-tier-title">
                      {levelInfo.name}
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
                aria-label={`${levelInfo.name} progress`}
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
                      )} 💎 → ${levelInfo.nextLevel.name}`}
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

            <div
              className="profile-ref-intro-card"
              onClick={() => {
                if (!isViewingOtherUser && onOpenSettings) {
                  triggerLightHaptic();
                  onOpenSettings();
                }
              }}
              role={!isViewingOtherUser && onOpenSettings ? 'button' : undefined}
              tabIndex={!isViewingOtherUser && onOpenSettings ? 0 : undefined}
            >
              <div className="profile-ref-intro-head">
                <h2>Introduction</h2>
                {!isViewingOtherUser && onOpenSettings && (
                  <span className="profile-ref-intro-chevron" aria-hidden="true">›</span>
                )}
              </div>
              <p className="profile-ref-intro-body">
                {bioText ||
                  (isViewingOtherUser
                    ? `${displayName} hasn't added an introduction yet.`
                    : 'No introduction yet — tap to add your bio in Settings.')}
              </p>
            </div>

            {(() => {
              const userPosts = Array.isArray(overview.posts) ? overview.posts : [];
              const userOvers = Array.isArray(overview.overs) ? overview.overs : [];
              return (
                <>
                  <div
                    className="profile-content-tabs"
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
                  </div>

                  {contentTab === 'overs' ? (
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
                <h2 className="deal-applicants-title">VIP Levels (1 – 10)</h2>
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
                        <span>{tier.name}</span>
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
      {selectedTagInfo && (
        <div
          className="cr-seat-modal-backdrop"
          onClick={() => setSelectedTagInfo(null)}
          role="presentation"
        >
          <div
            className="cr-seat-modal-sheet"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label={selectedTagInfo.name}
          >
            <div className="sheet-handle" />
            <div className="profile-tag-modal-body">
              <img
                src={selectedTagInfo.svg_url}
                alt={selectedTagInfo.name}
                className="profile-tag-modal-svg"
              />
              <h3>{selectedTagInfo.name}</h3>
              <span className="profile-tag-modal-cat">
                {selectedTagInfo.category} ·{' '}
                {selectedTagInfo.is_official_only ? 'Official Badge' : '7-Day Rolling Tag'}
              </span>
              <p className="profile-tag-modal-req">{selectedTagInfo.req_label}</p>
              <div className="profile-tag-modal-exp">
                {selectedTagInfo.expires_at
                  ? `Expires: ${new Date(selectedTagInfo.expires_at).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })} (renews +7d when active)`
                  : 'Permanent Official Badge'}
              </div>
              <button
                type="button"
                className="cr-seat-modal-btn is-primary"
                onClick={() => setSelectedTagInfo(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
