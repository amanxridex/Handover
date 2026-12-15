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
  { id: 'st-precious', name: 'Precious', avatar: chatAlice },
  { id: 'st-sofia', name: 'Sofia', avatar: chatBella },
  { id: 'st-daniel', name: 'Daniel', avatar: avatarJacob },
  { id: 'st-grace', name: 'Grace', avatar: chatCharlie },
  { id: 'st-john', name: 'John', avatar: chatDavid },
];

const INITIAL_ROOMS = [
  {
    id: 'room-john',
    name: 'John',
    avatar: chatDavid,
    online: true,
    preview: "Pulsepoint, we're building the...",
    time: '1:04pm',
    unread: 1,
    messages: [
      { id: 'm1', sender: 'John', text: "Pulsepoint, we're building the creator room right now.", time: '1:04pm', me: false },
    ],
  },
  {
    id: 'room-sofia',
    name: 'Sofia',
    avatar: chatBella,
    online: false,
    preview: 'We are going to offer you 25...',
    time: '12:33pm',
    unread: 0,
    messages: [
      { id: 'm2', sender: 'Sofia', text: 'We are going to offer you 25% rev share for the launch.', time: '12:33pm', me: false },
    ],
  },
  {
    id: 'room-precious',
    name: 'Precious',
    avatar: chatAlice,
    online: true,
    preview: 'Understood, I will contact you...',
    time: '12:09 PM',
    unread: 3,
    messages: [
      { id: 'm3', sender: 'Precious', text: 'Understood, I will contact you once the room is live.', time: '12:09 PM', me: false },
    ],
  },
  {
    id: 'room-grace',
    name: 'Grace',
    avatar: chatCharlie,
    online: true,
    preview: 'Yes, we are based in Singapor...',
    time: '1:04 PM',
    unread: 1,
    messages: [
      { id: 'm4', sender: 'Grace', text: 'Yes, we are based in Singapore and open to collabs.', time: '1:04 PM', me: false },
    ],
  },
  {
    id: 'room-daniel',
    name: 'Daniel',
    avatar: avatarJacob,
    online: true,
    preview: 'Looking forward to having you...',
    time: '11:48 AM',
    unread: 0,
    messages: [
      { id: 'm5', sender: 'Daniel', text: 'Looking forward to having you in the audio room!', time: '11:48 AM', me: false },
    ],
  },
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
    return (
      <div className="rooms-screen">
        <header className="rooms-detail-header">
          <button
            type="button"
            className="rooms-detail-back"
            onClick={() => {
              triggerLightHaptic();
              setActiveRoomId(null);
            }}
            aria-label="Back to Your Rooms"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M15 18L9 12L15 6"
                stroke="#111827"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <img
            src={activeRoom.avatar}
            alt={activeRoom.name}
            className="rooms-detail-avatar"
          />
          <div className="rooms-detail-meta">
            <div className="rooms-detail-name">{activeRoom.name}</div>
            <div className="rooms-detail-status">
              {activeRoom.online ? 'Active now' : 'Offline'}
            </div>
          </div>
        </header>

        <div className="rooms-detail-messages">
          {activeRoom.messages.map((msg) => (
            <div
              key={msg.id}
              className={`rooms-detail-bubble ${msg.me ? 'is-me' : ''}`}
            >
              <p>{msg.text}</p>
              <span>{msg.time}</span>
            </div>
          ))}
        </div>

        <form className="rooms-detail-composer" onSubmit={sendMessage}>
          <input
            type="text"
            className="rooms-detail-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Message ${activeRoom.name}...`}
          />
          <button type="submit" className="rooms-detail-send">
            Send
          </button>
        </form>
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
