import React, { useCallback, useEffect, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import { fetchVoiceCallHistory } from '../services/callEngine';
import { triggerLightHaptic } from '../utils/nativeBridge';
import { BackChevronIcon, CallDirectionIcon, PhoneIcon } from './Icons';

function formatCallDuration(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatCallDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function describeCallOutcome(item) {
  if (item.outcome === 'completed') {
    return `${item.direction === 'outgoing' ? 'Outgoing' : 'Incoming'} · ${formatCallDuration(
      item.durationSeconds
    )}`;
  }
  if (item.outcome === 'missed') {
    return item.direction === 'outgoing' ? 'No answer' : 'Missed voice call';
  }
  if (item.outcome === 'declined') return 'Declined';
  if (item.outcome === 'cancelled') return 'Cancelled';
  if (item.outcome === 'busy') return 'User busy';
  return 'Call failed';
}

const PAGE_SIZE = 25;

export default function CallsHistoryScreen({ onBack, onCallPeer, onOpenThread }) {
  const [filter, setFilter] = useState('all'); // all | missed
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const loadPage = useCallback(
    async (offset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const rows = await fetchVoiceCallHistory({
          filter,
          limit: PAGE_SIZE,
          offset,
        });
        setHasMore(rows.length === PAGE_SIZE);
        setItems((prev) => (append ? [...prev, ...rows] : rows));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [filter]
  );

  useEffect(() => {
    loadPage(0, false);
  }, [loadPage]);

  return (
    <section className="calls-history-screen screen-stage-view is-push" aria-label="Voice Call History">
      <div className="chat-thread-surface">
        <header className="chat-thread-header">
          <div className="chat-thread-left">
            <button
              type="button"
              className="chat-thread-back"
              onClick={() => {
                triggerLightHaptic();
                onBack();
              }}
              aria-label="Back to chats"
            >
              <BackChevronIcon />
            </button>
            <div className="chat-thread-title">
              <span className="chat-thread-first">Calls</span>
            </div>
          </div>

          <div className="calls-filter-pills" role="tablist" aria-label="Filter call history">
            {['all', 'missed'].map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                className={`calls-filter-pill ${filter === tab ? 'is-active' : ''}`}
                onClick={() => {
                  triggerLightHaptic();
                  setFilter(tab);
                }}
              >
                {tab === 'all' ? 'All' : 'Missed'}
              </button>
            ))}
          </div>
        </header>

        <div className="calls-history-list" role="list">
          {loading ? (
            <div className="profile-empty-state" style={{ marginTop: 40 }}>
              <span className="profile-empty-title" style={{ color: '#fff' }}>
                Loading call history...
              </span>
            </div>
          ) : items.length === 0 ? (
            <div className="profile-empty-state" style={{ marginTop: 48 }}>
              <span className="profile-empty-title" style={{ color: '#fff' }}>
                {filter === 'missed' ? 'No missed calls' : 'No voice calls yet'}
              </span>
              <p className="profile-empty-sub" style={{ color: 'rgba(255,255,255,0.82)' }}>
                Tap the phone icon inside any personal chat to start a private Handover voice call.
              </p>
            </div>
          ) : (
            <>
              {items.map((item) => {
                const isMissed =
                  item.outcome === 'missed' || item.outcome === 'busy' || item.outcome === 'failed';
                return (
                  <div key={item.id} className="calls-history-row" role="listitem">
                    <button
                      type="button"
                      className="calls-history-main"
                      onClick={() => {
                        triggerLightHaptic();
                        onOpenThread?.(item.peerId, {
                          id: item.peerId,
                          fullName: item.peerName,
                          username: item.peerUsername,
                          avatar: item.peerAvatar,
                        });
                      }}
                    >
                      <img
                        src={item.peerAvatar || avatarDefault}
                        alt={item.peerName}
                        className="calls-history-avatar"
                      />
                      <div className="calls-history-meta">
                        <span className={`calls-history-name ${isMissed ? 'is-missed' : ''}`}>
                          {item.peerName}
                        </span>
                        <span className="calls-history-sub">
                          <CallDirectionIcon direction={item.direction} outcome={item.outcome} />
                          <span>{describeCallOutcome(item)}</span>
                          <span>· {formatCallDate(item.createdAt)}</span>
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      className="calls-callback-btn"
                      onClick={() => {
                        triggerLightHaptic();
                        onCallPeer?.({
                          id: item.peerId,
                          name: item.peerName,
                          username: item.peerUsername,
                          avatar: item.peerAvatar,
                        });
                      }}
                      aria-label={`Call ${item.peerName} back`}
                    >
                      <PhoneIcon />
                    </button>
                  </div>
                );
              })}

              {hasMore && (
                <button
                  type="button"
                  className="calls-load-more-btn"
                  disabled={loadingMore}
                  onClick={() => loadPage(items.length, true)}
                >
                  {loadingMore ? 'Loading...' : 'Load older calls'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
