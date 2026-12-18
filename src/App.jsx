import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import avatarDefault from './assets/avatar-default.jpg';
import heroCollage from './assets/hero-collage.png';
import {
  BackTriangleIcon,
  ChatTabIcon,
  HomeTabIcon,
  OversTabIcon,
  ProfileTabIcon,
  RoomsTabIcon,
  SearchIcon,
  SearchTabIcon,
} from './components/Icons';
import {
  PROMO_BY_CATEGORY,
  USER_PROFILES,
} from './data/brandsData';
import ChatScreen from './components/ChatScreen';
import BottomNav from './components/BottomNav';
import BrandDealDetailScreen from './components/BrandDealDetailScreen';
import BrandDealsScreen from './components/BrandDealsScreen';
import CallsHistoryScreen from './components/CallsHistoryScreen';
import CreateBrandDealScreen from './components/CreateBrandDealScreen';
import CreateOverScreen from './components/CreateOverScreen';
import CreatePostScreen from './components/CreatePostScreen';
import CreatorsScreen from './components/CreatorsScreen';
import FoundersScreen from './components/FoundersScreen';
import HomeFeedScreen from './components/HomeFeedScreen';
import {
  LiveNotificationBanner,
  NotificationPermissionPrompt,
} from './components/NotificationOverlay';
import NotificationsScreen from './components/NotificationsScreen';
import OnboardingScreen from './components/OnboardingScreen';
import OversScreen from './components/OversScreen';
import PasscodeLockScreen from './components/PasscodeLockScreen';
import ProfileScreen from './components/ProfileScreen';
import ProfileSetupScreen from './components/ProfileSetupScreen';
import RoleOnboardingFlow from './components/RoleOnboardingFlow';
import DailyDiamondsScreen from './components/DailyDiamondsScreen';
import DiamondShopScreen from './components/DiamondShopScreen';
import InviteUsersScreen from './components/InviteUsersScreen';
import { getAwsApiOrigin } from './lib/supabase';
import RoomsScreen from './components/RoomsScreen';
import SettingsScreen from './components/SettingsScreen';
import SignInScreen from './components/SignInScreen';
import SplashScreen from './components/SplashScreen';
import GlobalMinimizedAudioBar from './components/GlobalMinimizedAudioBar';
import VoiceCallOverlay from './components/VoiceCallOverlay';
import ErrorBoundary from './components/ErrorBoundary';
import { invalidateCachePrefix } from './services/clientCache';
import { callNativeBridge } from './utils/callNativeBridge';
import { persistentAudioSessionManager } from './services/persistentAudioSessionManager';
import {
  clearStoredOnboardingState,
  fetchMyDiamondBalance,
  getCachedDiamondBalance,
  getStoredOnboardingState,
  persistLocalProfile,
  saveOnboardedProfile,
  searchProfilesByName,
  syncProfileFromSupabase,
  toggleFollowProfile,
  updateCachedDiamondBalance,
  getStoredSessionToken,
} from './services/profileService';
import {
  fetchMyNotifications,
  getCachedNotifications,
  markAllNotificationsReadInDb,
  markNotificationReadInDb,
  subscribeRealtimeChannel,
} from './services/notificationsService';
import { fetchFeedPosts } from './services/feedService';
import { fetchLiveEconomyCatalog } from './services/economyCatalogService';
import {
  fetchMyDirectThreads,
  preloadDirectThreadsMessages,
  upsertDmThreadInCache,
} from './services/chatService';
import { fetchOversFeed } from './services/oversService';
import {
  joinOfficialSupportRoom,
  listPublicAudioRooms,
} from './services/audioRoomsService';
import { fetchBrandDeals } from './services/dealsService';
import { fetchFoundersDirectory } from './services/foundersService';
import { fetchCreatorsDirectory } from './services/creatorsService';
import {
  buildActivityAlert,
  buildDmAlert,
  getNotificationPermission,
  sendOsNotification,
  syncDevicePushSubscription,
} from './services/nativeNotifySender';
import {
  fetchLivePermissionsSnapshot,
  markStartupPermissionsHandled,
  openSystemSettingsForPermission,
  requestAllRuntimePermissions,
  shouldShowStartupPermissionsModal,
  syncPushNotificationsWithServer,
} from './services/permissionsService';
import {
  clearStoredSettings,
  DEFAULT_SETTINGS,
  fetchUserSettings,
  getStoredSettings,
  saveUserSettings,
} from './services/settingsService';
import { playNotificationSound, unlockAudio } from './services/soundService';
import {
  CALL_TERMINAL_STATES,
  cancelVoiceCall,
  declineVoiceCall,
  formatCallStatusLabel,
  initiateVoiceCall,
  startCallEngineLifecycle,
  transitionVoiceCall,
  unregisterDeviceOnLogout,
} from './services/callEngine';
import { checkNativeApkOtaUpdate } from './utils/appUpdater';
import { triggerLightHaptic } from './utils/nativeBridge';

const TABS = [
  { id: 'home', label: 'Home', Icon: HomeTabIcon },
  { id: 'chat', label: 'Chat', Icon: ChatTabIcon },
  { id: 'overs', label: 'Overs', Icon: OversTabIcon },
  { id: 'search', label: 'Rooms', Icon: RoomsTabIcon },
  { id: 'profile', label: 'Profile', Icon: ProfileTabIcon },
];

const TAB_ORDER = { home: 0, chat: 1, overs: 2, search: 3, profile: 4 };

function routeForSnapshot(snap) {
  if (!snap || snap.flowStep === 'onboarding') return '/auth';
  if (snap.flowStep === 'signin') return '/signin';
  if (snap.flowStep === 'setup') return '/onboarding/profile';
  if (snap.flowStep === 'role') {
    if (snap.roleSubStep === 'founder-1') return '/onboarding/founder';
    if (snap.roleSubStep === 'founder-2') return '/onboarding/founder/details';
    if (snap.roleSubStep === 'creator-1') return '/onboarding/creator';
    return '/onboarding/role';
  }
  if (snap.activeTab === 'home') {
    if (snap.createPage === 'post') return '/create-post';
    if (snap.createPage === 'over') return '/create-over';
    if (snap.createPage === 'deal') return '/create-deal';
    if (snap.foundersOpen) return '/founders';
    if (snap.creatorsOpen) return '/creators';
    if (snap.notificationsOpen) return '/notifications';
    if (snap.activeCommentsPostId) {
      return `/post/${snap.activeCommentsPostId}/comments`;
    }
    return '/home';
  }
  if (snap.activeTab === 'chat') {
    if (snap.callsHistoryOpen) return '/calls';
    return snap.activeChatId ? `/chat/${snap.activeChatId}` : '/chat';
  }
  if (snap.activeTab === 'overs') {
    return '/overs';
  }
  if (snap.activeTab === 'search') {
    if (snap.viewedUsername) {
      return `/u/${snap.viewedUsername}`;
    }
    if (snap.brandDealsOpen && snap.selectedDealId) {
      return `/deals/${snap.selectedDealId}`;
    }
    return snap.brandDealsOpen ? '/deals' : '/rooms';
  }
  if (snap.activeTab === 'profile') {
    if (snap.inviteUsersOpen) return '/invite';
    if (snap.diamondShopOpen) return '/shop';
    if (snap.dailyDiamondsOpen) return '/diamonds';
    return snap.settingsOpen ? '/settings' : '/profile';
  }
  return '/home';
}

function snapshotFromPathname(pathname, alreadyOnboarded) {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  const base = {
    flowStep: alreadyOnboarded ? 'main' : 'onboarding',
    roleSubStep: 'role',
    activeTab: 'home',
    brandDealsOpen: false,
    selectedDealId: null,
    viewedUsername: null,
    hasPostModal: false,
    activeChatId: null,
    callsHistoryOpen: false,
    activeCommentsPostId: null,
    notificationsOpen: false,
    foundersOpen: false,
    creatorsOpen: false,
    createPage: null,
    settingsOpen: false,
    dailyDiamondsOpen: false,
    diamondShopOpen: false,
    inviteUsersOpen: false,
    focusedOverId: '',
  };
  const urlParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  if (typeof window !== 'undefined') {
    try {
      const refParam =
        urlParams?.get('ref') || (path.startsWith('/invite/') ? path.slice(8).split('/')[0] : '');
      const cleanRef = String(refParam || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .toUpperCase();
      if (cleanRef) {
        window.localStorage.setItem('handover_invite_ref', cleanRef);
        fetch(`${getAwsApiOrigin()}/api/referrals/track-click`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inviteCode: cleanRef }),
        }).catch(() => {});
      }
    } catch {
      // Ignore referral capture error
    }
  }
  const queryOverId = String(urlParams?.get('over') || '').trim();
  if (alreadyOnboarded && queryOverId) {
    return { ...base, flowStep: 'main', activeTab: 'overs', focusedOverId: queryOverId };
  }
  if (!alreadyOnboarded) {
    if (path === '/signin') return { ...base, flowStep: 'signin' };
    if (path === '/signup' || path === '/onboarding/profile') {
      return { ...base, flowStep: 'setup' };
    }
    if (
      path === '/onboarding/role' ||
      path === '/onboarding/founder' ||
      path === '/onboarding/founder/details' ||
      path === '/onboarding/creator'
    ) {
      return { ...base, flowStep: 'setup' };
    }
    return base;
  }
  if (path === '/create-post') {
    return { ...base, flowStep: 'main', activeTab: 'home', createPage: 'post' };
  }
  if (path === '/create-over') {
    return { ...base, flowStep: 'main', activeTab: 'home', createPage: 'over' };
  }
  if (path === '/create-deal') {
    return { ...base, flowStep: 'main', activeTab: 'home', createPage: 'deal' };
  }
  if (path === '/founders') {
    return { ...base, flowStep: 'main', activeTab: 'home', foundersOpen: true };
  }
  if (path === '/creators') {
    return { ...base, flowStep: 'main', activeTab: 'home', creatorsOpen: true };
  }
  if (path === '/notifications') {
    return { ...base, flowStep: 'main', activeTab: 'home', notificationsOpen: true };
  }
  const commentsMatch = path.match(/^\/post\/([^/]+)\/comments$/);
  if (commentsMatch) {
    return {
      ...base,
      flowStep: 'main',
      activeTab: 'home',
      activeCommentsPostId: commentsMatch[1],
    };
  }
  if (path === '/chat') return { ...base, flowStep: 'main', activeTab: 'chat' };
  if (path === '/calls') return { ...base, flowStep: 'main', activeTab: 'chat', callsHistoryOpen: true };
  if (path === '/overs') return { ...base, flowStep: 'main', activeTab: 'overs' };
  if (path.startsWith('/overs/')) {
    const overId = path.slice('/overs/'.length).trim();
    return { ...base, flowStep: 'main', activeTab: 'overs', focusedOverId: overId };
  }
  if (path.startsWith('/chat/')) {
    return {
      ...base,
      flowStep: 'main',
      activeTab: 'chat',
      activeChatId: path.slice('/chat/'.length) || null,
    };
  }
  if (path === '/deals') {
    return { ...base, flowStep: 'main', activeTab: 'search', brandDealsOpen: true };
  }
  if (path.startsWith('/deals/')) {
    const dealId = path.slice('/deals/'.length) || null;
    return {
      ...base,
      flowStep: 'main',
      activeTab: 'search',
      brandDealsOpen: true,
      selectedDealId: dealId,
    };
  }
  if (path.startsWith('/u/')) {
    const uname = decodeURIComponent(path.slice('/u/'.length) || '') || null;
    return {
      ...base,
      flowStep: 'main',
      activeTab: 'search',
      viewedUsername: uname,
    };
  }
  if (path === '/search' || path === '/rooms') return { ...base, flowStep: 'main', activeTab: 'search' };
  if (path === '/invite') {
    return { ...base, flowStep: 'main', activeTab: 'profile', inviteUsersOpen: true };
  }
  if (path === '/shop') {
    return { ...base, flowStep: 'main', activeTab: 'profile', diamondShopOpen: true };
  }
  if (path === '/diamonds') {
    return { ...base, flowStep: 'main', activeTab: 'profile', dailyDiamondsOpen: true };
  }
  if (path === '/settings') {
    return { ...base, flowStep: 'main', activeTab: 'profile', settingsOpen: true };
  }
  if (path === '/profile') return { ...base, flowStep: 'main', activeTab: 'profile' };
  return { ...base, flowStep: 'main', activeTab: 'home' };
}

