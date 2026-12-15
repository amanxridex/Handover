import React, { useMemo, useState } from 'react';
import BottomNav from './BottomNav';
import { triggerLightHaptic } from '../utils/nativeBridge';
import avatarDefault from '../assets/avatar-default.jpg';
import avatarJacob from '../assets/avatar-jacob.jpg';
import chatAlice from '../assets/chat-alice.jpg';
import chatBella from '../assets/chat-bella.jpg';
import chatCharlie from '../assets/chat-charlie.jpg';
import chatDavid from '../assets/chat-david.jpg';

const INITIAL_STORIES = [
  { id: 'st-test-1', name: 'TEST 1', avatar: chatDavid },
  { id: 'st-test-2', name: 'TEST 2', avatar: chatBella },
  { id: 'st-test-3', name: 'TEST 3', avatar: chatAlice },
  { id: 'st-test-4', name: 'TEST 4', avatar: chatCharlie },
  { id: 'st-test-5', name: 'TEST 5', avatar: avatarJacob },
];

const INITIAL_ROOMS = [
  {
    id: 'room-test-1',
    name: 'TEST 1',
    avatar: chatDavid,
    online: true,
    preview: "Pulsepoint, we're building the...",
    time: '1:04pm',
    unread: 1,
    messages: [
      { id: 'm1', sender: 'Colleen', text: 'Welcome to TEST 1! Top Hosts are live.', time: '1:04pm', me: false },
    ],
  },
  {
    id: 'room-test-2',
    name: 'TEST 2',
    avatar: chatBella,
    online: false,
    preview: 'We are going to offer you 25...',
    time: '12:33pm',
    unread: 0,
    messages: [
      { id: 'm2', sender: 'Gladys', text: 'Welcome to TEST 2 room.', time: '12:33pm', me: false },
    ],
  },
  {
    id: 'room-test-3',
    name: 'TEST 3',
    avatar: chatAlice,
    online: true,
    preview: 'Understood, I will contact you...',
    time: '12:09 PM',
    unread: 3,
    messages: [
      { id: 'm3', sender: 'Victoria', text: 'TEST 3 is open for discussion.', time: '12:09 PM', me: false },
    ],
  },
  {
    id: 'room-test-4',
    name: 'TEST 4',
    avatar: chatCharlie,
    online: true,
    preview: 'Yes, we are based in Singapor...',
    time: '1:04 PM',
    unread: 1,
    messages: [
      { id: 'm4', sender: 'Harley', text: 'Joined TEST 4 audio room.', time: '1:04 PM', me: false },
    ],
  },
  {
    id: 'room-test-5',
    name: 'TEST 5',
    avatar: avatarJacob,
    online: true,
    preview: 'Looking forward to having you...',
    time: '11:48 AM',
    unread: 0,
    messages: [
      { id: 'm5', sender: 'Shawn', text: 'TEST 5 live session.', time: '11:48 AM', me: false },
    ],
  },
];

const ROOM_PARTICIPANTS = [
  { id: 'p1', name: 'Madyson', avatar: chatAlice, handRaised: false },
  { id: 'p2', name: 'Madelynn', avatar: chatBella, handRaised: false },
  { id: 'p3', name: 'Harley', avatar: chatCharlie, handRaised: false },
  { id: 'p4', name: 'Ronald', avatar: avatarJacob, handRaised: false },
  { id: 'p5', name: 'Victoria', avatar: chatAlice, handRaised: true },
  { id: 'p6', name: 'Shawn', avatar: chatDavid, handRaised: false },
];

