import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  canonicalChatTopic,
  deleteDirectMessage,
  fetchDirectMessages,
  fetchMyDirectThreads,
  formatMessageTime,
  getCachedDirectMessages,
  getCachedDirectThreads,
  isUuid,
  preloadDirectThreadsMessages,
  sendDirectMessage,
  sortThreadsByLatest,
} from '../services/chatService';
import { setCachedValue } from '../services/clientCache';
import {
  broadcastRealtimeEvent,
  isRealtimeConnected,
  subscribeRealtimeChannel,
} from '../services/realtimeService';
import { playNotificationSound } from '../services/soundService';
import { triggerLightHaptic } from '../utils/nativeBridge';
import { parseOverShareMessage } from '../utils/overShare';
import { useHorizontalSwipe } from '../utils/useHorizontalSwipe';
import { FramedCircleAvatar } from './AvatarFrameRing';
import VerifiedTickBadge from './VerifiedTickBadge';
import BottomNav from './BottomNav';
import {
  BackChevronIcon,
  CallDirectionIcon,
  ChevronDownIcon,
  PaperPlaneIcon,
  PhoneIcon,
  UserInfoIcon,
} from './Icons';

function ChatSearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="5.5"
        stroke="rgba(48, 18, 4, 0.78)"
        strokeWidth="1.8"
      />
      <path
        d="M12.2 12.2L15.8 15.8"
        stroke="rgba(48, 18, 4, 0.78)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function formatCurrentTime() {
  const now = new Date();
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${ampm}`;
}

export default function ChatScreen({
  tabs,
  activeTab,
  onSelectTab,
  currentUserId = '',
  activeThreadId,
  activePeer = null,
  onOpenThread,
  onCloseThread,
  onOpenProfile,
  onStartVoiceCall,
  onOpenCallsHistory,
  onOpenSharedOver,
}) {
  const messagesContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const forceSnapOnLoadRef = useRef(Boolean(activeThreadId));
  const prevThreadIdRef = useRef(activeThreadId);
  const prevLastMsgKeyRef = useRef('');
  const initialCachedThreads = getCachedDirectThreads();
  const [chats, setChats] = useState(() => {
    const base = initialCachedThreads || [];
    if (activeThreadId && isUuid(activeThreadId)) {
      const cachedMsgs = getCachedDirectMessages(activeThreadId);
      if (cachedMsgs) {
        const exists = base.some((c) => c.id === activeThreadId);
        if (exists) {
          return base.map((c) =>
            c.id === activeThreadId
              ? { ...c, unreadCount: 0, messages: cachedMsgs.messages || c.messages }
              : c
          );
        }
        if (cachedMsgs.peer) {
          return [
            {
              ...cachedMsgs.peer,
              avatar: cachedMsgs.peer.avatar || avatarDefault,
              preview:
                cachedMsgs.messages?.[cachedMsgs.messages.length - 1]?.text || '',
              lastAt:
                cachedMsgs.messages?.[cachedMsgs.messages.length - 1]?.createdAt || null,
              time:
                cachedMsgs.messages?.[cachedMsgs.messages.length - 1]?.time ||
                'New chat',
              isDbThread: true,
              unreadCount: 0,
              messages: cachedMsgs.messages || [],
            },
            ...base,
          ];
        }
      }
    }
    return base;
  });
  const [loadingThreads, setLoadingThreads] = useState(!initialCachedThreads);
  const [query, setQuery] = useState('');
  const [storiesOpen, setStoriesOpen] = useState(true);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [flyingIds, setFlyingIds] = useState(() => new Set());
  const [incomingAnimIds, setIncomingAnimIds] = useState(() => new Set());
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [unreadWhileScrolledUp, setUnreadWhileScrolledUp] = useState(0);
  const [isLaunching, setIsLaunching] = useState(false);
  const [loadingThreadId, setLoadingThreadId] = useState(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [peerSeenAt, setPeerSeenAt] = useState(0);
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [deletingMsgId, setDeletingMsgId] = useState('');
  const [refreshingInbox, setRefreshingInbox] = useState(false);
  const [inboxPullDistance, setInboxPullDistance] = useState(0);
  const inboxScrollRef = useRef(null);
  const inboxPullStartYRef = useRef(null);
  const inboxPullHapticRef = useRef(false);
  const lastTypingEmitRef = useRef(0);
  const peerTypingTimerRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const longPressOriginRef = useRef({ x: 0, y: 0 });

  const activePeerRef = useRef(activePeer);
  activePeerRef.current = activePeer;
  const activeThreadIdRef = useRef(activeThreadId);
  activeThreadIdRef.current = activeThreadId;

  const persistThreadsInboxCache = useCallback((list) => {
    if (!Array.isArray(list)) return;
    const slim = sortThreadsByLatest(list).map((t) => ({
      ...t,
      messages: [],
    }));
    setCachedValue('chat:threads', slim);
  }, []);

  const mergeServerWithLocalMessages = useCallback((localMsgs = [], serverMsgs = []) => {
    const safeServer = Array.isArray(serverMsgs) ? serverMsgs : [];
    const safeLocal = Array.isArray(localMsgs) ? localMsgs : [];
    const nowMs = Date.now();
    // Preserve stable React keys across tempId -> server UUID swaps
    const localKeyByServerId = new Map();
    for (const lm of safeLocal) {
      if (lm?.id && lm?.clientKey) {
        localKeyByServerId.set(lm.id, lm.clientKey);
      }
    }
    const annotatedServer = safeServer.map((sm) => {
      const preservedKey = localKeyByServerId.get(sm.id);
      return preservedKey ? { ...sm, clientKey: preservedKey } : sm;
    });

    const serverIds = new Set(annotatedServer.map((m) => m.id));
    const recentUnmatched = safeLocal.filter((m) => {
      if (!m || serverIds.has(m.id)) return false;
      const isTransient = Boolean(m.pending || m.failed);
      const localTs = m.createdAt ? Date.parse(m.createdAt) : (m.localTs || 0);
      const isVeryRecent = localTs > 0 && nowMs - localTs < 120000;
      if (!isTransient && !isVeryRecent) return false;
      const dupByContent = annotatedServer.some((sm) => {
        if (sm.from !== m.from || sm.text !== m.text) return false;
        const smTs = sm.createdAt ? Date.parse(sm.createdAt) : nowMs;
        return Math.abs(smTs - (localTs || nowMs)) < 45000;
      });
      return !dupByContent;
    });
    if (recentUnmatched.length === 0) return annotatedServer;
    const combined = [...annotatedServer, ...recentUnmatched];
    combined.sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : (a.localTs || 0);
      const tb = b.createdAt ? Date.parse(b.createdAt) : (b.localTs || 0);
      return ta - tb;
    });
    return combined;
  }, []);

  const refreshThreads = useCallback(async ({ force = false } = {}) => {
    const dbThreads = await fetchMyDirectThreads({ force });
    setLoadingThreads(false);
    if (!Array.isArray(dbThreads)) return;

    const openThreadId = activeThreadIdRef.current;
    const peerHint = activePeerRef.current;

      setChats((prev) => {
      const prevById = new Map(prev.map((p) => [p.id, p]));
      const dbIds = new Set(dbThreads.map((t) => t.id));
      const normalizedDb = dbThreads.map((t) => {
        const existing = prevById.get(t.id);
        const cachedThread = getCachedDirectMessages(t.id);
        const mergedMessages = existing?.messages?.length
          ? mergeServerWithLocalMessages(existing.messages, cachedThread?.messages || [])
          : cachedThread?.messages || [];
        const existingMs = existing?.lastAt ? Date.parse(existing.lastAt) : 0;
        const serverMs = t.lastAt ? Date.parse(t.lastAt) : 0;
        const keepNewerLocal = existing && Number.isFinite(existingMs) && existingMs > serverMs;
        const hasNewServerMsg =
          existing &&
          t.lastMessageId &&
          existing.lastMessageId &&
          t.lastMessageId !== existing.lastMessageId &&
          t.lastSenderId &&
          t.lastSenderId !== currentUserId &&
          openThreadId !== t.id;
        return {
          ...t,
          avatar: t.avatar || avatarDefault,
          preview: keepNewerLocal ? existing.preview : t.preview,
          time: keepNewerLocal ? existing.time : t.time,
          lastAt: keepNewerLocal ? existing.lastAt : t.lastAt,
          lastMessageId: keepNewerLocal ? existing.lastMessageId : t.lastMessageId,
          lastSenderId: keepNewerLocal ? existing.lastSenderId : t.lastSenderId,
          unreadCount:
            openThreadId === t.id
              ? 0
              : hasNewServerMsg
                ? (existing?.unreadCount || 0) + 1
                : existing?.unreadCount || 0,
          messages: mergedMessages,
        };
      });

      // Always preserve an open thread in state even if activePeer wasn't passed or DB poll lagged
      let nextList = normalizedDb;
      if (openThreadId && isUuid(openThreadId) && !dbIds.has(openThreadId)) {
        const preserved = prevById.get(openThreadId);
        if (preserved) {
          nextList = [preserved, ...normalizedDb];
        } else if (peerHint?.id === openThreadId) {
          nextList = [
            {
              id: peerHint.id,
              shortName:
                (peerHint.fullName || peerHint.name || 'Member').split(' ')[0],
              name: peerHint.fullName || peerHint.name || 'Handover Member',
              username: peerHint.username || '',
              time: 'New chat',
              lastAt: null,
              avatar: peerHint.avatar || avatarDefault,
              preview: 'Start a conversation',
              isDbThread: true,
              unreadCount: 0,
              messages: [],
            },
            ...normalizedDb,
          ];
        }
      }

      const sorted = sortThreadsByLatest(nextList);
      persistThreadsInboxCache(sorted);
      return sorted;
    });
    preloadDirectThreadsMessages(dbThreads, 12);
  }, [currentUserId, mergeServerWithLocalMessages, persistThreadsInboxCache]);

  const loadActiveMessages = useCallback(async ({ force = false } = {}) => {
    const targetId = activeThreadIdRef.current;
    const peerHint = activePeerRef.current;
    if (!targetId || !isUuid(targetId)) return;
    const hasCachedMsgs = Boolean(getCachedDirectMessages(targetId)?.messages?.length);
    if (!hasCachedMsgs) {
      setLoadingThreadId(targetId);
    }
    try {
      const res = await fetchDirectMessages(targetId, { force });
      if (!res) return;

      setChats((prev) => {
        const exists = prev.some((c) => c.id === targetId);
        const peerName =
          res.peer?.name ||
          peerHint?.fullName ||
          peerHint?.name ||
          'Handover Member';
        const lastMsg =
          res.messages.length > 0
            ? res.messages[res.messages.length - 1]
            : null;

        let nextList;
        if (!exists) {
          nextList = [
            {
              id: targetId,
              shortName: peerName.split(' ')[0] || peerName,
              name: peerName,
              username: res.peer?.username || peerHint?.username || '',
              avatar: res.peer?.avatar || peerHint?.avatar || avatarDefault,
              time: lastMsg?.time || 'New chat',
              lastAt: lastMsg?.createdAt || null,
              preview: lastMsg?.text || 'Start a conversation',
              isDbThread: true,
              unreadCount: 0,
              messages: res.messages,
            },
            ...prev,
          ];
        } else {
          nextList = prev.map((c) => {
            if (c.id !== targetId) return c;
            const merged = mergeServerWithLocalMessages(c.messages, res.messages);
            const mergedLast = merged.length > 0 ? merged[merged.length - 1] : null;
            const nextLastAt = mergedLast?.createdAt || c.lastAt || null;
            return {
              ...c,
              name: res.peer?.name || c.name,
              shortName: res.peer?.shortName || c.shortName,
              username: res.peer?.username || c.username || '',
              avatar: res.peer?.avatar || c.avatar || avatarDefault,
              preview: mergedLast?.text || c.preview,
              time: mergedLast?.time || c.time,
              lastAt: nextLastAt,
              unreadCount: 0,
              messages: merged,
            };
          });
        }
        return sortThreadsByLatest(nextList);
      });
    } finally {
      setLoadingThreadId((curr) => (curr === targetId ? null : curr));
    }
  }, [mergeServerWithLocalMessages]);

  // Initial load + DB sync when user switches or peer opens
  useEffect(() => {
    refreshThreads({ force: false });
  }, [currentUserId, refreshThreads]);

  // Ensure an activePeer tapped from Search/Profile exists in thread list even before 1st message
  useEffect(() => {
    if (!activeThreadId || !activePeer || activePeer.id !== activeThreadId) {
      return;
    }
    setChats((prev) => {
      if (prev.some((c) => c.id === activePeer.id)) return prev;
      const peerName = activePeer.fullName || activePeer.name || 'Member';
      return [
        {
          id: activePeer.id,
          shortName: peerName.split(' ')[0] || peerName,
          name: peerName,
          username: activePeer.username || '',
          time: 'New chat',
          avatar: activePeer.avatar || avatarDefault,
          preview: 'Start a conversation',
          isDbThread: true,
          messages: [],
        },
        ...prev,
      ];
    });
  }, [activeThreadId, activePeer]);

  // Load live messages for open thread + subscribe to real-time broadcasts + calm backup poll
  useEffect(() => {
    if (activeThreadId && isUuid(activeThreadId)) {
      const cached = getCachedDirectMessages(activeThreadId);
      if (cached?.messages?.length > 0) {
        setChats((prev) =>
          prev.map((c) =>
            c.id === activeThreadId && c.messages.length === 0
              ? { ...c, messages: cached.messages }
              : c
          )
        );
      }
      // Show cached thread at 0ms, then always force-revalidate in background
      loadActiveMessages({ force: true });
    } else {
      loadActiveMessages({ force: false });
    }
  }, [activeThreadId, loadActiveMessages]);

  useEffect(() => {
    const syncForced = (payload) => {
      if (
        !payload?.id ||
        !payload?.senderId ||
        payload.senderId === currentUserId ||
        !payload.text
      ) {
        return;
      }

      const nowIso = payload.createdAt || new Date().toISOString();
      const isOpenWithSender = activeThreadIdRef.current === payload.senderId;
      const incomingMsg = {
        id: payload.id,
        from: 'them',
        text: payload.text,
        createdAt: nowIso,
        localTs: Date.now(),
        time: formatMessageTime(nowIso),
      };

      let isNewMessage = true;
      let senderKnown = false;

      setChats((prev) => {
        const existsThread = prev.some((c) => c.id === payload.senderId);
        senderKnown = existsThread;
        let nextList;
        if (!existsThread) {
          const senderName = payload.senderName || 'Handover Member';
          const newThread = {
            id: payload.senderId,
            shortName: senderName.split(' ')[0] || senderName,
            name: senderName,
            username: '',
            avatar: payload.senderAvatar || avatarDefault,
            time: 'Just Now',
            lastAt: nowIso,
            lastMessageId: payload.id,
            lastSenderId: payload.senderId,
            preview: payload.text,
            isDbThread: true,
            unreadCount: isOpenWithSender ? 0 : 1,
            messages: [incomingMsg],
          };
          setCachedValue(`chat:thread:${payload.senderId}`, {
            peer: newThread,
            messages: [incomingMsg],
          });
          nextList = [newThread, ...prev];
        } else {
          const mapped = prev.map((c) => {
            if (c.id !== payload.senderId) return c;
            if (c.messages.some((m) => m.id === payload.id)) {
              isNewMessage = false;
              return c;
            }
            if (
              payload.clientTempId &&
              c.messages.some((m) => m.id === payload.clientTempId)
            ) {
              isNewMessage = false;
              const replaced = c.messages.map((m) =>
                m.id === payload.clientTempId
                  ? { ...m, id: payload.id, createdAt: nowIso }
                  : m
              );
              setCachedValue(`chat:thread:${payload.senderId}`, {
                peer: c,
                messages: replaced,
              });
              return { ...c, lastAt: nowIso, lastMessageId: payload.id, messages: replaced };
            }
            const nextMsgs = [...c.messages, incomingMsg];
            setCachedValue(`chat:thread:${payload.senderId}`, {
              peer: c,
              messages: nextMsgs,
            });
            return {
              ...c,
              time: 'Just Now',
              lastAt: nowIso,
              lastMessageId: payload.id,
              lastSenderId: payload.senderId,
              preview: payload.text,
              unreadCount: isOpenWithSender ? 0 : (c.unreadCount || 0) + 1,
              messages: nextMsgs,
            };
          });
          nextList = sortThreadsByLatest(mapped);
        }
        persistThreadsInboxCache(nextList);
        return nextList;
      });

      if (isNewMessage) {
        if (payload.senderId === activeThreadIdRef.current) {
          setPeerTyping(false);
          const pairTopic = canonicalChatTopic(currentUserId, payload.senderId);
          if (pairTopic) {
            broadcastRealtimeEvent(pairTopic, 'read_ack', {
              readerId: currentUserId,
              ts: Date.now(),
            });
          }
        }
        setIncomingAnimIds((prev) => new Set(prev).add(payload.id));
        setTimeout(() => {
          setIncomingAnimIds((prev) => {
            const next = new Set(prev);
            next.delete(payload.id);
            return next;
          });
        }, 450);
        playNotificationSound({ type: 'message' });
      }
      if (!senderKnown) {
        refreshThreads({ force: true });
      }
    };

    const unsubscribe = currentUserId
      ? subscribeRealtimeChannel(`dm:${currentUserId}`, 'new_dm', syncForced)
      : () => {};
    const pairTopic =
      currentUserId && activeThreadId
        ? canonicalChatTopic(currentUserId, activeThreadId)
        : '';
    const unsubscribePair = pairTopic
      ? subscribeRealtimeChannel(pairTopic, 'new_dm', syncForced)
      : () => {};
    const unsubscribeTyping = pairTopic
      ? subscribeRealtimeChannel(pairTopic, 'typing', (payload) => {
          if (!payload?.senderId || payload.senderId === currentUserId) return;
          const active = Boolean(payload.isTyping);
          setPeerTyping(active);
          if (peerTypingTimerRef.current) clearTimeout(peerTypingTimerRef.current);
          if (active) {
            peerTypingTimerRef.current = setTimeout(() => setPeerTyping(false), 3000);
          }
        })
      : () => {};
    const unsubscribeReadAck = pairTopic
      ? subscribeRealtimeChannel(pairTopic, 'read_ack', (payload) => {
          if (!payload?.readerId || payload.readerId === currentUserId) return;
          setPeerSeenAt(Number(payload.ts || Date.now()));
        })
      : () => {};

    const handleRealtimeDelete = (payload) => {
      const delId = String(payload?.messageId || '').trim();
      if (!delId) return;
      setChats((prev) => {
        const nextList = prev.map((c) => {
          if (!c.messages?.some((m) => m.id === delId)) return c;
          const remaining = c.messages.filter((m) => m.id !== delId);
          const last = remaining[remaining.length - 1];
          setCachedValue(`chat:thread:${c.id}`, { peer: c, messages: remaining });
          return {
            ...c,
            messages: remaining,
            preview: last ? last.text : '',
            lastMessageId: last ? last.id : '',
          };
        });
        persistThreadsInboxCache(nextList);
        return nextList;
      });
    };
    const unsubscribeDelUser = currentUserId
      ? subscribeRealtimeChannel(`dm:${currentUserId}`, 'delete_dm', handleRealtimeDelete)
      : () => {};
    const unsubscribeDelPair = pairTopic
      ? subscribeRealtimeChannel(pairTopic, 'delete_dm', handleRealtimeDelete)
      : () => {};

    let pollTimer = null;
    const scheduleBackupSync = () => {
      const interval = isRealtimeConnected() ? 30000 : 6000;
      pollTimer = setTimeout(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          refreshThreads({ force: true });
          if (activeThreadId && isUuid(activeThreadId)) {
            loadActiveMessages({ force: true });
          }
        }
        scheduleBackupSync();
      }, interval);
    };
    scheduleBackupSync();

    return () => {
      unsubscribe();
      unsubscribePair();
      unsubscribeTyping();
      unsubscribeReadAck();
      unsubscribeDelUser();
      unsubscribeDelPair();
      if (pollTimer) clearTimeout(pollTimer);
      if (peerTypingTimerRef.current) clearTimeout(peerTypingTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, [currentUserId, activeThreadId, refreshThreads, loadActiveMessages, persistThreadsInboxCache]);

  const activeThread = useMemo(() => {
    const found = chats.find((c) => c.id === activeThreadId);
    const cachedMsgs =
      activeThreadId && isUuid(activeThreadId)
        ? getCachedDirectMessages(activeThreadId)
        : null;
    if (found) {
      if ((!found.messages || found.messages.length === 0) && cachedMsgs?.messages?.length > 0) {
        return { ...found, messages: cachedMsgs.messages };
      }
      return found;
    }
    if (activeThreadId && isUuid(activeThreadId)) {
      const peerName =
        cachedMsgs?.peer?.name ||
        activePeer?.fullName ||
        activePeer?.name ||
        'Conversation';
      return {
        id: activeThreadId,
        shortName: peerName.split(' ')[0] || peerName,
        name: peerName,
        username: cachedMsgs?.peer?.username || activePeer?.username || '',
        avatar: cachedMsgs?.peer?.avatar || activePeer?.avatar || avatarDefault,
        time: '',
        preview: '',
        isDbThread: true,
        messages: cachedMsgs?.messages || [],
      };
    }
    return null;
  }, [chats, activeThreadId, activePeer]);

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q)
    );
  }, [chats, query]);

  const activeMessages = activeThread?.messages || [];
  const activeMsgsLen = activeMessages.length;
  const activeLastMsg = activeMsgsLen > 0 ? activeMessages[activeMsgsLen - 1] : null;
  const activeLastMsgKey = activeLastMsg ? (activeLastMsg.clientKey || activeLastMsg.id || '') : '';

  // Reset typing / emit read ack when opening a thread
  useEffect(() => {
    setPeerTyping(false);
    setPeerSeenAt(0);
    if (!activeThreadId) return;
    setChats((prev) =>
      prev.some((c) => c.id === activeThreadId && c.unreadCount)
        ? prev.map((c) => (c.id === activeThreadId ? { ...c, unreadCount: 0 } : c))
        : prev
    );
    const pairTopic =
      currentUserId && isUuid(activeThreadId)
        ? canonicalChatTopic(currentUserId, activeThreadId)
        : '';
    if (pairTopic) {
      broadcastRealtimeEvent(pairTopic, 'read_ack', {
        readerId: currentUserId,
        ts: Date.now(),
      });
    }
  }, [activeThreadId, currentUserId]);

  // Pre-paint WhatsApp-style bottom snap on thread open + smooth auto-scroll on new messages
  useLayoutEffect(() => {
    const el = messagesContainerRef.current;
    if (!activeThreadId) {
      prevThreadIdRef.current = null;
      prevLastMsgKeyRef.current = '';
      setShowJumpToBottom(false);
      setUnreadWhileScrolledUp(0);
      return;
    }
    if (!el) return;

    if (prevThreadIdRef.current !== activeThreadId) {
      prevThreadIdRef.current = activeThreadId;
      prevLastMsgKeyRef.current = activeLastMsgKey;
      forceSnapOnLoadRef.current = activeMsgsLen === 0;
      isNearBottomRef.current = true;
      setShowJumpToBottom(false);
      setUnreadWhileScrolledUp(0);
      el.scrollTop = el.scrollHeight;
      return;
    }

    if (forceSnapOnLoadRef.current && activeMsgsLen > 0) {
      forceSnapOnLoadRef.current = false;
      prevLastMsgKeyRef.current = activeLastMsgKey;
      isNearBottomRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }

    if (activeLastMsgKey && prevLastMsgKeyRef.current !== activeLastMsgKey) {
      prevLastMsgKeyRef.current = activeLastMsgKey;
      if (activeLastMsg?.from === 'me' || isNearBottomRef.current) {
        isNearBottomRef.current = true;
        setShowJumpToBottom(false);
        setUnreadWhileScrolledUp(0);
        requestAnimationFrame(() => {
          const box = messagesContainerRef.current;
          if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
        });
      } else {
        setShowJumpToBottom(true);
        if (activeLastMsg?.from === 'them') {
          setUnreadWhileScrolledUp((n) => n + 1);
        }
      }
    }
  }, [activeThreadId, activeMsgsLen, activeLastMsgKey, activeLastMsg]);

  // Keep latest message visible right above keyboard on Android visualViewport resize
  useEffect(() => {
    if (!activeThreadId || typeof window === 'undefined' || !window.visualViewport) {
      return undefined;
    }
    const onResize = () => {
      const el = messagesContainerRef.current;
      if (el && isNearBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    };
    window.visualViewport.addEventListener('resize', onResize);
    return () => window.visualViewport?.removeEventListener('resize', onResize);
  }, [activeThreadId]);

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom <= 96;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      if (showJumpToBottom) setShowJumpToBottom(false);
      if (unreadWhileScrolledUp) setUnreadWhileScrolledUp(0);
    } else if (!showJumpToBottom && distFromBottom > 220) {
      setShowJumpToBottom(true);
    }
  };

  const scrollToLatestBottom = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    setUnreadWhileScrolledUp(0);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const showToast = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 1800);
  };

  const cancelBubbleLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const startBubbleLongPress = (msg, e) => {
    cancelBubbleLongPress();
    const touch = e?.touches?.[0];
    longPressOriginRef.current = {
      x: touch ? touch.clientX : Number(e?.clientX || 0),
      y: touch ? touch.clientY : Number(e?.clientY || 0),
    };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      triggerLightHaptic();
      setSelectedMessage(msg);
    }, 420);
  };

  const cancelBubbleLongPressOnMove = (e) => {
    if (!longPressTimerRef.current) return;
    const touch = e?.touches?.[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - longPressOriginRef.current.x);
    const dy = Math.abs(touch.clientY - longPressOriginRef.current.y);
    if (dx > 10 || dy > 10) {
      cancelBubbleLongPress();
    }
  };

  const handleDeleteMessage = async (msg) => {
    if (!msg || !activeThread || deletingMsgId) return;
    const targetThreadId = activeThread.id;
    const targetId = msg.id;
    const isLocalOnly = msg.failed || msg.pending || !isUuid(targetId) || !isUuid(targetThreadId);

    if (!isLocalOnly && msg.from === 'me') {
      setDeletingMsgId(targetId);
      const res = await deleteDirectMessage(targetThreadId, targetId);
      setDeletingMsgId('');
      if (!res?.ok) {
        showToast(res?.error || 'Could not delete message');
        return;
      }
    }

    setChats((prev) => {
      const nextList = prev.map((c) => {
        if (c.id !== targetThreadId) return c;
        const remaining = c.messages.filter(
          (m) => m.id !== targetId && (!msg.clientKey || m.clientKey !== msg.clientKey)
        );
        const last = remaining[remaining.length - 1];
        setCachedValue(`chat:thread:${targetThreadId}`, { peer: c, messages: remaining });
        return {
          ...c,
          messages: remaining,
          preview: last ? last.text : '',
          lastMessageId: last ? last.id : '',
          time: last ? last.time : 'New chat',
        };
      });
      persistThreadsInboxCache(nextList);
      return nextList;
    });
    setSelectedMessage(null);
    triggerLightHaptic();
    showToast('Message deleted');
  };

  const deliverMessage = async (threadId, tempId, text) => {
    if (!isUuid(threadId)) return;
    const res = await sendDirectMessage(threadId, text);
    if (res.ok && res.message) {
      const confirmedIso = res.message.createdAt || new Date().toISOString();
      setChats((prev) => {
        const nextList = sortThreadsByLatest(
          prev.map((c) =>
            c.id === threadId
              ? {
                  ...c,
                  lastAt: confirmedIso,
                  lastMessageId: res.message.id,
                  lastSenderId: currentUserId,
                  time: 'Just Now',
                  preview: text,
                  messages: c.messages.map((m) =>
                    m.id === tempId ? { ...res.message, clientKey: tempId } : m
                  ),
                }
              : c
          )
        );
        persistThreadsInboxCache(nextList);
        return nextList;
      });
    } else {
      setChats((prev) =>
        prev.map((c) =>
          c.id === threadId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === tempId
                    ? { ...m, pending: false, failed: true, clientKey: tempId }
                    : m
                ),
              }
            : c
        )
      );
      showToast(res.error || 'Could not send message · Tap to retry');
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeThread) return;
    triggerLightHaptic();
    const nowTime = formatCurrentTime();
    const nowIso = new Date().toISOString();
    const tempId = `me-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const targetId = activeThread.id;
    setDraft('');
    lastTypingEmitRef.current = 0;
    if (currentUserId && isUuid(targetId)) {
      const pairTopic = canonicalChatTopic(currentUserId, targetId);
      if (pairTopic) {
        broadcastRealtimeEvent(pairTopic, 'typing', {
          senderId: currentUserId,
          isTyping: false,
        });
      }
    }
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    setUnreadWhileScrolledUp(0);

    // Trigger launcher impulse and bubble flight from composer
    setIsLaunching(true);
    setFlyingIds((prev) => new Set(prev).add(tempId));
    setTimeout(() => {
      setIsLaunching(false);
    }, 450);
    setTimeout(() => {
      setFlyingIds((prev) => {
        const next = new Set(prev);
        next.delete(tempId);
        return next;
      });
    }, 520);

    setChats((prev) => {
      const nextList = sortThreadsByLatest(
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                time: 'Just Now',
                lastAt: nowIso,
                lastSenderId: currentUserId,
                preview: text,
                unreadCount: 0,
                messages: [
                  ...c.messages,
                  {
                    id: tempId,
                    clientKey: tempId,
                    from: 'me',
                    text,
                    createdAt: nowIso,
                    localTs: Date.now(),
                    time: nowTime,
                    pending: true,
                    failed: false,
                  },
                ],
              }
            : c
        )
      );
      persistThreadsInboxCache(nextList);
      return nextList;
    });

    await deliverMessage(targetId, tempId, text);
  };

  const handleRetryMessage = async (msg) => {
    if (!activeThread || !msg?.failed) return;
    triggerLightHaptic();
    const targetId = activeThread.id;
    setChats((prev) =>
      prev.map((c) =>
        c.id === targetId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === msg.id ? { ...m, pending: true, failed: false } : m
              ),
            }
          : c
      )
    );
    await deliverMessage(targetId, msg.id, msg.text);
  };

  const threadSwipeHandlers = useHorizontalSwipe({
    disabled: !activeThread,
    onSwipeRight: () => {
      triggerLightHaptic();
      onCloseThread?.();
    },
  });

  if (activeThread) {
    const nameParts = activeThread.name.split(' ');
    const firstName = nameParts[0] || activeThread.name;
    const restName = nameParts.slice(1).join(' ');
    const isLoadingMsgs = loadingThreadId === activeThread.id && activeThread.messages.length === 0;

    return (
      <section
        className="chat-thread-screen screen-stage-view is-push"
        aria-label={`Chat with ${activeThread.name}`}
        {...threadSwipeHandlers}
      >
        {/* Orange Rounded Conversation Container */}
        <div className="chat-thread-surface">
          <header className="chat-thread-header">
            <div className="chat-thread-left">
              <button
                type="button"
                className="chat-thread-back"
                onClick={() => {
                  triggerLightHaptic();
                  onCloseThread();
                }}
                aria-label="Back to chats"
              >
                <BackChevronIcon />
              </button>

              <button
                type="button"
                className="chat-thread-profile-trigger"
                onClick={() => {
                  triggerLightHaptic();
                  onOpenProfile?.({
                    id: activeThread.id,
                    username: activeThread.username,
                    name: activeThread.name,
                    avatar: activeThread.avatar,
                  });
                }}
                aria-label={`Open ${activeThread.name} profile`}
              >
                <FramedCircleAvatar
                  src={activeThread.avatar}
                  alt={activeThread.name}
                  frameId={activeThread.equippedFrameId || activePeer?.equippedFrameId || ''}
                  size={38}
                  imgClassName="chat-thread-avatar"
                  compact
                />

                <div className="chat-thread-title">
                  <span className="chat-thread-first" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>{firstName}</span>
                    <VerifiedTickBadge
                      tickId={activeThread.equippedTickId || activePeer?.equippedTickId || ''}
                      size={14}
                    />
                  </span>
                  {peerTyping ? (
                    <span className="chat-thread-typing">typing...</span>
                  ) : (
                    restName && <span className="chat-thread-last">{restName}</span>
                  )}
                </div>
              </button>
            </div>

            <div className="chat-thread-actions">
              {isUuid(activeThread.id) && activeThread.id !== currentUserId && onStartVoiceCall && (
                <button
                  type="button"
                  className="chat-thread-pill-btn chat-thread-call-btn"
                  onClick={() => {
                    triggerLightHaptic();
                    onStartVoiceCall({
                      id: activeThread.id,
                      name: activeThread.name,
                      username: activeThread.username,
                      avatar: activeThread.avatar,
                    });
                  }}
                  aria-label={`Voice call ${activeThread.name}`}
                  title={`Voice call ${activeThread.name}`}
                >
                  <PhoneIcon />
                </button>
              )}

              <button
                type="button"
                className="chat-thread-pill-btn"
                onClick={() => {
                  triggerLightHaptic();
                  if (activeThread.username && onOpenProfile) {
                    onOpenProfile(activeThread.username);
                  } else {
                    showToast(`${activeThread.name} · Active`);
                  }
                }}
                aria-label={`${activeThread.name} profile`}
              >
                <UserInfoIcon />
              </button>
            </div>
          </header>

          <div
            ref={messagesContainerRef}
            className="chat-thread-messages"
            onScroll={handleMessagesScroll}
          >
            {activeThread.messages.length > 0 && (
              <div className="chat-thread-spacer" aria-hidden="true" />
            )}
            {isLoadingMsgs ? (
              <div className="chat-thread-loading">
                <div className="chat-msg-skel is-left" />
                <div className="chat-msg-skel is-right" />
                <div className="chat-msg-skel is-left is-sm" />
              </div>
            ) : activeThread.messages.length === 0 ? (
              <div className="profile-empty-state" style={{ marginTop: 48 }}>
                <span className="profile-empty-title" style={{ color: '#fff' }}>
                  Say hi to {activeThread.shortName}
                </span>
                <p className="profile-empty-sub" style={{ color: 'rgba(255,255,255,0.82)' }}>
                  Messages you send here are saved and delivered in real time.
                </p>
              </div>
            ) : null}
            {activeThread.messages.map((msg) => {
              if (msg.kind === 'call') {
                const isMissed =
                  msg.outcome === 'missed' ||
                  msg.outcome === 'busy' ||
                  msg.outcome === 'failed';
                return (
                  <div
                    key={msg.id}
                    className={`chat-call-event ${isMissed ? 'is-missed' : 'is-completed'}`}
                    role="article"
                    aria-label={msg.text}
                  >
                    <div className="chat-call-event-left">
                      <span className="chat-call-event-icon">
                        <CallDirectionIcon
                          direction={msg.direction || 'outgoing'}
                          outcome={msg.outcome || 'completed'}
                        />
                      </span>
                      <div className="chat-call-event-meta">
                        <span className="chat-call-event-title">{msg.text}</span>
                        <span className="chat-call-event-time">{msg.time}</span>
                      </div>
                    </div>
                    {isUuid(activeThread.id) && activeThread.id !== currentUserId && onStartVoiceCall && (
                      <button
                        type="button"
                        className="chat-call-back-btn"
                        onClick={() => {
                          triggerLightHaptic();
                          onStartVoiceCall({
                            id: activeThread.id,
                            name: activeThread.name,
                            username: activeThread.username,
                            avatar: activeThread.avatar,
                          });
                        }}
                        aria-label={`Call ${activeThread.name} back`}
                      >
                        Call Back
                      </button>
                    )}
                  </div>
                );
              }
              const sharedOver = parseOverShareMessage(msg.text);
              const isShort = !sharedOver && msg.text.length <= 36 && !msg.text.includes('\n');
              const isFlying =
                flyingIds.has(msg.id) ||
                Boolean(msg.clientKey && flyingIds.has(msg.clientKey));
              const isIncomingAnim = incomingAnimIds.has(msg.id);
              return (
                <div
                  key={msg.clientKey || msg.id}
                  className={`chat-bubble ${msg.from === 'me' ? 'me' : 'them'} ${
                    isShort && !msg.failed ? 'inline' : 'stacked'
                  } ${sharedOver ? 'has-over-share' : ''} ${msg.failed ? 'is-failed' : ''} ${
                    isFlying ? 'is-flying' : ''
                  } ${isIncomingAnim ? 'is-incoming' : ''}`}
                  onClick={msg.failed ? () => handleRetryMessage(msg) : undefined}
                  onTouchStart={(e) => startBubbleLongPress(msg, e)}
                  onTouchMove={cancelBubbleLongPressOnMove}
                  onTouchEnd={cancelBubbleLongPress}
                  onTouchCancel={cancelBubbleLongPress}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    triggerLightHaptic();
                    setSelectedMessage(msg);
                  }}
                >
                  {sharedOver ? (
                    <button
                      type="button"
                      className="dm-over-share-card"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerLightHaptic();
                        onOpenSharedOver?.(sharedOver.id);
                      }}
                    >
                      <div className="dm-over-share-thumb-wrap">
                        {sharedOver.thumbnailUrl ? (
                          <img
                            src={sharedOver.thumbnailUrl}
                            alt={sharedOver.caption || 'Shared Over'}
                            className="dm-over-share-thumb"
                            loading="lazy"
                          />
                        ) : (
                          <div className="dm-over-share-fallback" />
                        )}
                        <span className="dm-over-share-play">▶ Over</span>
                      </div>
                      <div className="dm-over-share-meta">
                        <strong>@{sharedOver.username}</strong>
                        <span>{sharedOver.caption || 'Tap to watch Over'}</span>
                      </div>
                    </button>
                  ) : (
                    <span className="chat-bubble-text">{msg.text}</span>
                  )}
                  <span className="chat-bubble-time">
                    {msg.failed ? 'Not sent · Tap to retry' : msg.time}
                    {msg.from === 'me' && !msg.failed && (
                      <span
                        className={`chat-bubble-tick ${
                          peerSeenAt &&
                          (!msg.createdAt || Date.parse(msg.createdAt) <= peerSeenAt)
                            ? 'is-seen'
                            : msg.pending
                              ? 'is-pending'
                              : 'is-sent'
                        }`}
                        aria-hidden="true"
                      >
                        {msg.pending ? ' ✓' : ' ✓✓'}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {showJumpToBottom && (
            <button
              type="button"
              className="chat-scroll-bottom-btn"
              onClick={() => {
                triggerLightHaptic();
                scrollToLatestBottom();
              }}
              aria-label="Scroll to latest messages"
            >
              {unreadWhileScrolledUp > 0 && (
                <span className="chat-scroll-unread-count">{unreadWhileScrolledUp}</span>
              )}
              <ChevronDownIcon />
            </button>
          )}
        </div>

        {/* Bottom Dark Composer Dock */}
        <form className="chat-thread-composer" onSubmit={handleSendMessage}>
          <div className="chat-composer-pill">
            <input
              type="text"
              className="chat-thread-input"
              placeholder="Your Message..."
              value={draft}
              onChange={(e) => {
                const nextVal = e.target.value;
                setDraft(nextVal);
                if (currentUserId && isUuid(activeThread.id)) {
                  const pairTopic = canonicalChatTopic(currentUserId, activeThread.id);
                  const nowMs = Date.now();
                  if (pairTopic && (nowMs - lastTypingEmitRef.current > 1400 || !nextVal.trim())) {
                    lastTypingEmitRef.current = nowMs;
                    broadcastRealtimeEvent(pairTopic, 'typing', {
                      senderId: currentUserId,
                      isTyping: Boolean(nextVal.trim()),
                    });
                  }
                }
              }}
            />
            <button
              type="submit"
              className={`chat-send-btn ${draft.trim() ? 'ready' : ''} ${
                isLaunching ? 'is-launching' : ''
              }`}
              aria-label="Send message"
            >
              <span className="chat-send-icon-wrap">
                <PaperPlaneIcon />
              </span>
            </button>
          </div>
        </form>

        {notice && (
          <div className="feed-toast" role="status">
            {notice}
          </div>
        )}

        {selectedMessage && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 80,
              background: 'rgba(2, 6, 23, 0.72)',
              backdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '16px 14px max(env(safe-area-inset-bottom, 0px), 20px)',
            }}
            onClick={() => !deletingMsgId && setSelectedMessage(null)}
            role="presentation"
          >
            <div
              style={{
                width: '100%',
                maxWidth: 420,
                background: '#0f172a',
                border: '1px solid rgba(148, 163, 184, 0.22)',
                borderRadius: 20,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                boxShadow: '0 20px 44px rgba(0, 0, 0, 0.65)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  fontSize: 12.5,
                  color: 'rgba(226, 232, 240, 0.75)',
                  padding: '6px 10px 8px',
                  borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {selectedMessage.text}
              </div>

              <button
                type="button"
                style={{
                  width: '100%',
                  height: 44,
                  borderRadius: 12,
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  background: 'rgba(30, 41, 59, 0.85)',
                  color: '#f8fafc',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(selectedMessage.text || '');
                    showToast('Copied');
                  } catch {
                    showToast('Could not copy');
                  }
                  setSelectedMessage(null);
                }}
              >
                Copy Message
              </button>

              <button
                type="button"
                disabled={Boolean(deletingMsgId)}
                style={{
                  width: '100%',
                  height: 44,
                  borderRadius: 12,
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  background: 'rgba(220, 38, 38, 0.18)',
                  color: '#fca5a5',
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
                onClick={() => handleDeleteMessage(selectedMessage)}
              >
                {deletingMsgId
                  ? 'Deleting...'
                  : selectedMessage.from === 'me' && !selectedMessage.failed
                    ? 'Delete Message'
                    : 'Delete from Chat'}
              </button>

              <button
                type="button"
                disabled={Boolean(deletingMsgId)}
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: 'none',
                  background: 'rgba(15, 23, 42, 0.9)',
                  color: '#94a3b8',
                  fontSize: 13.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
                onClick={() => setSelectedMessage(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const CHAT_PULL_THRESHOLD = 58;
  const triggerInboxRefresh = async () => {
    if (refreshingInbox) return;
    setRefreshingInbox(true);
    setInboxPullDistance(54);
    try {
      await Promise.all([
        refreshThreads({ force: true }),
        new Promise((r) => setTimeout(r, 380)),
      ]);
    } finally {
      setRefreshingInbox(false);
      setInboxPullDistance(0);
    }
  };

  return (
    <section className="chat-screen" aria-label="Chats">
      <div
        ref={inboxScrollRef}
        className="chat-scroll"
        onTouchStart={(e) => {
          const scroller = inboxScrollRef.current;
          if (!scroller || scroller.scrollTop > 2 || refreshingInbox) {
            inboxPullStartYRef.current = null;
            return;
          }
          if (e.touches?.[0]) {
            inboxPullStartYRef.current = e.touches[0].clientY;
            inboxPullHapticRef.current = false;
          }
        }}
        onTouchMove={(e) => {
          if (inboxPullStartYRef.current === null || refreshingInbox) return;
          const scroller = inboxScrollRef.current;
          if (!scroller || scroller.scrollTop > 2) {
            inboxPullStartYRef.current = null;
            setInboxPullDistance(0);
            return;
          }
          const dy = (e.touches?.[0]?.clientY || 0) - inboxPullStartYRef.current;
          if (dy <= 0) {
            setInboxPullDistance(0);
            return;
          }
          const damped = Math.min(82, Math.round(dy * 0.45));
          setInboxPullDistance(damped);
          if (damped >= CHAT_PULL_THRESHOLD && !inboxPullHapticRef.current) {
            inboxPullHapticRef.current = true;
            triggerLightHaptic();
          }
        }}
        onTouchEnd={() => {
          if (inboxPullStartYRef.current === null) return;
          inboxPullStartYRef.current = null;
          if (inboxPullDistance >= CHAT_PULL_THRESHOLD) {
            triggerInboxRefresh();
          } else {
            setInboxPullDistance(0);
          }
        }}
        onTouchCancel={() => {
          inboxPullStartYRef.current = null;
          setInboxPullDistance(0);
        }}
      >
        {(inboxPullDistance > 0 || refreshingInbox) && (
          <div className="chat-ptr-pill" role="status">
            {refreshingInbox ? 'Refreshing chats...' : inboxPullDistance >= CHAT_PULL_THRESHOLD ? 'Release to refresh' : 'Pull to refresh'}
          </div>
        )}
        {/* Top Warm Amber-Orange Card */}
        <div
          className="chat-hero-card"
          style={inboxPullDistance > 0 ? { transform: `translateY(${Math.round(inboxPullDistance * 0.45)}px)` } : undefined}
        >
          <div className="chat-search-row">
            <label className="chat-search-pill" aria-label="Search chats">
              <ChatSearchIcon />
              <input
                type="search"
                className="chat-search-input"
                placeholder="Search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="chat-search-clear"
                  onClick={(e) => {
                    e.preventDefault();
                    triggerLightHaptic();
                    setQuery('');
                  }}
                  aria-label="Clear chat search"
                >
                  ✕
                </button>
              )}
            </label>

            {onOpenCallsHistory && (
              <button
                type="button"
                className="chat-calls-history-btn"
                onClick={() => {
                  triggerLightHaptic();
                  onOpenCallsHistory();
                }}
                aria-label="Open call history"
                title="Call history"
              >
                <PhoneIcon />
              </button>
            )}

            <button
              type="button"
              className={`chat-collapse-btn ${storiesOpen ? '' : 'rotated'}`}
              onClick={() => {
                triggerLightHaptic();
                setStoriesOpen((prev) => !prev);
              }}
              aria-label="Toggle quick contacts"
              aria-expanded={storiesOpen}
            >
              <ChevronDownIcon />
            </button>
          </div>

          <h1 className="chat-hero-title">
            <span className="chat-hero-gold">Let&apos;s Stay</span>
            <br />
            Connected
          </h1>

          {storiesOpen && (
            <div className="chat-contacts-row" aria-label="Quick contacts">
              <button
                type="button"
                className="chat-contact-item"
                onClick={() => {
                  triggerLightHaptic();
                  onSelectTab('search');
                }}
              >
                <span className="chat-add-circle">
                  <span className="chat-add-dashed">+</span>
                </span>
                <span className="chat-contact-name">Find</span>
              </button>

              {chats.slice(0, 4).map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="chat-contact-item"
                  onClick={() => {
                    triggerLightHaptic();
                    onOpenThread(person.id);
                  }}
                >
                  <FramedCircleAvatar
                    src={person.avatar}
                    alt={person.shortName}
                    frameId={person.equippedFrameId || ''}
                    size={56}
                    imgClassName="chat-contact-avatar"
                    compact
                  />
                  <span className="chat-contact-name">{person.shortName}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Conversation List */}
        <div className="chat-list" role="list">
          {loadingThreads && chats.length === 0 ? (
            <div className="profile-empty-state">
              <p className="profile-empty-sub">Loading your conversations...</p>
            </div>
          ) : filteredChats.length === 0 ? (
            <div className="profile-empty-state">
              <span className="profile-empty-title">
                {query.trim() ? 'No matching chats' : 'No messages yet'}
              </span>
              <p className="profile-empty-sub">
                {query.trim()
                  ? 'Try searching another name.'
                  : 'Find founders or creators in Search and tap Message to start a live conversation.'}
              </p>
              {!query.trim() && (
                <button
                  type="button"
                  className="profile-empty-cta"
                  onClick={() => {
                    triggerLightHaptic();
                    onSelectTab('search');
                  }}
                >
                  Find people
                </button>
              )}
            </div>
          ) : (
            filteredChats.map((chat) => {
              const hasUnread = Number(chat.unreadCount || 0) > 0;
              const previewText =
                chat.lastSenderId && chat.lastSenderId === currentUserId && chat.preview
                  ? `You: ${chat.preview}`
                  : chat.preview;
              return (
                <button
                  key={chat.id}
                  type="button"
                  role="listitem"
                  className={`chat-row ${hasUnread ? 'is-unread' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    if (hasUnread) {
                      setChats((prev) =>
                        prev.map((c) => (c.id === chat.id ? { ...c, unreadCount: 0 } : c))
                      );
                    }
                    onOpenThread(chat.id);
                  }}
                >
                  <FramedCircleAvatar
                    src={chat.avatar}
                    alt={chat.name}
                    frameId={chat.equippedFrameId || ''}
                    size={48}
                    imgClassName="chat-row-avatar"
                    compact
                  />
                  <div className="chat-row-body">
                    <div className="chat-row-top">
                      <span className="chat-row-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span>{chat.name}</span>
                        <VerifiedTickBadge tickId={chat.equippedTickId || ''} size={14} />
                      </span>
                      <span className="chat-row-time">{chat.time}</span>
                    </div>
                    <div className="chat-row-bottom">
                      <p className="chat-row-preview">{previewText}</p>
                      {hasUnread && (
                        <span className="chat-unread-badge">
                          {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Floating Solid Black Pill Bottom Nav */}
      <BottomNav
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        dark
        floating
      />

      {notice && (
        <div className="feed-toast" role="status">
          {notice}
        </div>
      )}
    </section>
  );
}