function captureStripeReturnFromUrl() {
  if (typeof window === 'undefined') return null;
  try {
    const sp = new URLSearchParams(window.location.search || '');
    const status = sp.get('stripe_status') || '';
    const sessionId = sp.get('session_id') || '';
    const orderId = sp.get('order_id') || '';
    if (!status) return null;
    return { status, sessionId, orderId };
  } catch {
    return null;
  }
}

export default function App() {
  const initialStored = useMemo(() => getStoredOnboardingState(), []);
  const initialSettings = useMemo(() => getStoredSettings(), []);
  const alreadyOnboarded = Boolean(initialStored);
  const initialRouteSnap = useMemo(
    () => snapshotFromPathname(window.location.pathname, alreadyOnboarded),
    [alreadyOnboarded]
  );

  const [showSplash, setShowSplash] = useState(
    () => !(initialRouteSnap.activeChatId || initialRouteSnap.notificationsOpen)
  );
  const [settings, setSettings] = useState(initialSettings);
  const [appLocked, setAppLocked] = useState(
    Boolean(
      alreadyOnboarded &&
        initialSettings.biometricLockEnabled &&
        initialSettings.hasPasscode
    )
  );
  const [settingsOpen, setSettingsOpen] = useState(
    Boolean(initialRouteSnap.settingsOpen)
  );
  const [dailyDiamondsOpen, setDailyDiamondsOpen] = useState(
    Boolean(initialRouteSnap.dailyDiamondsOpen)
  );
  const [diamondShopOpen, setDiamondShopOpen] = useState(
    Boolean(initialRouteSnap.diamondShopOpen)
  );
  const [inviteUsersOpen, setInviteUsersOpen] = useState(
    Boolean(initialRouteSnap.inviteUsersOpen)
  );
  const [stripeReturn, setStripeReturn] = useState(() =>
    captureStripeReturnFromUrl()
  );
  const [profileId, setProfileId] = useState(initialStored?.id || null);
  const [myDiamonds, setMyDiamonds] = useState(() => getCachedDiamondBalance());
  const [flowStep, setFlowStep] = useState(initialRouteSnap.flowStep); // onboarding | setup | role | main
  const [roleSubStep, setRoleSubStep] = useState(initialRouteSnap.roleSubStep); // role | founder-1 | founder-2 | creator-1
  const [setupData, setSetupData] = useState(
    initialStored?.setupData || {
      name: '',
      username: '',
      avatar: avatarDefault,
      password: '',
    }
  );
  const [setupError, setSetupError] = useState('');
  const [roleDetails, setRoleDetails] = useState(
    initialStored?.roleDetails || null
  );
  const [activeTab, setActiveTab] = useState(initialRouteSnap.activeTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchedUsers, setSearchedUsers] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [viewedUsername, setViewedUsername] = useState(
    initialRouteSnap.viewedUsername || null
  );
  const [viewedUserObj, setViewedUserObj] = useState(null);
  const [activeChatPeer, setActiveChatPeer] = useState(null);
  const [selectedUser, setSelectedUser] = useState(
    initialStored?.setupData?.name
      ? { ...USER_PROFILES[0], name: initialStored.setupData.name }
      : USER_PROFILES[0]
  );
  const [brandDealsOpen, setBrandDealsOpen] = useState(
    Boolean(initialRouteSnap.brandDealsOpen)
  );
  const [selectedDealId, setSelectedDealId] = useState(
    initialRouteSnap.selectedDealId || null
  );
  const [selectedDealObj, setSelectedDealObj] = useState(null);
  const [editingDealObj, setEditingDealObj] = useState(null);
  const [selectedPost, setSelectedPost] = useState(null);
  const [customOvers, setCustomOvers] = useState([]);
  const [focusedOverId, setFocusedOverId] = useState(
    initialRouteSnap.focusedOverId || ''
  );
  const [activeChatId, setActiveChatId] = useState(initialRouteSnap.activeChatId);
  const [callsHistoryOpen, setCallsHistoryOpen] = useState(
    Boolean(initialRouteSnap.callsHistoryOpen)
  );
  const [activeVoiceCall, setActiveVoiceCall] = useState(null);
  const [callMinimized, setCallMinimized] = useState(false);
  const [callTerminalText, setCallTerminalText] = useState('');
  const [callNoticeToast, setCallNoticeToast] = useState('');
  const [apkOtaUpdate, setApkOtaUpdate] = useState(null);
  const callTerminalTimerRef = useRef(null);
  const pendingDial = useRef(null);
  const callEngine = useRef(null);
  const [activeCommentsPostId, setActiveCommentsPostId] = useState(
    initialRouteSnap.activeCommentsPostId || null
  );
  const [notificationsOpen, setNotificationsOpen] = useState(
    initialRouteSnap.notificationsOpen
  );
  const [searchPageOpen, setSearchPageOpen] = useState(false);
  const [foundersOpen, setFoundersOpen] = useState(
    Boolean(initialRouteSnap.foundersOpen)
  );
  const [creatorsOpen, setCreatorsOpen] = useState(
    Boolean(initialRouteSnap.creatorsOpen)
  );
  const [createPage, setCreatePage] = useState(
    initialRouteSnap.createPage || null
  );
  const [notifications, setNotifications] = useState(
    () => getCachedNotifications() || []
  );
  const [notifPromptMode, setNotifPromptMode] = useState(null); // null | 'permissions' | 'permission' | 'ios-install'
  const [notifPromptBusy, setNotifPromptBusy] = useState(false);
  const [permSnapshot, setPermSnapshot] = useState(null);
  const [welcomeDiamondsModal, setWelcomeDiamondsModal] = useState({
    open: false,
    diamonds: 5000,
  });
  const [liveAlert, setLiveAlert] = useState(null);
  const [exitHint, setExitHint] = useState(false);
  const [transitionMode, setTransitionMode] = useState('none'); // none | push | pop | tab-right | tab-left

  const isPoppingRef = useRef(false);
  const historyReadyRef = useRef(false);
  const lastRootBackRef = useRef(0);
  const exitTimerRef = useRef(null);
  const seenNotifIdsRef = useRef(new Set());
  const notifHydratedRef = useRef(false);
  const seenDmIdsRef = useRef(new Set());
  const dmHydratedRef = useRef(false);
  const liveAlertTimerRef = useRef(null);
  const settingsRef = useRef(settings);
  const activeTabRef = useRef(activeTab);
  const activeChatRef = useRef(activeChatId);

  settingsRef.current = settings;
  activeTabRef.current = activeTab;
  activeChatRef.current = activeChatId;

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => n.unread).length,
    [notifications]
  );

  const navigateFromNotification = useCallback((url, peer = null) => {
    const cleanUrl = String(url || '/notifications').split('?')[0];
    setTransitionMode('push');
    setSettingsOpen(false);
    setDailyDiamondsOpen(false);
    setDiamondShopOpen(false);
    setInviteUsersOpen(false);
    setBrandDealsOpen(false);
    setSelectedDealId(null);
    setViewedUsername(null);
    setViewedUserObj(null);
    setFoundersOpen(false);
    setCreatorsOpen(false);
    setCreatePage(null);
    setActiveCommentsPostId(null);
    setSelectedPost(null);

    if (cleanUrl === '/chat' || cleanUrl.startsWith('/chat/')) {
      const chatPeerId = cleanUrl.startsWith('/chat/')
        ? cleanUrl.slice('/chat/'.length).replace(/\/+$/, '')
        : '';
      setNotificationsOpen(false);
      if (peer) setActiveChatPeer(peer);
      if (chatPeerId) {
        setActiveChatId(chatPeerId);
      } else {
        setActiveChatId(null);
      }
      setActiveTab('chat');
      return;
    }

    setActiveChatId(null);
    setActiveTab('home');
    setNotificationsOpen(true);
  }, []);

  const dispatchIncomingAlert = useCallback(
    (alert) => {
      if (!alert || settingsRef.current?.notificationsEnabled === false) return;
      if (
        alert.kind === 'message' &&
        activeTabRef.current === 'chat' &&
        activeChatRef.current === alert.peer?.id &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        return;
      }

      triggerLightHaptic();
      playNotificationSound({
        type: alert.kind === 'message' ? 'message' : 'notification',
      });

      let updatedCount = 1;
      let combinedBody = alert.body || '';

      setLiveAlert((prev) => {
        // Group messages from the same sender or thread under the SAME notification
        const isSameSender =
          prev &&
          ((alert.peer?.id && prev.peer?.id === alert.peer?.id) ||
            (alert.senderId && prev.senderId === alert.senderId) ||
            (alert.tag && prev.tag === alert.tag));

        if (isSameSender) {
          const prevList = Array.isArray(prev.messages)
            ? prev.messages
            : [prev.body].filter(Boolean);
          const isDuplicate = prevList[prevList.length - 1] === alert.body;
          const updatedMessages = isDuplicate
            ? prevList
            : [...prevList, alert.body];
          updatedCount = updatedMessages.length;
          combinedBody = updatedMessages.slice(-3).map((m) => `• ${m}`).join('\n');

          return {
            ...prev,
            ...alert,
            count: updatedCount,
            messages: updatedMessages,
            body: alert.body,
            bumpKey: Date.now(),
          };
        }

        return {
          ...alert,
          count: 1,
          messages: [alert.body].filter(Boolean),
          bumpKey: Date.now(),
        };
      });

      // Keep open and reset dismiss timer so user can read grouped messages
      if (liveAlertTimerRef.current) clearTimeout(liveAlertTimerRef.current);
      liveAlertTimerRef.current = setTimeout(() => {
        setLiveAlert(null);
      }, 5500);

      if (getNotificationPermission() === 'granted') {
        const notifTitle =
          updatedCount > 1
            ? `${alert.title} (${updatedCount} messages)`
            : alert.title;
        sendOsNotification({
          title: notifTitle,
          body: combinedBody || alert.body,
          icon: alert.avatar || '/icon-192.png',
          tag: alert.tag,
          url: alert.url,
          onFallbackClick: (targetUrl) =>
            navigateFromNotification(targetUrl, alert.peer || null),
        });
      }
    },
    [navigateFromNotification]
  );

  const refreshNotifications = useCallback(async ({ force = false } = {}) => {
    if (!profileId) {
      seenNotifIdsRef.current = new Set();
      notifHydratedRef.current = false;
      setNotifications([]);
      return;
    }
    const rows = await fetchMyNotifications({ force });
    if (!Array.isArray(rows)) return;

    if (!notifHydratedRef.current) {
      rows.forEach((row) => seenNotifIdsRef.current.add(row.id));
      notifHydratedRef.current = true;
    } else {
      const unseen = rows.filter(
        (row) => row.unread && !seenNotifIdsRef.current.has(row.id)
      );
      rows.forEach((row) => seenNotifIdsRef.current.add(row.id));
      if (unseen.length > 0) {
        dispatchIncomingAlert(buildActivityAlert(unseen[0]));
      }
    }

    setNotifications(rows);
  }, [profileId, dispatchIncomingAlert]);

  const refreshGlobalIncomingDms = useCallback(async ({ force = false } = {}) => {
    if (!profileId) {
      seenDmIdsRef.current = new Set();
      dmHydratedRef.current = false;
      return;
    }

    const threads = await fetchMyDirectThreads({ force });
    if (!Array.isArray(threads)) return;

    if (!dmHydratedRef.current) {
      threads.forEach((t) => {
        if (t.lastMessageId) seenDmIdsRef.current.add(t.lastMessageId);
      });
      dmHydratedRef.current = true;
      return;
    }

    const freshIncoming = threads.filter(
      (t) =>
        t.lastMessageId &&
        !seenDmIdsRef.current.has(t.lastMessageId) &&
        t.lastSenderId &&
        t.lastSenderId !== profileId
    );
    threads.forEach((t) => {
      if (t.lastMessageId) seenDmIdsRef.current.add(t.lastMessageId);
    });

    if (freshIncoming.length > 0) {
      dispatchIncomingAlert(buildDmAlert(freshIncoming[0]));
    }
  }, [profileId, dispatchIncomingAlert]);

  // Reset baseline hydration when signed-in profile changes
  useEffect(() => {
    seenNotifIdsRef.current = new Set();
    notifHydratedRef.current = false;
    seenDmIdsRef.current = new Set();
    dmHydratedRef.current = false;
  }, [profileId]);

  // Listen globally for incoming notifications & direct messages across all tabs
  useEffect(() => {
    refreshNotifications();
    refreshGlobalIncomingDms();
    if (!profileId) return undefined;

    const unsubNotif = subscribeRealtimeChannel(
      `notif:${profileId}`,
      'new_notification',
      (payload) => {
        if (payload?.type === 'diamond_topup' && Number.isFinite(Number(payload.diamonds))) {
          const nextBal = Math.max(0, Math.floor(Number(payload.diamonds)));
          const addedAmt = Math.max(0, Math.floor(Number(payload.added) || 0));
          updateCachedDiamondBalance(nextBal);
          setMyDiamonds(nextBal);
          invalidateCachePrefix('profile:overview:');
          invalidateCachePrefix('profile:public:');
          if (addedAmt > 0) {
            dispatchIncomingAlert({
              id: `dia-topup-${payload.ts || Date.now()}`,
              type: 'diamond_topup',
              actor: 'Handover',
              text: `+${addedAmt.toLocaleString('en-US')} 💎 credited to your wallet!`,
              avatar: '',
              ts: payload.ts || Date.now(),
            });
          }
          return;
        }
        if (payload?.type && (payload?.actorName || payload?.actorId)) {
          const rtTag = `rt-${payload.type}-${payload.postId || payload.actorId || Date.now()}`;
          if (!seenNotifIdsRef.current.has(rtTag)) {
            seenNotifIdsRef.current.add(rtTag);
            dispatchIncomingAlert(
              buildActivityAlert({
                id: rtTag,
                type: payload.type,
                actor: payload.actorName || 'Handover Member',
                avatar: payload.actorAvatar || '',
                comment: payload.commentText || '',
                postId: payload.postId || null,
              })
            );
          }
        }
        refreshNotifications({ force: true });
      }
    );
    const unsubDm = subscribeRealtimeChannel(
      `dm:${profileId}`,
      'new_dm',
      (payload) => {
        if (payload?.senderId) {
          const isOpenWithSender =
            activeTabRef.current === 'chat' &&
            activeChatRef.current === payload.senderId &&
            typeof document !== 'undefined' &&
            document.visibilityState === 'visible';
          upsertDmThreadInCache({
            peerId: payload.senderId,
            peerName: payload.senderName || 'New Message',
            peerAvatar: payload.senderAvatar || '',
            text: payload.text || '',
            createdAt: payload.createdAt || new Date().toISOString(),
            lastMessageId: payload.id || '',
            senderId: payload.senderId,
            currentUserId: profileId,
            incrementUnread: !isOpenWithSender,
          });
        }
        if (
          payload?.id &&
          payload?.senderId &&
          payload.senderId !== profileId &&
          !seenDmIdsRef.current.has(payload.id)
        ) {
          seenDmIdsRef.current.add(payload.id);
          dispatchIncomingAlert({
            id: `dm-${payload.id}`,
            kind: 'message',
            label: 'Message',
            title: payload.senderName || 'New Message',
            body: payload.text || 'Sent you a message',
            avatar: payload.senderAvatar || '',
            peer: {
              id: payload.senderId,
              name: payload.senderName || 'Member',
              avatar: payload.senderAvatar || '',
            },
            url: `/chat/${payload.senderId}`,
            tag: `dm-${payload.senderId}`,
          });
        }
        refreshGlobalIncomingDms({ force: true });
      }
    );

    const unsubLobbyCatalog = subscribeRealtimeChannel(
      'rooms_lobby',
      'lobby_sync',
      (payload) => {
        if (payload?.type === 'economy_catalog_updated') {
          fetchLiveEconomyCatalog({ force: true });
        }
      }
    );

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      refreshNotifications();
      refreshGlobalIncomingDms({ force: false });
    }, 25000);

    return () => {
      unsubNotif();
      unsubDm();
      unsubLobbyCatalog();
      clearInterval(timer);
    };
  }, [
    profileId,
    dispatchIncomingAlert,
    refreshNotifications,
    refreshGlobalIncomingDms,
  ]);

  // Warm home feed & live economy catalog immediately during splash
  useEffect(() => {
    fetchLiveEconomyCatalog().catch(() => {});
    if (!alreadyOnboarded) return;
    fetchFeedPosts().catch(() => {});
  }, [alreadyOnboarded]);

  // Idle prefetch slim tabs & top chat histories so switching screens or opening chats is instant
  useEffect(() => {
    if (flowStep !== 'main' || showSplash || !profileId) return undefined;
    const t1 = setTimeout(() => {
      fetchOversFeed({ limit: 15 })
        .then((rows) => {
          if (!Array.isArray(rows)) return;
          rows
            .filter((r) => r?.videoUrl && !r.videoUrl.startsWith('data:'))
            .slice(0, 3)
            .forEach((r) => {
              fetch(r.videoUrl, { headers: { Range: 'bytes=0-262143' } }).catch(
                () => {}
              );
            });
        })
        .catch(() => {});
      listPublicAudioRooms().catch(() => {});
      fetchMyDirectThreads()
        .then((threads) => preloadDirectThreadsMessages(threads, 6))
        .catch(() => {});
    }, 1200);
    const t2 = setTimeout(() => {
      fetchBrandDeals().catch(() => {});
      fetchFoundersDirectory().catch(() => {});
      fetchCreatorsDirectory().catch(() => {});
    }, 2200);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [flowStep, showSplash, profileId]);

  const showCallToast = useCallback((msg) => {
    setCallNoticeToast(msg);
    setTimeout(() => setCallNoticeToast(''), 2600);
  }, []);

  // Global Unified Handover Voice Call Engine (WebSocket + Native Bridge + State Sync)
  useEffect(() => {
    if (!profileId || flowStep !== 'main') return undefined;

    const engine = startCallEngineLifecycle({
      userId: profileId,
      onStateChange: (nextCall) => {
        if (!nextCall) {
          persistentAudioSessionManager.clearPrivateCallSession();
          if (!callTerminalTimerRef.current) {
            setActiveVoiceCall((prev) => (prev?.id === 'pending-call' ? prev : null));
            setCallMinimized(false);
            setCallTerminalText('');
          }
          return;
        }
        persistentAudioSessionManager
          .attachVoiceCallSession({ call: nextCall, userId: profileId })
          .catch(() => {});
        if (CALL_TERMINAL_STATES.has(nextCall.state)) {
          const peerId =
            nextCall.caller_id === profileId ? nextCall.receiver_id : nextCall.caller_id;
          if (peerId) invalidateCachePrefix(`chat:thread:${peerId}`);
          invalidateCachePrefix('chat:threads');
          const label = formatCallStatusLabel(nextCall.state);
          setCallTerminalText(label);
          setActiveVoiceCall(nextCall);
          setCallMinimized(false);
          if (callTerminalTimerRef.current) clearTimeout(callTerminalTimerRef.current);
          callTerminalTimerRef.current = setTimeout(() => {
            callTerminalTimerRef.current = null;
            setActiveVoiceCall(null);
            setCallMinimized(false);
            setCallTerminalText('');
          }, 1800);
          return;
        }
        if (callTerminalTimerRef.current) {
          clearTimeout(callTerminalTimerRef.current);
          callTerminalTimerRef.current = null;
        }
        setCallTerminalText('');
        setActiveVoiceCall(nextCall);
        if (
          !callNativeBridge.isSupported() &&
          nextCall.caller_id !== profileId &&
          (nextCall.state === 'INITIATED' || nextCall.state === 'RINGING') &&
          typeof document !== 'undefined' &&
          document.visibilityState !== 'visible' &&
          getNotificationPermission() === 'granted' &&
          settingsRef.current?.notificationsEnabled !== false &&
          settingsRef.current?.callNotificationsEnabled !== false
        ) {
          sendOsNotification({
            title: nextCall.caller_name || 'Incoming Voice Call',
            body: 'Incoming Handover Voice Call — tap to answer',
            icon: nextCall.caller_avatar || '/icon-192.png',
            tag: `call-${nextCall.id || nextCall.call_id}`,
            url: '/',
          }).catch(() => {});
        }
      },
      onTerminalNotice: (termCall) => {
        const peerId =
          termCall.caller_id === profileId ? termCall.receiver_id : termCall.caller_id;
        if (peerId) invalidateCachePrefix(`chat:thread:${peerId}`);
        invalidateCachePrefix('chat:threads');
        const label = formatCallStatusLabel(termCall.state);
        showCallToast(label);
      },
      onNativeIncomingAction: async (pending) => {
        if (!pending?.callId) return;
        if (pending.action === 'accept') {
          unlockAudio();
          const res = await engine.answer(pending.callId);
          if (engine !== callEngine.current) return;
          if (res?.ok && res?.call) {
            setCallMinimized(false);
            persistentAudioSessionManager.setMinimized(false);
          } else if (res?.call && CALL_TERMINAL_STATES.has(res.call.state)) {
            showCallToast(formatCallStatusLabel(res.call.state));
          } else if (res?.error === 'HOST_TRANSFER_REQUIRED') {
            showCallToast('Leave or transfer your hosted room before answering.');
          } else if (res?.error) {
            showCallToast(formatCallStatusLabel(res.state || 'ENDED'));
          }
        } else if (pending.action === 'decline') {
          engine.forget(pending.callId);
          await declineVoiceCall(pending.callId, 'declined_native').catch(() => {});
        } else if (pending.action === 'end') {
          engine.forget(pending.callId);
          await transitionVoiceCall(pending.callId, 'end', 'notification_end');
        }
      },
    });

    callEngine.current = engine;
    let deepLinkHandle = null;
    if (callNativeBridge.isSupported()) {
      callNativeBridge.getPendingDeepLink().then((res) => {
        if (res?.url) navigateFromNotification(res.url);
      });
      callNativeBridge.onDeepLink((ev) => {
        if (ev?.url) navigateFromNotification(ev.url);
      }).then((h) => {
        deepLinkHandle = h;
      });
    }

    return () => {
      deepLinkHandle?.remove?.();
      engine.stop();
      callEngine.current = null;
      pendingDial.current = null;
      clearTimeout(callTerminalTimerRef.current);
      callTerminalTimerRef.current = null;
      persistentAudioSessionManager.clearPrivateCallSession();
    };
  }, [profileId, flowStep, showCallToast, navigateFromNotification]);

  // Global Persistent Audio Session Lifecycle (Rooms + Private Calls)
  useEffect(() => {
    if (!profileId || flowStep !== 'main') return undefined;
    persistentAudioSessionManager.setNavigationCallbacks({
      onOpenRoom: () => {
        setTransitionMode('tab');
        setBrandDealsOpen(false);
        setSelectedDealId(null);
        setSelectedDealObj(null);
        setViewedUsername(null);
        setViewedUserObj(null);
        setActiveChatId(null);
        setCallsHistoryOpen(false);
        setNotificationsOpen(false);
        setSettingsOpen(false);
        setDailyDiamondsOpen(false);
        setDiamondShopOpen(false);
        setCreatePage(null);
        setActiveTab('search');
      },
      onOpenCall: (callObj) => {
        if (callObj) {
          setActiveVoiceCall(callObj);
        }
        setCallMinimized(false);
        persistentAudioSessionManager.setMinimized(false);
      },
      onEndCall: (id) => callEngine.current?.forget(id),
      onToast: showCallToast,
    });
    persistentAudioSessionManager.initialize(profileId).catch(() => {});
    if (callNativeBridge.isSupported()) {
      callNativeBridge.getAppVersionInfo().then((info) => {
        if (info?.versionCode) {
          checkNativeApkOtaUpdate(info.versionCode).then((upd) => {
            if (upd?.updateAvailable) setApkOtaUpdate(upd);
          }).catch(() => {});
        }
      }).catch(() => {});
    }
    return undefined;
  }, [profileId, flowStep, showCallToast]);

  const handleStartVoiceCall = useCallback(
    async (peer, opts = {}) => {
      if (!peer?.id || !profileId) return;
      if (activeVoiceCall && !CALL_TERMINAL_STATES.has(activeVoiceCall.state)) {
        setCallMinimized(false);
        showCallToast('You are already in an active call.');
        return;
      }

      // Open calling UI immediately at 0ms while initiate_voice_call runs
      unlockAudio();
      if (pendingDial.current || !callEngine.current) return;
      const engine = callEngine.current;
      const attempt = {};
      pendingDial.current = attempt;
      clearTimeout(callTerminalTimerRef.current);
      callTerminalTimerRef.current = null;
      setCallTerminalText('');
      setCallMinimized(false);
      setActiveVoiceCall({
        id: 'pending-call',
        call_id: 'pending-call',
        caller_id: profileId,
        receiver_id: peer.id,
        state: 'INITIATED',
        origin_type: opts.originType || 'CHAT',
        origin_room_id: opts.originRoomId || null,
        receiver_name: peer.name || peer.fullName || 'Handover Member',
        receiver_username: peer.username || '',
        receiver_avatar: peer.avatar || '',
        expires_at: new Date(Date.now() + 30000).toISOString(),
      });

      const res = await initiateVoiceCall({
        isCancelled: () => pendingDial.current !== attempt,
        receiverId: peer.id,
        originType: opts.originType || 'CHAT',
        originRoomId: opts.originRoomId || null,
      }).catch(() => ({ ok: false }));
      const id = res?.call?.id || res?.call?.call_id;
      if (pendingDial.current !== attempt) {
        if (res?.ok && id && !CALL_TERMINAL_STATES.has(res.call.state)) {
          engine.forget(id);
          cancelVoiceCall(id).catch(() => {});
        }
        return;
      }
      pendingDial.current = null;

      if (!res?.ok) {
        setActiveVoiceCall((prev) =>
          prev?.id === 'pending-call' ? null : prev
        );
        if (res?.error === 'USER_BUSY') {
          if (res.call) {
            setActiveVoiceCall(res.call);
            setCallTerminalText('User busy');
            if (callTerminalTimerRef.current) clearTimeout(callTerminalTimerRef.current);
            callTerminalTimerRef.current = setTimeout(() => {
              callTerminalTimerRef.current = null;
              setActiveVoiceCall(null);
              setCallTerminalText('');
            }, 1800);
          } else {
            showCallToast('User busy');
          }
          return;
        }
        const errMap = {
          USER_BLOCKED: 'Unable to place call to this user.',
          CALLS_DISABLED_BY_USER: `${peer.name || 'User'} has voice calls disabled.`,
          CALL_RESTRICTED_TO_FOLLOWING: `${peer.name || 'User'} only accepts calls from people they follow.`,
          RATE_LIMITED: 'Too many call attempts. Please wait a moment.',
          HOST_TRANSFER_REQUIRED: 'Transfer room host role before starting a private call.',
          CALL_CAPACITY_REACHED: 'Calling servers are busy. Please try again shortly.',
        };
        showCallToast(errMap[res?.error] || 'Could not start voice call.');
        return;
      }

      if (!engine.applyCallState(res.call, 'dial')) {
        if (id && !CALL_TERMINAL_STATES.has(res.call.state)) cancelVoiceCall(id).catch(() => {});
        setActiveVoiceCall((prev) => prev?.id === 'pending-call' ? null : prev);
      } else {
        engine.syncFromServer({ force: true });
      }
    },
    [profileId, activeVoiceCall, showCallToast]
  );

  // Ask user at the start for all app permissions needed (Notifications, Mic, Camera, Location, etc.)
  useEffect(() => {
    if (showSplash || appLocked) return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      if (!active) return;
      if (getNotificationPermission() === 'granted' && settingsRef.current?.notificationsEnabled !== false) {
        syncDevicePushSubscription();
      }
      const shouldAsk = await shouldShowStartupPermissionsModal(settingsRef.current).catch(() => false);
      if (!active) return;
      if (shouldAsk) {
        const snap = await fetchLivePermissionsSnapshot(settingsRef.current).catch(() => null);
        if (!active) return;
        setPermSnapshot(snap);
        setNotifPromptMode('permissions');
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [showSplash, appLocked]);

  // Keep startup permissions modal snapshot live when returning from Android System Settings
  useEffect(() => {
    if (!notifPromptMode) return undefined;
    let handle = null;
    const refreshSnap = () => {
      fetchLivePermissionsSnapshot(settingsRef.current)
        .then((snap) => setPermSnapshot(snap))
        .catch(() => {});
    };
    if (callNativeBridge.isSupported()) {
      callNativeBridge.onPermissionsChanged(refreshSnap).then((h) => {
        handle = h;
      });
    }
    const onFocusOrVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshSnap();
      }
    };
    window.addEventListener('focus', onFocusOrVis);
    document.addEventListener('visibilitychange', onFocusOrVis);
    return () => {
      handle?.remove?.();
      window.removeEventListener('focus', onFocusOrVis);
      document.removeEventListener('visibilitychange', onFocusOrVis);
    };
  }, [notifPromptMode]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onSwMessage = (event) => {
      if (event.data?.type === 'NAVIGATE_TO' && event.data?.url) {
        navigateFromNotification(event.data.url);
      }
      if (event.data?.type === 'PLAY_SOUND') {
        playNotificationSound({ type: event.data.sound || 'notification' });
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [navigateFromNotification]);

  const navSnapshot = useMemo(
    () => ({
      flowStep,
      roleSubStep,
      activeTab,
      brandDealsOpen,
      selectedDealId,
      viewedUsername,
      hasPostModal: Boolean(selectedPost),
      activeChatId,
      callsHistoryOpen,
      activeCommentsPostId,
      notificationsOpen,
      foundersOpen,
      creatorsOpen,
      createPage,
      settingsOpen,
      dailyDiamondsOpen,
      diamondShopOpen,
      inviteUsersOpen,
    }),
    [
      flowStep,
      roleSubStep,
      activeTab,
      brandDealsOpen,
      selectedDealId,
      viewedUsername,
      selectedPost,
      activeChatId,
      callsHistoryOpen,
      activeCommentsPostId,
      notificationsOpen,
      foundersOpen,
      creatorsOpen,
      createPage,
      settingsOpen,
      dailyDiamondsOpen,
      diamondShopOpen,
      inviteUsersOpen,
    ]
  );

  const navKey = JSON.stringify(navSnapshot);
  const prevNavKeyRef = useRef(navKey);

  // Initialize browser history sentinel + root entry and sync profile with Supabase
  useEffect(() => {
    const initialPath = routeForSnapshot(initialRouteSnap);
    if (initialRouteSnap.activeCommentsPostId) {
      const homeRoot = {
        ...initialRouteSnap,
        activeCommentsPostId: null,
      };
      window.history.replaceState({ handoverSentinel: true }, '', '/home');
      window.history.pushState({ handoverNav: homeRoot }, '', '/home');
      window.history.pushState({ handoverNav: initialRouteSnap }, '', initialPath);
    } else {
      window.history.replaceState({ handoverSentinel: true }, '', initialPath);
      window.history.pushState({ handoverNav: initialRouteSnap }, '', initialPath);
    }
    historyReadyRef.current = true;

    if (initialStored) {
      syncProfileFromSupabase(initialStored).then((result) => {
        if (!result?.valid) {
          handleLogout();
          return;
        }
        const synced = result.profile;
        if (!synced) return;
        if (synced.id) {
          setProfileId(synced.id);
          if (Number.isFinite(Number(synced.diamonds))) {
            setMyDiamonds(Number(synced.diamonds));
            updateCachedDiamondBalance(Number(synced.diamonds));
          } else {
            fetchMyDiamondBalance().then((bal) => setMyDiamonds(bal));
          }
          fetchUserSettings(synced.id).then((remoteSettings) => {
            setSettings(remoteSettings);
            if (
              remoteSettings.biometricLockEnabled &&
              remoteSettings.hasPasscode
            ) {
              setAppLocked(true);
            }
          });
        }
        setSetupData((prev) => ({
          ...prev,
          ...synced.setupData,
          avatar: synced.setupData.avatar || prev.avatar,
        }));
        if (synced.roleDetails) {
          setRoleDetails(synced.roleDetails);
        }
        if (synced.setupData?.name) {
          setSelectedUser((prev) => ({ ...prev, name: synced.setupData.name }));
        }
      });
    }

    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, [initialRouteSnap, initialStored]);

  useEffect(() => {
    const onDiaUpdated = (e) => {
      const next = Number(e?.detail?.diamonds);
      if (Number.isFinite(next)) {
        setMyDiamonds(Math.max(0, Math.floor(next)));
      }
    };
    window.addEventListener('handover-diamonds-updated', onDiaUpdated);
    return () => window.removeEventListener('handover-diamonds-updated', onDiaUpdated);
  }, []);

  // Push history entry whenever user navigates forward in-app
  useEffect(() => {
    if (!historyReadyRef.current) return;
    if (isPoppingRef.current) {
      isPoppingRef.current = false;
      prevNavKeyRef.current = navKey;
      return;
    }
    if (prevNavKeyRef.current !== navKey) {
      prevNavKeyRef.current = navKey;
      window.history.pushState(
        { handoverNav: navSnapshot },
        '',
        routeForSnapshot(navSnapshot)
      );
    }
  }, [navKey, navSnapshot]);

  // Handle OS back gesture / browser back button
  useEffect(() => {
    const onPopState = (event) => {
      const state = event.state;

      if (state?.handoverNav) {
        isPoppingRef.current = true;
        setTransitionMode('pop');
        const target = state.handoverNav;
        setFlowStep(target.flowStep);
        setRoleSubStep(target.roleSubStep || 'role');
        setActiveTab(target.activeTab || 'home');
        setBrandDealsOpen(Boolean(target.brandDealsOpen));
        setSelectedDealId(target.selectedDealId || null);
        setViewedUsername(target.viewedUsername || null);
        if (!target.hasPostModal) {
          setSelectedPost(null);
        }
        setActiveChatId(target.activeChatId || null);
        setCallsHistoryOpen(Boolean(target.callsHistoryOpen));
        setActiveCommentsPostId(target.activeCommentsPostId || null);
        setNotificationsOpen(Boolean(target.notificationsOpen));
        setFoundersOpen(Boolean(target.foundersOpen));
        setCreatorsOpen(Boolean(target.creatorsOpen));
        setCreatePage(target.createPage || null);
        setSettingsOpen(Boolean(target.settingsOpen));
        setDailyDiamondsOpen(Boolean(target.dailyDiamondsOpen));
        setDiamondShopOpen(Boolean(target.diamondShopOpen));
        setInviteUsersOpen(Boolean(target.inviteUsersOpen));
        return;
      }

      // If user is on any subpage/overlay/tab (e.g. after deep link or reload), unwind one level instead of exit prompt
      const hasOpenLayer = Boolean(
        brandDealsOpen ||
          selectedDealId ||
          viewedUsername ||
          selectedPost ||
          activeChatId ||
          callsHistoryOpen ||
          activeCommentsPostId ||
          notificationsOpen ||
          foundersOpen ||
          creatorsOpen ||
          createPage ||
          settingsOpen ||
          dailyDiamondsOpen ||
          diamondShopOpen ||
          inviteUsersOpen
      );
      if (flowStep === 'signin' || flowStep === 'setup') {
        setTransitionMode('pop');
        setFlowStep('onboarding');
        return;
      }
      if (flowStep === 'role') {
        setTransitionMode('pop');
        setFlowStep('setup');
        return;
      }
      if (flowStep === 'main' && (hasOpenLayer || activeTab !== 'home')) {
        triggerLightHaptic();
        setTransitionMode('pop');
        if (activeCommentsPostId) setActiveCommentsPostId(null);
        else if (selectedPost) setSelectedPost(null);
        else if (activeChatId) setActiveChatId(null);
        else if (callsHistoryOpen) setCallsHistoryOpen(false);
        else if (selectedDealId) setSelectedDealId(null);
        else if (brandDealsOpen) setBrandDealsOpen(false);
        else if (viewedUsername) setViewedUsername(null);
        else if (notificationsOpen) setNotificationsOpen(false);
        else if (foundersOpen) setFoundersOpen(false);
        else if (creatorsOpen) setCreatorsOpen(false);
        else if (createPage) setCreatePage(null);
        else if (inviteUsersOpen) setInviteUsersOpen(false);
        else if (diamondShopOpen) setDiamondShopOpen(false);
        else if (dailyDiamondsOpen) setDailyDiamondsOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (activeTab !== 'home') setActiveTab('home');
        return;
      }

      // Hit root sentinel: keep user inside app unless they intentionally swipe twice within 1.8s
      const now = Date.now();
      if (now - lastRootBackRef.current < 1800) {
        return;
      }
      lastRootBackRef.current = now;
      setExitHint(true);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      exitTimerRef.current = setTimeout(() => setExitHint(false), 1800);

      const fallbackSnap = {
        flowStep,
        roleSubStep,
        activeTab,
        brandDealsOpen,
        selectedDealId,
        viewedUsername,
        hasPostModal: Boolean(selectedPost),
        activeChatId,
        callsHistoryOpen,
        activeCommentsPostId,
        notificationsOpen,
        foundersOpen,
        creatorsOpen,
        createPage,
        settingsOpen,
        dailyDiamondsOpen,
        diamondShopOpen,
        inviteUsersOpen,
      };
      window.history.pushState(
        { handoverNav: fallbackSnap },
        '',
        routeForSnapshot(fallbackSnap)
      );
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [
    flowStep,
    roleSubStep,
    activeTab,
    brandDealsOpen,
    selectedDealId,
    viewedUsername,
    selectedPost,
    activeChatId,
    callsHistoryOpen,
    activeCommentsPostId,
    notificationsOpen,
    foundersOpen,
    creatorsOpen,
    createPage,
    settingsOpen,
    dailyDiamondsOpen,
    diamondShopOpen,
    inviteUsersOpen,
  ]);

  const activePromo = PROMO_BY_CATEGORY.All;

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchedUsers([]);
      setSearchingUsers(false);
      return;
    }

    let cancelled = false;
    setSearchingUsers(true);
    const timer = setTimeout(() => {
      searchProfilesByName({
        query: trimmed,
        excludeProfileId: profileId,
        excludeUsername: setupData.username,
      }).then((rows) => {
        if (cancelled) return;
        setSearchedUsers(rows);
        setSearchingUsers(false);
      });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, profileId, setupData.username]);

  const popOneNavigationLayer = useCallback(() => {
    triggerLightHaptic();
    setTransitionMode('pop');
    if (flowStep === 'signin' || flowStep === 'setup') {
      setFlowStep('onboarding');
      return true;
    }
    if (flowStep === 'role') {
      setFlowStep('setup');
      return true;
    }
    if (activeCommentsPostId) setActiveCommentsPostId(null);
    else if (selectedPost) setSelectedPost(null);
    else if (activeChatId) setActiveChatId(null);
    else if (callsHistoryOpen) setCallsHistoryOpen(false);
    else if (selectedDealId) setSelectedDealId(null);
    else if (brandDealsOpen) setBrandDealsOpen(false);
    else if (viewedUsername) setViewedUsername(null);
    else if (notificationsOpen) setNotificationsOpen(false);
    else if (foundersOpen) setFoundersOpen(false);
    else if (creatorsOpen) setCreatorsOpen(false);
    else if (createPage) setCreatePage(null);
    else if (inviteUsersOpen) setInviteUsersOpen(false);
    else if (diamondShopOpen) setDiamondShopOpen(false);
    else if (dailyDiamondsOpen) setDailyDiamondsOpen(false);
    else if (settingsOpen) setSettingsOpen(false);
    else if (activeTab !== 'home') setActiveTab('home');
    else return false;
    return true;
  }, [
    flowStep,
    activeTab,
    brandDealsOpen,
    selectedDealId,
    viewedUsername,
    selectedPost,
    activeChatId,
    callsHistoryOpen,
    activeCommentsPostId,
    notificationsOpen,
    foundersOpen,
    creatorsOpen,
    createPage,
    settingsOpen,
    dailyDiamondsOpen,
    diamondShopOpen,
    inviteUsersOpen,
  ]);

  const goBackInHistory = useCallback(() => {
    if (!popOneNavigationLayer()) {
      window.history.back();
    }
  }, [popOneNavigationLayer]);

  useEffect(() => {
    window.__handoverHandleNativeBack = () => {
      const hasOpenOverlayOrSubpage = Boolean(
        brandDealsOpen ||
          selectedDealId ||
          viewedUsername ||
          selectedPost ||
          activeChatId ||
          callsHistoryOpen ||
          activeCommentsPostId ||
          notificationsOpen ||
          foundersOpen ||
          creatorsOpen ||
          createPage ||
          settingsOpen ||
          dailyDiamondsOpen ||
          diamondShopOpen ||
          inviteUsersOpen
      );
      const isAtRoot =
        (flowStep === 'main' && activeTab === 'home' && !hasOpenOverlayOrSubpage) ||
        flowStep === 'onboarding';

      if (isAtRoot) {
        const now = Date.now();
        if (now - lastRootBackRef.current < 1800) {
          return 'exit';
        }
        lastRootBackRef.current = now;
        setExitHint(true);
        if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
        exitTimerRef.current = setTimeout(() => setExitHint(false), 1800);
        return 'handled';
      }

      popOneNavigationLayer();
      return 'handled';
    };

    return () => {
      if (window.__handoverHandleNativeBack) {
        delete window.__handoverHandleNativeBack;
      }
    };
  }, [
    flowStep,
    activeTab,
    brandDealsOpen,
    selectedDealId,
    viewedUsername,
    selectedPost,
    activeChatId,
    callsHistoryOpen,
    activeCommentsPostId,
    notificationsOpen,
    foundersOpen,
    creatorsOpen,
    createPage,
    settingsOpen,
    dailyDiamondsOpen,
    diamondShopOpen,
    inviteUsersOpen,
    popOneNavigationLayer,
  ]);

  const handleTabSelect = (tabId) => {
    triggerLightHaptic();
    if (tabId === activeTab) {
      if (activeTab === 'home' && foundersOpen) {
        setTransitionMode('pop');
        setFoundersOpen(false);
      } else if (activeTab === 'home' && creatorsOpen) {
        setTransitionMode('pop');
        setCreatorsOpen(false);
      } else if (activeTab === 'home' && notificationsOpen) {
        setTransitionMode('pop');
        setNotificationsOpen(false);
      } else if (activeTab === 'search' && viewedUsername) {
        setTransitionMode('pop');
        setViewedUsername(null);
        setViewedUserObj(null);
      } else if (activeTab === 'search' && brandDealsOpen) {
        setTransitionMode('pop');
        if (selectedDealId) {
          setSelectedDealId(null);
        } else {
          setBrandDealsOpen(false);
        }
      } else if (activeTab === 'profile' && diamondShopOpen) {
        setTransitionMode('pop');
        setDiamondShopOpen(false);
      } else if (activeTab === 'profile' && dailyDiamondsOpen) {
        setTransitionMode('pop');
        setDailyDiamondsOpen(false);
      } else if (activeTab === 'profile' && settingsOpen) {
        setTransitionMode('pop');
        setSettingsOpen(false);
      }
      return;
    }
    const nextIdx = TAB_ORDER[tabId] ?? 0;
    const prevIdx = TAB_ORDER[activeTab] ?? 0;
    setTransitionMode(nextIdx > prevIdx ? 'tab-right' : 'tab-left');
    if (tabId !== 'search') {
      setBrandDealsOpen(false);
      setSelectedDealId(null);
      setViewedUsername(null);
      setViewedUserObj(null);
    }
    setActiveTab(tabId);
  };

  const openTargetProfile = (target, { closeChat = false, closeNotifications = false } = {}) => {
    const rawHandle =
      typeof target === 'string'
        ? target
        : target?.username || target?.actorUsername || '';
    const cleanUsername = String(rawHandle).replace(/^@/, '').trim();
    const targetId =
      typeof target === 'object'
        ? target?.id || target?.authorId || target?.actorId || ''
        : '';
    const isSelf =
      Boolean(targetId && profileId && targetId === profileId) ||
      Boolean(
        cleanUsername &&
          setupData.username &&
          cleanUsername.toLowerCase() === setupData.username.trim().toLowerCase()
      );
    if (closeNotifications) setNotificationsOpen(false);
    if (closeChat) setActiveChatId(null);
    if (isSelf || !cleanUsername) {
      handleTabSelect('profile');
      return;
    }
    setTransitionMode('push');
    setViewedUserObj(
      typeof target === 'object' && target?.username ? target : null
    );
    setViewedUsername(cleanUsername);
    setActiveTab('search');
  };

  const handleCloseProfile = () => {
    goBackInHistory();
  };

  const handleBack = () => {
    triggerLightHaptic();
    if (brandDealsOpen || viewedUsername) {
      goBackInHistory();
      return;
    }
    if (searchQuery) {
      setSearchQuery('');
      return;
    }
    goBackInHistory();
  };

  const enterSupportRoomRoot = () => {
    const homeRoot = {
      flowStep: 'main',
      roleSubStep: 'role',
      activeTab: 'home',
      brandDealsOpen: false,
      selectedDealId: null,
      hasPostModal: false,
      activeChatId: null,
      activeCommentsPostId: null,
      notificationsOpen: false,
      settingsOpen: false,
      dailyDiamondsOpen: false,
      diamondShopOpen: false,
    };
    const roomsRoot = {
      ...homeRoot,
      activeTab: 'search',
    };
    isPoppingRef.current = true;
    prevNavKeyRef.current = JSON.stringify(roomsRoot);
    window.history.replaceState({ handoverSentinel: true }, '', '/home');
    window.history.pushState({ handoverNav: homeRoot }, '', '/home');
    window.history.pushState({ handoverNav: roomsRoot }, '', '/rooms');

    setActiveTab('search');
    setBrandDealsOpen(false);
    setSelectedDealId(null);
    setViewedUsername(null);
    setViewedUserObj(null);
    setActiveChatPeer(null);
    setFoundersOpen(false);
    setCreatorsOpen(false);
    setCreatePage(null);
    setNotificationsOpen(false);
    setActiveChatId(null);
    setCallsHistoryOpen(false);
    setActiveVoiceCall(null);
    setCallMinimized(false);
    setActiveCommentsPostId(null);
    setSettingsOpen(false);
    setDailyDiamondsOpen(false);
    setDiamondShopOpen(false);
    setInviteUsersOpen(false);
    setTransitionMode('push');
    setFlowStep('main');
  };

  const completeNewUserSignup = async ({
    profile,
    setupSnapshot,
    roleDetailsSnapshot,
  }) => {
    const nextDia = Number.isFinite(Number(profile?.diamonds))
      ? Number(profile.diamonds)
      : 5000;

    if (profile?.id) {
      setProfileId(profile.id);
      setMyDiamonds(nextDia);
      updateCachedDiamondBalance(nextDia);
      saveUserSettings(profile.id, settings);

      const userForRoom = {
        id: profile.id,
        fullName: profile.setupData?.name || setupSnapshot?.name || 'Member',
        username: profile.setupData?.username || setupSnapshot?.username || 'member',
        avatar: profile.setupData?.avatar || setupSnapshot?.avatar || '',
        diamonds: nextDia,
      };

      try {
        const joinRes = await joinOfficialSupportRoom();
        const supportRoomId =
          joinRes?.room_id || joinRes?.room_state?.room?.id;
        if (supportRoomId) {
          await persistentAudioSessionManager.joinRoomSession({
            roomId: supportRoomId,
            userId: profile.id,
            forceEndCall: true,
            roomPreview: joinRes?.room_state?.room || null,
            preloadedRoomState: joinRes?.room_state || null,
            currentUser: userForRoom,
          });
        }
      } catch (err) {
        console.warn('[Signup] Official Support Room auto-join fallback:', err?.message);
        try {
          const rooms = await listPublicAudioRooms({ force: true });
          const permRoom = (rooms || []).find((r) => r.is_permanent) || null;
          if (permRoom?.id) {
            await persistentAudioSessionManager.joinRoomSession({
              roomId: permRoom.id,
              userId: profile.id,
              forceEndCall: true,
              roomPreview: permRoom,
              currentUser: userForRoom,
            });
          }
        } catch {
          // Safe fallback: user still opens /rooms cleanly
        }
      }
    } else {
      setMyDiamonds(nextDia);
      updateCachedDiamondBalance(nextDia);
    }

    if (roleDetailsSnapshot) {
      setRoleDetails(roleDetailsSnapshot);
    }
    try {
      const refToken = getStoredSessionToken();
      const storedRef =
        String(setupSnapshot?.inviteCode || '').trim() ||
        window.localStorage.getItem('handover_invite_ref') ||
        null;
      if (refToken) {
        fetch(`${getAwsApiOrigin()}/api/referrals/claim`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-session-token': refToken,
          },
          body: JSON.stringify({ inviteCode: storedRef }),
        })
          .then((r) => r.json().catch(() => null))
          .then((res) => {
            if (res?.ok && !res.already_claimed) {
              window.localStorage.removeItem('handover_invite_ref');
            }
          })
          .catch(() => {});
      }
    } catch {
      // Non-fatal referral claim
    }
    setSetupData((prev) => ({ ...prev, password: '' }));
    enterSupportRoomRoot();
    setWelcomeDiamondsModal({ open: true, diamonds: nextDia });
  };

  const handleSetupComplete = async (data) => {
    setSetupError('');
    setSetupData(data);
    if (data.name) {
      setSelectedUser((prev) => ({ ...prev, name: data.name }));
    }
    const defaultRole = { role: 'creator', contentTypes: [] };
    setRoleDetails(defaultRole);

    const result = await saveOnboardedProfile({
      setupData: data,
      roleDetails: defaultRole,
    });

    if (result?.error === 'USERNAME_TAKEN') {
      setSetupError(
        `@${data.username} was already claimed — please choose a different username.`
      );
      return;
    }
    if (result?.error && !result?.profile) {
      setSetupError(result.error);
      return;
    }

    await completeNewUserSignup({
      profile: result?.profile || null,
      setupSnapshot: data,
      roleDetailsSnapshot: defaultRole,
    });
  };

  const enterHomeFeedRoot = () => {
    const mainRoot = {
      flowStep: 'main',
      roleSubStep: 'role',
      activeTab: 'home',
      brandDealsOpen: false,
      selectedDealId: null,
      hasPostModal: false,
      activeChatId: null,
      activeCommentsPostId: null,
      notificationsOpen: false,
      settingsOpen: false,
      dailyDiamondsOpen: false,
      diamondShopOpen: false,
    };
    isPoppingRef.current = true;
    prevNavKeyRef.current = JSON.stringify(mainRoot);
    window.history.replaceState({ handoverSentinel: true }, '', '/home');
    window.history.pushState({ handoverNav: mainRoot }, '', '/home');

    setActiveTab('home');
    setBrandDealsOpen(false);
    setSelectedDealId(null);
    setViewedUsername(null);
    setViewedUserObj(null);
    setActiveChatPeer(null);
    setFoundersOpen(false);
    setCreatorsOpen(false);
    setCreatePage(null);
    setNotificationsOpen(false);
    setActiveChatId(null);
    setCallsHistoryOpen(false);
    setActiveVoiceCall(null);
    setCallMinimized(false);
    setActiveCommentsPostId(null);
    setSettingsOpen(false);
    setDailyDiamondsOpen(false);
    setDiamondShopOpen(false);
    setInviteUsersOpen(false);
    setTransitionMode('push');
    setFlowStep('main');
  };

  const handleUpdateSettings = async (patch) => {
    const next = await saveUserSettings(profileId, patch);
    setSettings(next);
    if (
      patch.notificationsEnabled !== undefined ||
      patch.callNotificationsEnabled !== undefined
    ) {
      syncPushNotificationsWithServer(
        next.notificationsEnabled !== false && next.callNotificationsEnabled !== false
      ).catch(() => {});
    }
    return next;
  };

  const handleProfileUpdated = ({ name, bio, avatar, companyName }) => {
    const updatedSetup = {
      ...setupData,
      name: name ?? setupData.name,
      bio: bio ?? setupData.bio ?? '',
      avatar: avatar ?? setupData.avatar,
    };
    const updatedRole =
      roleDetails?.role === 'founder' && companyName !== undefined
        ? { ...roleDetails, companyName }
        : roleDetails;

    setSetupData(updatedSetup);
    if (updatedRole !== roleDetails) {
      setRoleDetails(updatedRole);
    }
    if (name) {
      setSelectedUser((prev) => ({ ...prev, name }));
    }

    persistLocalProfile({
      id: profileId,
      onboardingCompleted: true,
      setupData: updatedSetup,
      roleDetails: updatedRole,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleLogout = () => {
    unregisterDeviceOnLogout().catch(() => {});
    persistentAudioSessionManager.destroyAll();
    clearStoredOnboardingState();
    clearStoredSettings();
    setSettings({ ...DEFAULT_SETTINGS });
    setAppLocked(false);
    setSetupError('');
    setSetupData({
      name: '',
      username: '',
      avatar: avatarDefault,
      password: '',
    });
    setRoleDetails(null);
    setRoleSubStep('role');
    setActiveTab('home');
    setBrandDealsOpen(false);
    setSelectedDealId(null);
    setSelectedDealObj(null);
    setViewedUsername(null);
    setViewedUserObj(null);
    setActiveChatPeer(null);
    setFoundersOpen(false);
    setCreatorsOpen(false);
    setCreatePage(null);
    setNotificationsOpen(false);
    setActiveChatId(null);
    setCallsHistoryOpen(false);
    setActiveVoiceCall(null);
    setCallMinimized(false);
    setActiveCommentsPostId(null);
    setSettingsOpen(false);
    setDailyDiamondsOpen(false);
    setDiamondShopOpen(false);
    setInviteUsersOpen(false);
    const resetRoot = {
      flowStep: 'onboarding',
      roleSubStep: 'role',
      activeTab: 'home',
      brandDealsOpen: false,
      selectedDealId: null,
      viewedUsername: null,
      hasPostModal: false,
      activeChatId: null,
      activeCommentsPostId: null,
      notificationsOpen: false,
      settingsOpen: false,
      dailyDiamondsOpen: false,
      diamondShopOpen: false,
    };
    isPoppingRef.current = true;
    prevNavKeyRef.current = JSON.stringify(resetRoot);
    window.history.replaceState({ handoverSentinel: true }, '', '/auth');
    window.history.pushState({ handoverNav: resetRoot }, '', '/auth');
    setProfileId(null);
    setMyDiamonds(5000);
    setWelcomeDiamondsModal({ open: false, diamonds: 5000 });
    setTransitionMode('pop');
    setFlowStep('onboarding');
  };

  const handleSignInSuccess = async (profile) => {
    setProfileId(profile.id || null);
    if (Number.isFinite(Number(profile.diamonds))) {
      setMyDiamonds(Number(profile.diamonds));
      updateCachedDiamondBalance(Number(profile.diamonds));
    }
    setSetupData(profile.setupData);
    setRoleDetails(profile.roleDetails);
    if (profile.setupData?.name) {
      setSelectedUser((prev) => ({ ...prev, name: profile.setupData.name }));
    }
    if (profile.id) {
      const remoteSettings = await fetchUserSettings(profile.id);
      setSettings(remoteSettings);
    }
    setAppLocked(false);
    enterHomeFeedRoot();
  };

  const handleRoleComplete = async (details) => {
    setRoleDetails(details);

    const result = await saveOnboardedProfile({
      setupData,
      roleDetails: details,
    });

    if (result?.error === 'USERNAME_TAKEN') {
      setSetupError(
        `@${setupData.username} was already claimed — please choose a different username.`
      );
      setTransitionMode('pop');
      setFlowStep('setup');
      return;
    }

    await completeNewUserSignup({
      profile: result?.profile || null,
      setupSnapshot: setupData,
      roleDetailsSnapshot: details,
    });
  };

  const screenViewKey =
    flowStep !== 'main'
      ? flowStep === 'role'
        ? `role-${roleSubStep}`
        : flowStep
      : activeTab === 'profile' && diamondShopOpen
        ? 'diamond-shop'
        : activeTab === 'profile' && dailyDiamondsOpen
          ? 'daily-diamonds'
          : activeTab === 'profile' && settingsOpen
            ? 'settings'
        : activeTab === 'home' && createPage === 'post'
          ? 'create-post'
          : activeTab === 'home' && createPage === 'deal'
            ? 'create-deal'
            : activeTab === 'home' && foundersOpen
              ? 'founders'
          : activeTab === 'home' && creatorsOpen
            ? 'creators'
            : activeTab === 'home' && notificationsOpen
              ? 'notifications'
              : activeTab === 'search' && viewedUsername
                ? `public-profile-${viewedUsername}`
                : activeTab === 'search' && brandDealsOpen && selectedDealId
                  ? `brand-deal-${selectedDealId}`
                  : activeTab === 'search' && brandDealsOpen
                    ? 'brand-deals'
                    : `tab-${activeTab}`;

  return (
    <div className="viewport-stage">
      <main
        className="mobile-screen"
        aria-label={
          flowStep === 'onboarding'
            ? 'Welcome and sign in'
            : flowStep === 'signin'
              ? 'Sign in screen'
              : flowStep === 'setup'
                ? 'Profile setup screen'
                : flowStep === 'role'
                  ? 'Founder or Creator selection'
                  : activeTab === 'profile'
                    ? `${selectedUser.name} profile screen`
                    : 'Brands discovery screen'
        }
      >
        <div
          key={screenViewKey}
          className={`screen-stage-view ${
            transitionMode !== 'none' ? `is-${transitionMode}` : ''
          }`}
        >
        {flowStep === 'onboarding' ? (
          <OnboardingScreen
            onSignUp={() => {
              setTransitionMode('push');
              setFlowStep('setup');
            }}
            onSignIn={() => {
              setTransitionMode('push');
              setFlowStep('signin');
            }}
          />
        ) : flowStep === 'signin' ? (
          <SignInScreen
            onBack={goBackInHistory}
            onSuccess={handleSignInSuccess}
            onSwitchToSignUp={() => {
              setTransitionMode('push');
              setSetupError('');
              setFlowStep('setup');
            }}
          />
        ) : flowStep === 'setup' ? (
          <ProfileSetupScreen
            initialData={setupData}
            initialError={setupError}
            onBack={goBackInHistory}
            onComplete={(data) => {
              setTransitionMode('push');
              handleSetupComplete(data);
            }}
            onSwitchToSignIn={() => {
              setTransitionMode('push');
              setFlowStep('signin');
            }}
          />
        ) : flowStep === 'role' ? (
          <RoleOnboardingFlow
            userName={selectedUser.name}
            subStep={roleSubStep}
            onSubStepChange={(nextSub) => {
              setTransitionMode('push');
              setRoleSubStep(nextSub);
            }}
            initialData={roleDetails}
            onSaveDraft={setRoleDetails}
            onBackToSetup={goBackInHistory}
            onComplete={handleRoleComplete}
          />
        ) : activeTab === 'profile' && inviteUsersOpen ? (
          <InviteUsersScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              diamonds: myDiamonds,
            }}
            onBack={goBackInHistory}
          />
        ) : activeTab === 'profile' && diamondShopOpen ? (
          <DiamondShopScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              diamonds: myDiamonds,
            }}
            onBack={goBackInHistory}
            onOpenDailyRewards={() => {
              setTransitionMode('push');
              setDiamondShopOpen(false);
              setDailyDiamondsOpen(true);
            }}
            stripeReturn={stripeReturn}
            onClearStripeReturn={() => setStripeReturn(null)}
          />
        ) : activeTab === 'profile' && dailyDiamondsOpen ? (
          <DailyDiamondsScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              diamonds: myDiamonds,
            }}
            onBack={goBackInHistory}
          />
        ) : activeTab === 'profile' && settingsOpen ? (
          <SettingsScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              bio: setupData.bio || '',
              avatar: setupData.avatar,
            }}
            roleDetails={roleDetails}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onProfileUpdated={handleProfileUpdated}
            onTriggerLockTest={() => setAppLocked(true)}
            onBack={goBackInHistory}
            onLogout={handleLogout}
          />
        ) : activeTab === 'profile' && editingDealObj && roleDetails?.role === 'founder' ? (
          <CreateBrandDealScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              role: roleDetails?.role || '',
              companyName: roleDetails?.companyName || '',
              companyLogoUrl: roleDetails?.companyLogoUrl || '',
            }}
            editingDeal={editingDealObj}
            onBack={() => {
              setTransitionMode('pop');
              setEditingDealObj(null);
            }}
            onPublished={() => {
              setTransitionMode('pop');
              setEditingDealObj(null);
            }}
          />
        ) : activeTab === 'profile' ? (
          <ProfileScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              bio: setupData.bio || '',
              avatar: setupData.avatar,
              diamonds: myDiamonds,
            }}
            roleDetails={roleDetails}
            showBadges={settings.showBadges}
            onClose={handleCloseProfile}
            selectedPost={selectedPost}
            onSelectPost={setSelectedPost}
            onClosePost={goBackInHistory}
            onOpenSettings={() => {
              setTransitionMode('push');
              setSettingsOpen(true);
            }}
            onOpenDailyDiamonds={() => {
              setTransitionMode('push');
              setSettingsOpen(false);
              setDiamondShopOpen(false);
              setDailyDiamondsOpen(true);
            }}
            onOpenDiamondShop={() => {
              setTransitionMode('push');
              setSettingsOpen(false);
              setDailyDiamondsOpen(false);
              setInviteUsersOpen(false);
              setDiamondShopOpen(true);
            }}
            onOpenInviteUsers={() => {
              setTransitionMode('push');
              setSettingsOpen(false);
              setDailyDiamondsOpen(false);
              setDiamondShopOpen(false);
              setInviteUsersOpen(true);
            }}
            onOpenCreateDeal={() => {
              if (roleDetails?.role !== 'founder') return;
              setTransitionMode('push');
              setCreatePage('deal');
              setActiveTab('home');
            }}
            onEditDeal={(deal) => {
              if (roleDetails?.role !== 'founder' || !deal?.id) return;
              setTransitionMode('push');
              setEditingDealObj(deal);
            }}
            onOpenDeal={(deal) => {
              if (!deal?.id) return;
              setTransitionMode('push');
              setSelectedDealObj(deal);
              setSelectedDealId(deal.id);
              setBrandDealsOpen(true);
              setActiveTab('search');
            }}
            onOpenUserProfile={(username) => {
              if (!username) return;
              setTransitionMode('push');
              setViewedUserObj(null);
              setViewedUsername(username);
              setActiveTab('search');
            }}
            onMessageUser={(peer) => {
              if (!peer?.id) return;
              setTransitionMode('push');
              setActiveChatPeer(peer);
              setActiveChatId(peer.id);
              setActiveTab('chat');
            }}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
          />
        ) : activeTab === 'home' && createPage === 'post' ? (
          <CreatePostScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              role: roleDetails?.role || '',
              companyName: roleDetails?.companyName || '',
              companyLogoUrl: roleDetails?.companyLogoUrl || '',
            }}
            onBack={goBackInHistory}
            onPublished={() => {
              goBackInHistory();
            }}
          />
        ) : activeTab === 'home' && createPage === 'over' ? (
          <CreateOverScreen
            currentUser={{
              id: profileId,
              fullName: setupData.name || setupData.fullName,
              username: setupData.username,
              avatar: setupData.avatar,
              role: roleDetails?.role || '',
            }}
            onBack={goBackInHistory}
            onPublished={(newOver) => {
              setCustomOvers((prev) => [newOver, ...prev]);
              setCreatePage(null);
              setTransitionMode('tab-right');
              setActiveTab('overs');
            }}
          />
        ) : activeTab === 'home' && createPage === 'deal' && roleDetails?.role === 'founder' ? (
          <CreateBrandDealScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              role: roleDetails?.role || '',
              companyName: roleDetails?.companyName || '',
              companyLogoUrl: roleDetails?.companyLogoUrl || '',
            }}
            onBack={goBackInHistory}
            onPublished={(createdDeal) => {
              setCreatePage(null);
              setTransitionMode('push');
              setSelectedDealObj(createdDeal || null);
              setSelectedDealId(createdDeal?.id || null);
              setBrandDealsOpen(true);
              setActiveTab('search');
            }}
          />
        ) : activeTab === 'home' && foundersOpen ? (
          <FoundersScreen
            currentUserId={profileId}
            onBack={goBackInHistory}
            onOpenProfile={(username) => {
              setFoundersOpen(false);
              if (!username || username.toLowerCase() === setupData.username?.toLowerCase()) {
                handleTabSelect('profile');
              } else {
                setTransitionMode('push');
                setViewedUserObj(null);
                setViewedUsername(username);
                setActiveTab('search');
              }
            }}
            onOpenChat={(founder) => {
              setFoundersOpen(false);
              setTransitionMode('push');
              if (founder?.id && founder.id !== profileId) {
                setActiveChatPeer({
                  id: founder.id,
                  fullName: founder.fullName,
                  name: founder.fullName,
                  username: founder.username,
                  avatar: founder.userAvatar || founder.avatar,
                });
                setActiveChatId(founder.id);
              }
              setActiveTab('chat');
            }}
          />
        ) : activeTab === 'home' && creatorsOpen ? (
          <CreatorsScreen
            onBack={goBackInHistory}
            onOpenProfile={() => {
              setCreatorsOpen(false);
              handleTabSelect('profile');
            }}
            onOpenChat={() => {
              setCreatorsOpen(false);
              setTransitionMode('tab-right');
              setActiveTab('chat');
            }}
          />
        ) : activeTab === 'home' && searchPageOpen ? (
          <div className="screen-content">
            <header className="top-bar">
              <button
                type="button"
                className="back-btn top-back-btn"
                onClick={() => {
                  triggerLightHaptic();
                  setSearchQuery('');
                  setSearchPageOpen(false);
                }}
                aria-label="Go back"
              >
                <BackTriangleIcon />
              </button>

              <label
                className="search-box top-search-box"
                aria-label="Search people by name or username"
              >
                <SearchIcon />
                <input
                  type="search"
                  className="search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search people by name or @username"
                  autoFocus
                />
              </label>
            </header>

            <section className="hero-header">
              <p className="partner-count">142 partners earning miles</p>
              <h1 className="screen-title">Brands</h1>
            </section>

            <section className="collage-stage" aria-hidden={Boolean(searchQuery.trim())}>
              <img
                src={heroCollage}
                alt="Gaming, live entertainment ticket, and bowling partner rewards"
                className="collage-image"
              />

              {searchQuery.trim() && (
                <div className="search-results-sheet" role="region" aria-label="Search results">
                  <div className="search-results-header">
                    <span>
                      {searchingUsers
                        ? 'Searching...'
                        : `${searchedUsers.length} matching ${
                            searchedUsers.length === 1 ? 'person' : 'people'
                          }`}
                    </span>
                    <button
                      type="button"
                      className="clear-search-btn"
                      onClick={() => setSearchQuery('')}
                    >
                      Clear
                    </button>
                  </div>
                  {searchingUsers && searchedUsers.length === 0 ? (
                    <div className="search-result-cat">Searching users...</div>
                  ) : searchedUsers.length > 0 ? (
                    searchedUsers.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        className="search-result-row search-user-row"
                        onClick={() => {
                          triggerLightHaptic();
                          setSearchPageOpen(false);
                          setTransitionMode('push');
                          setViewedUserObj(person);
                          setViewedUsername(person.username);
                          setActiveTab('search');
                        }}
                      >
                        <div className="search-user-left">
                          <img
                            src={person.avatar || avatarDefault}
                            alt={person.fullName}
                            className="search-user-avatar"
                          />
                          <div className="search-user-meta">
                            <div className="search-result-brand">
                              {person.fullName}
                            </div>
                            <div className="search-result-cat">
                              @{person.username}
                              {person.companyName ? ` · ${person.companyName}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className="search-result-rate">
                          {person.role === 'founder' ? 'Founder' : 'Creator'}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="search-result-cat">
                      No people matched &ldquo;{searchQuery}&rdquo;.
                    </div>
                  )}
                </div>
              )}
            </section>

            <BottomNav
              tabs={TABS}
              activeTab={activeTab}
              onSelectTab={(tabId) => {
                setSearchPageOpen(false);
                handleTabSelect(tabId);
              }}
            />
          </div>
        ) : activeTab === 'home' && notificationsOpen ? (
          <NotificationsScreen
            notifications={notifications}
            onBack={goBackInHistory}
            onFollowBack={async (item) => {
              const targetNotifId = typeof item === 'string' ? item : item?.id;
              const targetActorId = typeof item === 'object' ? item?.actorId : null;

              setNotifications((prev) =>
                prev.map((n) =>
                  n.id === targetNotifId || (targetActorId && n.actorId === targetActorId)
                    ? { ...n, followingBack: true, unread: false }
                    : n
                )
              );

              if (targetNotifId) {
                markNotificationReadInDb(targetNotifId);
              }
              if (targetActorId) {
                const res = await toggleFollowProfile(targetActorId);
                if (!res?.ok) {
                  setNotifications((prev) =>
                    prev.map((n) =>
                      n.id === targetNotifId ? { ...n, followingBack: false } : n
                    )
                  );
                  return false;
                }
                const isNowFollowing = Boolean(res.following);
                setNotifications((prev) =>
                  prev.map((n) =>
                    n.id === targetNotifId || (targetActorId && n.actorId === targetActorId)
                      ? { ...n, followingBack: isNowFollowing }
                      : n
                  )
                );
                return isNowFollowing;
              }
              return true;
            }}
            onMarkAllRead={() => {
              setNotifications((prev) =>
                prev.map((n) => ({ ...n, unread: false }))
              );
              markAllNotificationsReadInDb();
            }}
            onMarkRead={(id) => {
              setNotifications((prev) =>
                prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
              );
              markNotificationReadInDb(id);
            }}
            onOpenProfile={(item) => {
              openTargetProfile(item, { closeNotifications: true });
            }}
          />
        ) : activeTab === 'home' ? (
          <HomeFeedScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              role: roleDetails?.role || '',
              companyName: roleDetails?.companyName || '',
              companyLogoUrl: roleDetails?.companyLogoUrl || '',
            }}
            unreadNotifications={unreadNotifications}
            onOpenNotifications={() => {
              setTransitionMode('push');
              setNotificationsOpen(true);
            }}
            onOpenSearch={() => {
              setTransitionMode('push');
              setSearchPageOpen(true);
            }}
            onOpenFounders={() => {
              setTransitionMode('push');
              setFoundersOpen(true);
            }}
            onOpenCreators={() => {
              setTransitionMode('push');
              setCreatorsOpen(true);
            }}
            onOpenCreatePost={() => {
              setTransitionMode('push');
              setCreatePage('post');
            }}
            onOpenCreateOver={() => {
              setTransitionMode('push');
              setCreatePage('over');
            }}
            onOpenCreateDeal={() => {
              if (roleDetails?.role !== 'founder') return;
              setTransitionMode('push');
              setCreatePage('deal');
            }}
            onOpenProfile={(target) => {
              openTargetProfile(target);
            }}
            activeCommentsPostId={activeCommentsPostId}
            onOpenComments={(postId) => setActiveCommentsPostId(String(postId))}
            onCloseComments={goBackInHistory}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
          />
        ) : activeTab === 'chat' && callsHistoryOpen ? (
          <CallsHistoryScreen
            onBack={goBackInHistory}
            onCallPeer={(peer) => handleStartVoiceCall(peer, { originType: 'CHAT' })}
            onOpenThread={(peerId, peerObj) => {
              setCallsHistoryOpen(false);
              if (peerObj) setActiveChatPeer(peerObj);
              setActiveChatId(peerId);
            }}
          />
        ) : activeTab === 'chat' ? (
          <ChatScreen
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
            currentUserId={profileId}
            activeThreadId={activeChatId}
            activePeer={activeChatPeer}
            onOpenThread={(id) => {
              setCallsHistoryOpen(false);
              setActiveChatId(id);
            }}
            onCloseThread={goBackInHistory}
            onOpenCallsHistory={() => {
              setTransitionMode('push');
              setActiveChatId(null);
              setCallsHistoryOpen(true);
            }}
            onStartVoiceCall={(peer) => handleStartVoiceCall(peer, { originType: 'CHAT' })}
            onOpenProfile={(target) => {
              openTargetProfile(target, { closeChat: true });
            }}
            onOpenSharedOver={(overId) => {
              if (!overId) return;
              setFocusedOverId(String(overId));
              setActiveTab('overs');
            }}
          />
        ) : activeTab === 'overs' ? (
          <OversScreen
            currentUser={{
              id: profileId,
              username: setupData.username,
            }}
            extraOvers={customOvers}
            focusedOverId={focusedOverId}
            onClearFocusedOver={() => setFocusedOverId('')}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
            onOpenProfile={(target) => {
              openTargetProfile(target);
            }}
          />
        ) : activeTab === 'search' && viewedUsername ? (
          <ProfileScreen
            isPublicView
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
              bio: setupData.bio,
              diamonds: myDiamonds,
            }}
            roleDetails={roleDetails}
            viewedUsername={viewedUsername}
            profileUser={
              viewedUserObj?.username?.toLowerCase() === viewedUsername?.toLowerCase()
                ? viewedUserObj
                : null
            }
            onOpenSettings={() => {
              setTransitionMode('push');
              setSettingsOpen(true);
            }}
            onOpenDailyDiamonds={() => {
              setViewedUsername(null);
              setViewedUserObj(null);
              setTransitionMode('push');
              setActiveTab('profile');
              setSettingsOpen(false);
              setDiamondShopOpen(false);
              setDailyDiamondsOpen(true);
            }}
            onOpenDiamondShop={() => {
              setViewedUsername(null);
              setViewedUserObj(null);
              setTransitionMode('push');
              setActiveTab('profile');
              setSettingsOpen(false);
              setDailyDiamondsOpen(false);
              setDiamondShopOpen(true);
            }}
            showBadges={settings.showBadges}
            onClose={goBackInHistory}
            selectedPost={selectedPost}
            onSelectPost={setSelectedPost}
            onClosePost={goBackInHistory}
            onMessageUser={(peer) => {
              if (!peer?.id) return;
              setViewedUsername(null);
              setViewedUserObj(null);
              setActiveChatPeer(peer);
              setActiveChatId(peer.id);
              setTransitionMode('push');
              setActiveTab('chat');
            }}
            onOpenDeal={(deal) => {
              if (!deal?.id) return;
              setViewedUsername(null);
              setViewedUserObj(null);
              setTransitionMode('push');
              setSelectedDealObj(deal);
              setSelectedDealId(deal.id);
              setBrandDealsOpen(true);
              setActiveTab('search');
            }}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
          />
        ) : activeTab === 'search' && brandDealsOpen && selectedDealId ? (
          <BrandDealDetailScreen
            dealId={selectedDealId}
            initialDeal={
              selectedDealObj?.id === selectedDealId ? selectedDealObj : null
            }
            currentUserId={profileId}
            onBack={goBackInHistory}
          />
        ) : activeTab === 'search' && brandDealsOpen ? (
          <BrandDealsScreen
            currentUser={{
              id: profileId,
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
            }}
            onBack={goBackInHistory}
            onSelectDeal={(deal) => {
              setTransitionMode('push');
              setSelectedDealObj(deal);
              setSelectedDealId(deal.id);
            }}
            onOpenNotifications={() => {
              setBrandDealsOpen(false);
              setTransitionMode('push');
              setActiveTab('home');
              setNotificationsOpen(true);
            }}
            onOpenProfile={() => {
              setBrandDealsOpen(false);
              handleTabSelect('profile');
            }}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
          />
        ) : (
          <RoomsScreen
            currentUser={{
              id: profileId,
              fullName: setupData.name || setupData.fullName,
              username: setupData.username,
              avatar: setupData.avatar,
              diamonds: myDiamonds,
            }}
            onOpenNotifications={() => {
              setTransitionMode('push');
              setActiveTab('home');
              setNotificationsOpen(true);
            }}
            onOpenUserProfile={(username, userObj = null) => {
              if (!username && !userObj?.id) return;
              setTransitionMode('push');
              setViewedUserObj(userObj || null);
              setViewedUsername(username || userObj?.username || '');
              setActiveTab('search');
            }}
            tabs={TABS}
            activeTab={activeTab}
            onSelectTab={handleTabSelect}
          />
        )}
        </div>

        <LiveNotificationBanner
          alert={liveAlert}
          onTap={(alert) => {
            setLiveAlert(null);
            navigateFromNotification(alert.url, alert.peer || null);
          }}
          onDismiss={() => setLiveAlert(null)}
        />

        <NotificationPermissionPrompt
          open={Boolean(notifPromptMode) && !appLocked && !showSplash && !welcomeDiamondsModal?.open}
          mode={notifPromptMode || 'permissions'}
          busy={notifPromptBusy}
          permissionSnapshot={permSnapshot}
          onAllow={async () => {
            triggerLightHaptic();
            setNotifPromptBusy(true);
            const snap = await requestAllRuntimePermissions(handleUpdateSettings).catch(() => null);
            setNotifPromptBusy(false);
            if (snap) {
              setPermSnapshot(snap);
              const needsExtraSystemSetup =
                snap.native &&
                (!snap.os?.fullScreenIntent || !snap.os?.batteryOptimization);
              if (!needsExtraSystemSetup) {
                setNotifPromptMode(null);
              }
            } else {
              setNotifPromptMode(null);
            }
          }}
          onOpenSystemPermission={async (permId) => {
            triggerLightHaptic();
            await openSystemSettingsForPermission(permId).catch(() => {});
            const snap = await fetchLivePermissionsSnapshot(settingsRef.current).catch(() => null);
            if (snap) setPermSnapshot(snap);
          }}
          onDismiss={() => {
            triggerLightHaptic();
            markStartupPermissionsHandled();
            setNotifPromptMode(null);
          }}
        />

        <ErrorBoundary silent>
          <GlobalMinimizedAudioBar
            onOpenRoom={() => {
              setTransitionMode('tab');
              setBrandDealsOpen(false);
              setSelectedDealId(null);
              setSelectedDealObj(null);
              setViewedUsername(null);
              setViewedUserObj(null);
              setActiveChatId(null);
              setCallsHistoryOpen(false);
              setNotificationsOpen(false);
              setSettingsOpen(false);
              setDailyDiamondsOpen(false);
              setDiamondShopOpen(false);
              setCreatePage(null);
              setActiveTab('search');
            }}
            onOpenCall={(callObj) => {
              if (callObj) {
                setActiveVoiceCall(callObj);
              }
              setCallMinimized(false);
              persistentAudioSessionManager.setMinimized(false);
            }}
          />
        </ErrorBoundary>

        {activeVoiceCall &&
          profileId &&
          (!callMinimized ||
            CALL_TERMINAL_STATES.has(activeVoiceCall.state) ||
            (activeVoiceCall.caller_id !== profileId &&
              (activeVoiceCall.state === 'INITIATED' || activeVoiceCall.state === 'RINGING'))) && (
          <ErrorBoundary
            silent
            onError={() => {
              const cid = activeVoiceCall?.id || activeVoiceCall?.call_id;
              persistentAudioSessionManager.endPrivateCallSession('recovery', cid).catch(() => {});
              setActiveVoiceCall(null);
              setCallMinimized(false);
              setCallTerminalText('');
            }}
          >
            <div className="pcall-global-overlay-host">
              <VoiceCallOverlay
                key={activeVoiceCall.id || activeVoiceCall.call_id}
                call={activeVoiceCall}
                myUserId={profileId}
                minimized={callMinimized}
                terminalStatusText={callTerminalText}
                onToggleMinimize={(next) => {
                  const boolNext = Boolean(next);
                  setCallMinimized(boolNext);
                  persistentAudioSessionManager.setMinimized(boolNext);
                }}
                onReturnToChat={(peerId) => {
                  setCallMinimized(true);
                  persistentAudioSessionManager.setMinimized(true);
                  setCallsHistoryOpen(false);
                  setActiveChatId(peerId);
                  setActiveTab('chat');
                }}
                onAnswer={(id) => callEngine.current?.answer(id)}
                onCallClosed={() => {
                  if (activeVoiceCall.id === 'pending-call') pendingDial.current = null;
                  else callEngine.current?.forget(activeVoiceCall.id || activeVoiceCall.call_id);
                  if (callTerminalTimerRef.current) {
                    clearTimeout(callTerminalTimerRef.current);
                    callTerminalTimerRef.current = null;
                  }
                  setActiveVoiceCall(null);
                  setCallMinimized(false);
                  persistentAudioSessionManager.setMinimized(false);
                  setCallTerminalText('');
                }}
              />
            </div>
          </ErrorBoundary>
        )}

        {apkOtaUpdate && (
          <div
            role="status"
            style={{
              position: 'fixed',
              bottom: 78,
              left: 14,
              right: 14,
              zIndex: 998,
              background: '#0b2875',
              color: '#fff',
              borderRadius: 16,
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              boxShadow: '0 10px 26px rgba(0,0,0,0.38)',
              border: '1px solid rgba(255,255,255,0.18)',
            }}
          >
            <div style={{ fontSize: 13, lineHeight: 1.3 }}>
              <strong style={{ display: 'block' }}>
                Handover {apkOtaUpdate.latestVersionName} Update Ready
              </strong>
              <span style={{ opacity: 0.85, fontSize: 12 }}>
                Install for incoming call ring &amp; stability fixes
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => {
                  callNativeBridge.openExternalUrl(apkOtaUpdate.apkUrl).catch(() => {
                    window.open(apkOtaUpdate.apkUrl, '_blank', 'noopener,noreferrer');
                  });
                }}
                style={{
                  background: '#ffffff',
                  color: '#0052FF',
                  border: 'none',
                  borderRadius: 999,
                  padding: '7px 14px',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Update
              </button>
              <button
                type="button"
                aria-label="Dismiss update banner"
                onClick={() => setApkOtaUpdate(null)}
                style={{
                  background: 'transparent',
                  color: 'rgba(255,255,255,0.75)',
                  border: 'none',
                  fontSize: 16,
                  padding: '2px 4px',
                  cursor: 'pointer',
                }}
              >
                ×
              </button>
            </div>
          </div>
        )}

        {welcomeDiamondsModal.open && (
          <div
            className="welcome-diamonds-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Welcome Diamonds Reward"
            onClick={() => setWelcomeDiamondsModal((prev) => ({ ...prev, open: false }))}
          >
            <div className="welcome-diamonds-card" onClick={(e) => e.stopPropagation()}>
              <span className="welcome-diamonds-badge">WELCOME GIFT</span>
              <img
                src="/stickers/gem.webp"
                alt="5,000 Diamonds"
                className="welcome-diamonds-gem"
              />
              <h2 className="welcome-diamonds-title">
                You got {Number(welcomeDiamondsModal.diamonds || 5000).toLocaleString('en-US')} Diamonds!
              </h2>
              <p className="welcome-diamonds-amount">
                💎 +{Number(welcomeDiamondsModal.diamonds || 5000).toLocaleString('en-US')}
              </p>
              <p className="welcome-diamonds-desc">
                Welcome to Handover! You&apos;re live inside the <strong>Official Support Room</strong>. Use your Diamonds to send animated stickers to speakers &amp; friends.
              </p>
              <button
                type="button"
                className="welcome-diamonds-cta"
                onClick={() => {
                  triggerLightHaptic();
                  setWelcomeDiamondsModal((prev) => ({ ...prev, open: false }));
                }}
              >
                Awesome, Let&apos;s Go!
              </button>
            </div>
          </div>
        )}

        {callNoticeToast && (
          <div className="feed-toast" role="status" style={{ zIndex: 999 }}>
            {callNoticeToast}
          </div>
        )}

        {exitHint && (
          <div className="app-exit-toast" role="status">
            Swipe back again to exit
          </div>
        )}

        {appLocked && !showSplash && settings.hasPasscode && (
          <PasscodeLockScreen
            mode="unlock"
            user={{
              name: selectedUser.name,
              username: setupData.username,
              avatar: setupData.avatar,
            }}
            storedPasscodeHash={settings.passcodeHash}
            biometricCredentialId={settings.biometricCredentialId}
            onUnlocked={() => setAppLocked(false)}
            onForgotLogout={handleLogout}
          />
        )}

        {showSplash && (
          <SplashScreen fast={alreadyOnboarded} onFinish={() => setShowSplash(false)} />
        )}
      </main>
    </div>
  );
}
