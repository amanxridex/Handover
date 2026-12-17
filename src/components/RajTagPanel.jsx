import React, { useCallback, useEffect, useMemo, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import { TAG_CATEGORIES, TAGS_CATALOG } from '../data/tagsCatalog';

const ADMIN_ONLY_FRAMES = [
  {
    id: 'clockwork_support',
    name: 'Clockwork King',
    tier: 'OFFICIAL',
    tagline: 'OFFICIAL Voice Support · Admin Grant Only',
    svgUrl: '/frames/Clockwork-Support.svg',
  },
];

const ADMIN_TOKEN_STORAGE_KEY = 'handover_adminyash_token_v1';

function readStoredToken() {
  try {
    return window.sessionStorage?.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function storeToken(token) {
  try {
    if (token) window.sessionStorage?.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    else window.sessionStorage?.removeItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage error
  }
}

function formatExpiry(expiresAt) {
  if (!expiresAt) return 'Permanent';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const days = Math.floor(diffMs / (24 * 3600 * 1000));
  const hrs = Math.floor((diffMs % (24 * 3600 * 1000)) / (3600 * 1000));
  return days > 0 ? `${days}d ${hrs}h left` : `${Math.max(1, hrs)}h left`;
}

export default function RajTagPanel() {
  const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
  const [token, setToken] = useState(() => readStoredToken());
  const [authed, setAuthed] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [userQuery, setUserQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);

  const [tagFilter, setTagFilter] = useState('official'); // official | all | auto | <Category>
  const [tagSearch, setTagSearch] = useState('');
  const [grantDays, setGrantDays] = useState('permanent'); // 7 | 30 | permanent
  const [busyTagId, setBusyTagId] = useState('');
  const [toast, setToast] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  };

  const authHeaders = useCallback(
    () => (token ? { 'x-admin-token': token } : {}),
    [token]
  );

  useEffect(() => {
    let active = true;
    fetch('/api/adminyash/session', {
      credentials: 'same-origin',
      headers: authHeaders(),
    })
      .then((r) => {
        if (!active) return;
        setAuthed(r.ok);
        setCheckingAuth(false);
      })
      .catch(() => {
        if (active) setCheckingAuth(false);
      });
    return () => {
      active = false;
    };
  }, [authHeaders]);

  const searchUsers = useCallback(
    async (q = '') => {
      setLoadingUsers(true);
      try {
        const res = await fetch(
          `/api/rajpanel/users?q=${encodeURIComponent(q.trim())}`,
          {
            credentials: 'same-origin',
            headers: authHeaders(),
          }
        );
        if (res.status === 401) {
          setAuthed(false);
          return;
        }
        const data = await res.json();
        if (data?.ok && Array.isArray(data.users)) {
          setUsers(data.users);
          setSelectedUser((prev) =>
            prev
              ? data.users.find((u) => u.id === prev.id) || prev
              : data.users[0] || null
          );
        }
      } finally {
        setLoadingUsers(false);
      }
    },
    [authHeaders]
  );

  useEffect(() => {
    if (!authed) return;
    const t = setTimeout(() => {
      searchUsers(userQuery);
    }, 220);
    return () => clearTimeout(t);
  }, [authed, userQuery, searchUsers]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      const res = await fetch('/api/adminyash/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setLoginError(data?.error || 'Invalid credentials');
        return;
      }
      if (data.token) {
        storeToken(data.token);
        setToken(data.token);
      }
      setAuthed(true);
    } catch {
      setLoginError('Network error');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleTagAction = async (tagId, action) => {
    if (!selectedUser?.id || busyTagId) return;
    setBusyTagId(tagId);
    try {
      const daysVal =
        grantDays === 'permanent' ? null : Number(grantDays) || 7;
      const res = await fetch('/api/rajpanel/tags', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          action,
          userId: selectedUser.id,
          tagId,
          days: action === 'grant' ? daysVal : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'Failed to update tag');
        return;
      }
      const nextTags = Array.isArray(data.tags) ? data.tags : [];
      setSelectedUser((prev) => (prev ? { ...prev, tags: nextTags } : prev));
      setUsers((prev) =>
        prev.map((u) => (u.id === selectedUser.id ? { ...u, tags: nextTags } : u))
      );
      showToast(action === 'revoke' ? 'Tag revoked' : 'Tag granted!');
    } catch {
      showToast('Network error');
    } finally {
      setBusyTagId('');
    }
  };

  const handleFrameAction = async (frameId, action) => {
    if (!selectedUser?.id || busyTagId) return;
    setBusyTagId(`frame:${frameId}`);
    try {
      const res = await fetch('/api/rajpanel/frames', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          action,
          userId: selectedUser.id,
          frameId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'Failed to update frame');
        return;
      }
      const patch = {
        equipped_frame_id: data.equipped_frame_id || '',
        owned_frame_ids: Array.isArray(data.owned_frame_ids) ? data.owned_frame_ids : [],
      };
      setSelectedUser((prev) => (prev ? { ...prev, ...patch } : prev));
      setUsers((prev) =>
        prev.map((u) => (u.id === selectedUser.id ? { ...u, ...patch } : u))
      );
      showToast(action === 'revoke' ? 'Frame revoked' : 'Frame granted & equipped!');
    } catch {
      showToast('Network error');
    } finally {
      setBusyTagId('');
    }
  };

  const filteredCatalog = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    return TAGS_CATALOG.filter((t) => {
      if (tagFilter === 'official' && !t.isOfficialOnly) return false;
      if (tagFilter === 'auto' && t.isOfficialOnly) return false;
      if (
        tagFilter !== 'all' &&
        tagFilter !== 'official' &&
        tagFilter !== 'auto' &&
        t.category !== tagFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q)
      );
    });
  }, [tagFilter, tagSearch]);

  if (isNativeApp) {
    return (
      <div className="rajpanel-shell">
        <div className="rajpanel-card">
          <h1>Chrome Web Only</h1>
          <p>
            Open <strong>handover.playstax.xyz/rajpanel</strong> in Google Chrome
            to manage Official &amp; Profile Tags.
          </p>
        </div>
      </div>
    );
  }

  if (checkingAuth) {
    return (
      <div className="rajpanel-shell">
        <div className="rajpanel-card">Checking RajPanel session...</div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="rajpanel-shell">
        <form className="rajpanel-card rajpanel-login" onSubmit={handleLogin}>
          <div className="rajpanel-badge">CHROME MOBILE ADMIN</div>
          <h1>RajPanel · 180 Tags</h1>
          <p>Sign in with your Handover Admin credentials to grant Official &amp; Activity tags.</p>
          <input
            type="text"
            placeholder="Admin username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
          <input
            type="password"
            placeholder="Admin password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          {loginError && <div className="rajpanel-err">{loginError}</div>}
          <button type="submit" disabled={loginBusy}>
            {loginBusy ? 'Signing in...' : 'Open RajPanel'}
          </button>
        </form>
      </div>
    );
  }

  const activeUserTags = Array.isArray(selectedUser?.tags) ? selectedUser.tags : [];
  const activeTagSet = new Set(activeUserTags.map((t) => t.id));

  return (
    <div className="rajpanel-shell">
      {toast && <div className="rajpanel-toast">{toast}</div>}

      <header className="rajpanel-header">
        <div>
          <span className="rajpanel-badge">RAJPANEL · CHROME MOBILE</span>
          <h1>Official Tags &amp; Frames</h1>
        </div>
        <button
          type="button"
          className="rajpanel-logout"
          onClick={() => {
            storeToken('');
            setToken('');
            setAuthed(false);
          }}
        >
          Lock
        </button>
      </header>

      {/* 1. Search Any User */}
      <section className="rajpanel-card">
        <label className="rajpanel-label">1. Search User (@username, name, or ID)</label>
        <input
          type="search"
          className="rajpanel-input"
          placeholder="Search e.g. @amanmishra..."
          value={userQuery}
          onChange={(e) => setUserQuery(e.target.value)}
        />
        <div className="rajpanel-users-strip">
          {loadingUsers && users.length === 0 ? (
            <span className="rajpanel-muted">Searching...</span>
          ) : (
            users.map((u) => {
              const isSel = selectedUser?.id === u.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  className={`rajpanel-user-chip ${isSel ? 'is-selected' : ''}`}
                  onClick={() => setSelectedUser(u)}
                >
                  <img
                    src={u.avatar_url || avatarDefault}
                    alt={u.username}
                    className="rajpanel-user-avatar"
                  />
                  <span>@{u.username}</span>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Official Admin-Only Frames (Always Visible) */}
      {ADMIN_ONLY_FRAMES.length > 0 && (
        <section className="rajpanel-card">
          <label className="rajpanel-label">
            2. Official Frame (Admin Grant Only)
            {selectedUser ? ` · @${selectedUser.username}` : ' · Select a user above'}
          </label>
          <div className="rajpanel-tags-grid" style={{ maxHeight: 'none', marginTop: 8 }}>
            {ADMIN_ONLY_FRAMES.map((frame) => {
              const owned = Array.isArray(selectedUser?.owned_frame_ids)
                ? selectedUser.owned_frame_ids.includes(frame.id)
                : false;
              const equipped = selectedUser?.equipped_frame_id === frame.id;
              const busy = busyTagId === `frame:${frame.id}`;
              return (
                <div key={frame.id} className="rajpanel-tag-row">
                  <img
                    src={frame.svgUrl}
                    alt={frame.name}
                    style={{ width: 46, height: 46, objectFit: 'contain', flexShrink: 0 }}
                  />
                  <div className="rajpanel-tag-info">
                    <strong>
                      {frame.name} <span className="rajpanel-official-chip">ADMIN ONLY</span>
                    </strong>
                    <span>
                      {equipped
                        ? 'Owned & Equipped'
                        : owned
                          ? 'Owned (Not Equipped)'
                          : frame.tagline}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`rajpanel-grant-btn ${owned ? 'is-owned' : ''}`}
                    disabled={!selectedUser || busy}
                    onClick={() => handleFrameAction(frame.id, owned ? 'revoke' : 'grant')}
                  >
                    {busy ? '...' : owned ? 'Revoke' : 'Grant & Equip'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Selected User Active Tags */}
      {selectedUser && (
        <section className="rajpanel-card">
          <div className="rajpanel-sel-head">
            <img
              src={selectedUser.avatar_url || avatarDefault}
              alt={selectedUser.username}
              className="rajpanel-sel-avatar"
            />
            <div className="rajpanel-sel-meta">
              <strong>{selectedUser.full_name || selectedUser.username}</strong>
              <span>
                @{selectedUser.username} · {activeUserTags.length} active tags
              </span>
            </div>
          </div>

          {activeUserTags.length === 0 ? (
            <p className="rajpanel-muted" style={{ marginTop: 8 }}>
              No active tags yet. Grant one below.
            </p>
          ) : (
            <div className="rajpanel-active-tags">
              {activeUserTags.map((t) => (
                <div key={t.id} className="rajpanel-active-tag-pill">
                  <img src={t.svgUrl || t.svg_url} alt={t.name} className="rajpanel-tag-svg" />
                  <span className="rajpanel-tag-exp">{formatExpiry(t.expires_at)}</span>
                  <button
                    type="button"
                    className="rajpanel-revoke-btn"
                    disabled={busyTagId === t.id}
                    onClick={() => handleTagAction(t.id, 'revoke')}
                    aria-label={`Revoke ${t.name}`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Selected User Active Tags End */}

      {/* 3. Browse & Grant Any of the 180 Tags */}
      <section className="rajpanel-card">
        <div className="rajpanel-grant-head">
          <label className="rajpanel-label">3. Grant Tag ({filteredCatalog.length})</label>
          <select
            className="rajpanel-duration-select"
            value={grantDays}
            onChange={(e) => setGrantDays(e.target.value)}
            aria-label="Grant duration"
          >
            <option value="permanent">Permanent (Official)</option>
            <option value="7">7 Days</option>
            <option value="30">30 Days</option>
          </select>
        </div>

        <input
          type="search"
          className="rajpanel-input"
          placeholder="Search 180 tags (e.g. moderator, agency, vip)..."
          value={tagSearch}
          onChange={(e) => setTagSearch(e.target.value)}
        />

        <div className="rajpanel-filter-row">
          {[
            { id: 'official', label: 'Official Only (26)' },
            { id: 'all', label: 'All (180)' },
            { id: 'auto', label: 'Auto-Earn (154)' },
            ...TAG_CATEGORIES.map((c) => ({ id: c, label: c })),
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`rajpanel-filter-pill ${tagFilter === f.id ? 'active' : ''}`}
              onClick={() => setTagFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="rajpanel-tags-grid">
          {filteredCatalog.map((t) => {
            const hasTag = activeTagSet.has(t.id);
            const busy = busyTagId === t.id;
            return (
              <div key={t.id} className="rajpanel-tag-row">
                <img src={t.svgUrl || t.svg_url} alt={t.name} className="rajpanel-tag-svg-lg" />
                <div className="rajpanel-tag-info">
                  <strong>
                    {t.name}{' '}
                    {t.isOfficialOnly ? (
                      <span className="rajpanel-official-chip">OFFICIAL</span>
                    ) : null}
                  </strong>
                  <span>{t.category} · {t.reqLabel}</span>
                </div>
                <button
                  type="button"
                  className={`rajpanel-grant-btn ${hasTag ? 'is-owned' : ''}`}
                  disabled={!selectedUser || busy}
                  onClick={() => handleTagAction(t.id, hasTag ? 'revoke' : 'grant')}
                >
                  {busy ? '...' : hasTag ? 'Revoke' : 'Grant'}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