export default function RoomsScreen({
  currentUser,
  tabs,
  activeTab,
  onSelectTab,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [rooms, setRooms] = useState(INITIAL_ROOMS);
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [draft, setDraft] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomTopic, setRoomTopic] = useState('');
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [liked, setLiked] = useState(false);
  const [roomChatOpen, setRoomChatOpen] = useState(false);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.preview.toLowerCase().includes(q)
    );
  }, [rooms, searchQuery]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  const openRoom = (room) => {
    triggerLightHaptic();
    setActiveRoomId(room.id);
    if (room.unread > 0) {
      setRooms((prev) =>
        prev.map((item) =>
          item.id === room.id ? { ...item, unread: 0 } : item
        )
      );
    }
  };

  const sendMessage = (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeRoom) return;
    triggerLightHaptic();
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    setRooms((prev) =>
      prev.map((item) =>
        item.id === activeRoom.id
          ? {
              ...item,
              preview: text,
              time: nowLabel,
              messages: [
                ...item.messages,
                { id: `m-${Date.now()}`, sender: 'You', text, time: nowLabel, me: true },
              ],
            }
          : item
      )
    );
    setDraft('');
  };

  const handleCreateRoom = (e) => {
    e.preventDefault();
    const name = roomName.trim();
    if (!name) return;
    triggerLightHaptic();
    const topic = roomTopic.trim() || 'Room created — say hello!';
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    const newRoom = {
      id: `room-${Date.now()}`,
      name,
      avatar: currentUser?.avatar || avatarDefault,
      online: true,
      preview: topic,
      time: nowLabel,
      unread: 0,
      messages: [
        { id: `m-${Date.now()}`, sender: 'You', text: topic, time: nowLabel, me: true },
      ],
    };
    setRooms((prev) => [newRoom, ...prev]);
    setRoomName('');
    setRoomTopic('');
    setCreateOpen(false);
    setActiveRoomId(newRoom.id);
  };

  if (activeRoom) {
    const handCount = 2 + (handRaised ? 1 : 0);
    const likeCount = 13 + (liked ? 1 : 0);
    const chatCount = 82 + (activeRoom.messages?.length || 1);

    return (
      <div className="cr-screen">
        {/* Top Bar */}
        <header className="cr-topbar">
          <button
            type="button"
            className="cr-title-btn"
            onClick={() => {
              triggerLightHaptic();
              setRoomChatOpen(false);
              setActiveRoomId(null);
            }}
            aria-label="Back to Your Rooms"
          >
            <span className="cr-title-script">Chat</span>
            <span className="cr-title-sans">Room</span>
          </button>

          <div className="cr-top-actions">
            <button
              type="button"
              className="cr-top-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setActiveRoomId(null);
                setCreateOpen(true);
              }}
              aria-label="Create new room"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5V19M5 12H19" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <button
              type="button"
              className="cr-top-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setActiveRoomId(null);
              }}
              aria-label="Search rooms"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" stroke="#FFFFFF" strokeWidth="1.9" />
                <path d="M16 16L20 20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </header>

        <div className="cr-scroll">
          <div className="cr-section-title">Top Hosts</div>

          {/* 2 Top Host Cards */}
          <div className="cr-hosts-grid">
            <div className="cr-host-card">
              <img src={chatAlice} alt="Colleen" className="cr-host-img" />
              <div className="cr-host-gradient" aria-hidden="true" />
              <div className="cr-host-footer">
                <span className="cr-host-name">Colleen</span>
                <span className="cr-wave-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>

            <div className="cr-host-card">
              <img src={chatBella} alt="Gladys" className="cr-host-img" />
              <span className="cr-host-mute-badge" aria-label="Muted">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9 5V11C9 12.66 10.34 14 12 14C13.66 14 15 12.66 15 11V5C15 3.34 13.66 2 12 2C10.34 2 9 3.34 9 5Z" stroke="#FFFFFF" strokeWidth="1.9" />
                  <path d="M5 11C5 14.87 8.13 18 12 18C15.87 18 19 14.87 19 11M12 18V22M4 4L20 20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
              </span>
              <div className="cr-host-gradient" aria-hidden="true" />
              <div className="cr-host-footer">
                <span className="cr-host-name">Gladys</span>
              </div>
            </div>
          </div>

          {/* 3x2 Participants Grid */}
          <div className="cr-members-grid">
            {ROOM_PARTICIPANTS.map((person) => (
              <div key={person.id} className="cr-member-item">
                <div className="cr-member-avatar-wrap">
                  <img
                    src={person.avatar}
                    alt={person.name}
                    className="cr-member-avatar"
                  />
                  {person.handRaised && (
                    <span className="cr-hand-badge" aria-label="Hand raised">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M12 3V13M8.5 5.5V13M15.5 6V13M5.5 10.5V14.5C5.5 18.09 8.41 21 12 21C15.59 21 18.5 18.09 18.5 14.5V9"
                          stroke="#FFFFFF"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                        />
                      </svg>
                    </span>
                  )}
                </div>
                <span className="cr-member-name">{person.name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom 5-Icon Controls Row */}
        <div className="cr-controls-row">
          <button
            type="button"
            className="cr-ctrl-btn"
            onClick={() => triggerLightHaptic()}
            aria-label="Switch audio"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M17 2L21 6L17 10M3 11V9C3 7.34 4.34 6 6 6H21M7 22L3 18L7 14M21 13V15C21 16.66 19.66 18 18 18H3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          <button
            type="button"
            className={`cr-ctrl-btn ${camOff ? 'is-off' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setCamOff((v) => !v);
            }}
            aria-label="Toggle camera"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="3" y="6.5" width="13" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M16 10.5L21 7.5V16.5L16 13.5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
            </svg>
          </button>

          <button
            type="button"
            className={`cr-ctrl-btn ${micMuted ? 'is-off' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setMicMuted((v) => !v);
            }}
            aria-label="Toggle microphone"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.7" />
              <path d="M5.5 11C5.5 14.59 8.41 17.5 12 17.5C15.59 17.5 18.5 14.59 18.5 11M12 17.5V21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          <button
            type="button"
            className="cr-ctrl-btn"
            onClick={() => triggerLightHaptic()}
            aria-label="Invite to room"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="9.5" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="1.7" />
              <path d="M3.5 19C4.4 15.8 6.8 14.2 9.5 14.2C12.2 14.2 14.6 15.8 15.5 19M18.5 9V15M15.5 12H21.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>

          <button
            type="button"
            className="cr-ctrl-btn"
            onClick={() => {
              triggerLightHaptic();
              setRoomChatOpen(false);
              setActiveRoomId(null);
            }}
            aria-label="Leave room"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="1.7" />
              <path d="M12 8V16M12 16L9 13M12 16L15 13" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        {/* Bottom 4 Pill Stats Row */}
        <div className="cr-pills-row">
          <button
            type="button"
            className="cr-stat-pill is-accent"
            onClick={() => triggerLightHaptic()}
          >
            <img
              src={currentUser?.avatar || avatarDefault}
              alt="Listeners"
              className="cr-pill-avatar"
            />
            <span>83</span>
          </button>

          <button
            type="button"
            className="cr-stat-pill"
            onClick={() => {
              triggerLightHaptic();
              setRoomChatOpen((v) => !v);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4C7.3 4 3.5 7.2 3.5 11.2C3.5 13.1 4.3 14.8 5.6 16.1L4.8 19.2L8.4 17.8C9.5 18.2 10.7 18.4 12 18.4C16.7 18.4 20.5 15.2 20.5 11.2C20.5 7.2 16.7 4 12 4Z" stroke="#FFFFFF" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <span>{chatCount}</span>
          </button>

          <button
            type="button"
            className={`cr-stat-pill ${handRaised ? 'is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setHandRaised((v) => !v);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4V13M8.5 6.5V13M15.5 7V13M5.5 11V14.5C5.5 18.09 8.41 21 12 21C15.59 21 18.5 18.09 18.5 14.5V9.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span>{handCount}</span>
          </button>

          <button
            type="button"
            className={`cr-stat-pill ${liked ? 'is-active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setLiked((v) => !v);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M7 11V20H4V11H7ZM7 11L11.2 4.5C11.8 3.6 13.2 4 13.2 5.1V9.5H18.5C19.7 9.5 20.6 10.6 20.4 11.8L19.1 18.3C18.9 19.3 18 20 17 20H7" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{likeCount}</span>
          </button>
        </div>

        {/* Optional Live Room Chat Drawer */}
        {roomChatOpen && (
          <div
            className="cr-chat-backdrop"
            onClick={() => setRoomChatOpen(false)}
            role="presentation"
          >
            <div
              className="cr-chat-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-handle" />
              <div className="cr-chat-header">
                <span>{activeRoom.name} · Chat</span>
                <button
                  type="button"
                  className="cr-chat-close"
                  onClick={() => setRoomChatOpen(false)}
                >
                  Close
                </button>
              </div>
              <div className="cr-chat-messages">
                {activeRoom.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`cr-chat-bubble ${msg.me ? 'is-me' : ''}`}
                  >
                    <strong>{msg.sender}: </strong>
                    <span>{msg.text}</span>
                  </div>
                ))}
              </div>
              <form className="cr-chat-form" onSubmit={sendMessage}>
                <input
                  type="text"
                  className="cr-chat-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Message ${activeRoom.name}...`}
                />
                <button type="submit" className="cr-chat-send">
                  Send
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rooms-screen">
      <div className="rooms-scroll">
        {/* Top Header */}
        <header className="rooms-header">
          <div className="rooms-header-left">
            <img
              src={currentUser?.avatar || avatarDefault}
              alt={currentUser?.fullName || 'Your avatar'}
              className="rooms-user-avatar"
            />
            <div className="rooms-header-text">
              <span className="rooms-welcome">Welcome back</span>
              <h1 className="rooms-heading">Your Rooms</h1>
            </div>
          </div>
          <button
            type="button"
            className="rooms-bell-btn"
            onClick={() => {
              triggerLightHaptic();
              setCreateOpen(true);
            }}
            aria-label="Create room"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 5V19M5 12H19"
                stroke="#111827"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        {/* Search Pill */}
        <label className="rooms-search-pill" aria-label="Search rooms">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" stroke="#6B7280" strokeWidth="1.9" />
            <path d="M15.5 15.5L20 20" stroke="#6B7280" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            className="rooms-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search rooms"
          />
        </label>

        {/* Trending Rooms Row */}
        <section className="rooms-stories-section" aria-label="Trending Rooms">
          <h2 className="rooms-section-label">Trending Rooms</h2>
          <div className="rooms-stories-row">
            {INITIAL_STORIES.map((story) => (
              <button
                key={story.id}
                type="button"
                className="rooms-story-item"
                onClick={() => {
                  const match = rooms.find(
                    (r) => r.name.toLowerCase() === story.name.toLowerCase()
                  );
                  if (match) openRoom(match);
                }}
              >
                <span className="rooms-story-ring">
                  <img
                    src={story.avatar}
                    alt={story.name}
                    className="rooms-story-avatar"
                  />
                </span>
                <span className="rooms-story-name">{story.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Rooms List */}
        <section className="rooms-list" aria-label="Rooms list">
          {filteredRooms.map((room) => (
            <button
              key={room.id}
              type="button"
              className="rooms-row"
              onClick={() => openRoom(room)}
            >
              <div className="rooms-row-avatar-wrap">
                <img
                  src={room.avatar}
                  alt={room.name}
                  className="rooms-row-avatar"
                />
                {room.online && <span className="rooms-online-dot" aria-hidden="true" />}
              </div>

              <div className="rooms-row-body">
                <div className="rooms-row-name">{room.name}</div>
                <div className="rooms-row-preview">{room.preview}</div>
              </div>

              <div className="rooms-row-right">
                <span className="rooms-row-time">{room.time}</span>
                {room.unread > 0 && (
                  <span className="rooms-unread-badge">{room.unread}</span>
                )}
              </div>
            </button>
          ))}
        </section>
      </div>

      {createOpen && (
        <div
          className="rooms-create-backdrop"
          onClick={() => setCreateOpen(false)}
          role="presentation"
        >
          <form
            className="rooms-create-sheet"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateRoom}
          >
            <div className="sheet-handle" />
            <div className="rooms-create-header">
              <h2>Create Room</h2>
              <button
                type="button"
                className="rooms-create-cancel"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </button>
            </div>
            <label className="rooms-create-label">
              <span>Room name</span>
              <input
                type="text"
                className="rooms-create-input"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="e.g. Design Critique"
                autoFocus
              />
            </label>
            <label className="rooms-create-label">
              <span>Topic</span>
              <input
                type="text"
                className="rooms-create-input"
                value={roomTopic}
                onChange={(e) => setRoomTopic(e.target.value)}
                placeholder="What is this room about?"
              />
            </label>
            <button
              type="submit"
              className="rooms-create-submit"
              disabled={!roomName.trim()}
            >
              Create Room
            </button>
          </form>
        </div>
      )}

      <BottomNav
        tabs={tabs}
        activeTab={activeTab}
        onSelectTab={onSelectTab}
      />
    </div>
  );
}
