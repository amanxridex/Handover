import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatDiamondCount, ROOM_STICKERS, STICKER_PACKS } from '../data/roomStickers';
import { triggerLightHaptic } from '../utils/nativeBridge';

const QUICK_REACTIONS = ['👏', '🔥', '❤️', '🙌', '🎉', '😂', '😍', '💯'];
const RECENT_EMOJIS_KEY = 'handover_recent_room_emojis_v1';

const GROUP_SHORT_LABELS = {
  'Smileys & Emotion': 'Smileys',
  'People & Body': 'People',
  'Animals & Nature': 'Nature',
  'Food & Drink': 'Food',
  'Travel & Places': 'Places',
  Activities: 'Activity',
  Objects: 'Objects',
  Symbols: 'Symbols',
  Flags: 'Flags',
};

let cachedEmojiGroups = null;

function readRecentEmojis() {
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJIS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.slice(0, 16) : [];
  } catch {
    return [];
  }
}

function saveRecentEmoji(emoji) {
  if (!emoji) return [];
  const next = [emoji, ...readRecentEmojis().filter((e) => e !== emoji)].slice(0, 16);
  try {
    window.localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

export default function RoomEmojiDrawer({
  open,
  myDiamonds = 10000,
  initialGroup = null,
  onClose,
  onSelectEmoji,
  onSelectSticker,
}) {
  const [groups, setGroups] = useState(() => cachedEmojiGroups || []);
  const [loading, setLoading] = useState(() => !cachedEmojiGroups);
  const [query, setQuery] = useState('');
  const [activeGroup, setActiveGroup] = useState(initialGroup || 'All');
  const [activeStickerPack, setActiveStickerPack] = useState('romance');
  const [recentEmojis, setRecentEmojis] = useState(() => readRecentEmojis());
  const [, setCatalogVersion] = useState(0);
  const dragStartYRef = useRef(null);

  useEffect(() => {
    const onCat = () => setCatalogVersion((v) => v + 1);
    window.addEventListener('handover-economy-catalog-updated', onCat);
    return () => window.removeEventListener('handover-economy-catalog-updated', onCat);
  }, []);

  useEffect(() => {
    if (open && initialGroup) {
      setActiveGroup(initialGroup);
    }
  }, [open, initialGroup]);

  useEffect(() => {
    if (!open || cachedEmojiGroups) return;
    let active = true;
    setLoading(true);
    import('unicode-emoji-json/data-by-group.json')
      .then((mod) => {
        const list = Array.isArray(mod?.default)
          ? mod.default
          : Array.isArray(mod)
            ? mod
            : [];
        cachedEmojiGroups = list;
        if (active) {
          setGroups(list);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base =
      activeGroup === 'All'
        ? groups
        : groups.filter((g) => g.name === activeGroup);
    if (!q) return base;
    return base
      .map((g) => ({
        ...g,
        emojis: (g.emojis || []).filter(
          (item) =>
            item.emoji === q ||
            item.name?.toLowerCase().includes(q) ||
            item.slug?.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.emojis.length > 0);
  }, [groups, activeGroup, query]);

  if (!open) return null;

  const pickEmoji = (emojiChar) => {
    if (!emojiChar) return;
    triggerLightHaptic();
    setRecentEmojis(saveRecentEmoji(emojiChar));
    onSelectEmoji?.(emojiChar);
  };

  return (
    <div
      className="cr-chat-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="cr-emoji-sheet"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          const touch = e.touches?.[0];
          const target = e.target;
          if (!touch) return;
          if (target?.closest?.('.cr-emoji-scroll') && target.closest('.cr-emoji-scroll').scrollTop > 4) {
            dragStartYRef.current = null;
            return;
          }
          dragStartYRef.current = touch.clientY;
        }}
        onTouchMove={(e) => {
          if (dragStartYRef.current === null) return;
          const touch = e.touches?.[0];
          if (!touch) return;
          if (touch.clientY - dragStartYRef.current > 56) {
            dragStartYRef.current = null;
            onClose?.();
          }
        }}
        onTouchEnd={() => {
          dragStartYRef.current = null;
        }}
      >
        <div className="sheet-handle" />
        <div className="cr-chat-header">
          <span>{activeGroup === 'Stickers' ? 'Room Stickers' : 'All Emojis'}</span>
          <div className="cr-emoji-head-right">
            <span className="ppd-diamond-balance-pill" title="Your diamond balance">
              💎 {formatDiamondCount(myDiamonds)}
            </span>
            <button type="button" className="cr-chat-close" onClick={onClose}>
              Done
            </button>
          </div>
        </div>

        <input
          type="search"
          className="cr-emoji-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search emojis (e.g. fire, heart, clap)..."
          aria-label="Search emojis"
        />

        <div className="cr-emoji-cats" role="tablist" aria-label="Emoji categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeGroup === 'Stickers'}
            className={`cr-emoji-cat-pill ${activeGroup === 'Stickers' ? 'active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setActiveGroup('Stickers');
            }}
          >
            Stickers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeGroup === 'All'}
            className={`cr-emoji-cat-pill ${activeGroup === 'All' ? 'active' : ''}`}
            onClick={() => {
              triggerLightHaptic();
              setActiveGroup('All');
            }}
          >
            All
          </button>
          {groups.map((g) => (
            <button
              key={g.name}
              type="button"
              role="tab"
              aria-selected={activeGroup === g.name}
              className={`cr-emoji-cat-pill ${activeGroup === g.name ? 'active' : ''}`}
              onClick={() => {
                triggerLightHaptic();
                setActiveGroup(g.name);
              }}
            >
              {GROUP_SHORT_LABELS[g.name] || g.name}
            </button>
          ))}
        </div>

        <div className="cr-emoji-scroll">
          {activeGroup === 'Stickers' ? (
            <div className="cr-emoji-section">
              <div className="ppd-sticker-packs" role="tablist" aria-label="Sticker packs">
                {STICKER_PACKS.map((pk) => (
                  <button
                    key={pk.id}
                    type="button"
                    role="tab"
                    aria-selected={activeStickerPack === pk.id}
                    className={`ppd-pack-pill ${activeStickerPack === pk.id ? 'is-active' : ''}`}
                    onClick={() => {
                      triggerLightHaptic();
                      setActiveStickerPack(pk.id);
                    }}
                  >
                    <span>{pk.badge}</span>
                    <span>{pk.label}</span>
                  </button>
                ))}
              </div>
              <div className="cr-emoji-section-title">
                {STICKER_PACKS.find((p) => p.id === activeStickerPack)?.label || 'Stickers'} · Tap to Send
              </div>
              <div className="ppd-sticker-grid cr-emoji-sticker-grid">
                {ROOM_STICKERS.filter((s) => {
                  const q = query.trim().toLowerCase();
                  if (q) {
                    return (
                      s.label.toLowerCase().includes(q) ||
                      s.id.includes(q) ||
                      s.pack.includes(q)
                    );
                  }
                  return activeStickerPack === 'all' || s.pack === activeStickerPack;
                }).map((sticker) => {
                  const canAfford = myDiamonds >= sticker.cost;
                  return (
                    <button
                      key={`st-${sticker.id}`}
                      type="button"
                      className={`ppd-sticker-btn ${sticker.tier ? `is-${sticker.tier}` : ''} ${sticker.isBigGift ? 'is-big-gift' : ''} ${canAfford ? '' : 'is-unaffordable'}`}
                      onClick={() => {
                        triggerLightHaptic();
                        if (onSelectSticker) onSelectSticker(sticker);
                        else onSelectEmoji?.(sticker.emoji);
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
          ) : (
            <>
              {!query.trim() && activeGroup === 'All' && (
                <div className="cr-emoji-section">
                  <div className="cr-emoji-section-title">
                    {recentEmojis.length > 0 ? 'Recent & Quick Reactions' : 'Quick Reactions'}
                  </div>
                  <div className="cr-emoji-grid">
                    {[...new Set([...recentEmojis, ...QUICK_REACTIONS])].map((em) => (
                      <button
                        key={`q-${em}`}
                        type="button"
                        className="cr-emoji-cell"
                        onClick={() => pickEmoji(em)}
                        aria-label={`React ${em}`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {loading ? (
                <p className="cr-chat-empty">Loading emoji pack...</p>
              ) : filteredGroups.length === 0 ? (
                <p className="cr-chat-empty">No emojis matching "{query}"</p>
              ) : (
                filteredGroups.map((group) => (
                  <div key={group.name} className="cr-emoji-section">
                    <div className="cr-emoji-section-title">{group.name}</div>
                    <div className="cr-emoji-grid">
                      {(group.emojis || []).map((item) => (
                        <button
                          key={`${group.name}-${item.slug || item.emoji}`}
                          type="button"
                          className="cr-emoji-cell"
                          title={item.name}
                          onClick={() => pickEmoji(item.emoji)}
                          aria-label={item.name || item.emoji}
                        >
                          {item.emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
