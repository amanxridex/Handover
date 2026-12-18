import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getAwsApiOrigin } from '../lib/supabase';
import '../styles/admin.css';

function fmtInt(n) {
  const num = Number(n || 0);
  return Number.isFinite(num) ? num.toLocaleString() : '0';
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function MiniBarChart({ title, subtitle, rows, valueKey, colorClass = '' }) {
  const max = useMemo(() => {
    let m = 1;
    for (const r of rows || []) {
      const val = typeof valueKey === 'function' ? valueKey(r) : Number(r?.[valueKey] || 0);
      if (val > m) m = val;
    }
    return m;
  }, [rows, valueKey]);

  return (
    <div className="adminy-card">
      <div className="adminy-card-head">
        <span className="adminy-label">{title}</span>
        <span className="adminy-pill">{subtitle}</span>
      </div>
      <div className="adminy-chart-bars">
        {(rows || []).map((row) => {
          const val = typeof valueKey === 'function' ? valueKey(row) : Number(row?.[valueKey] || 0);
          const pct = Math.max(4, Math.round((val / max) * 100));
          return (
            <div key={row.day} className="adminy-bar-col" title={`${row.label}: ${val}`}>
              <span className="adminy-bar-count">{val}</span>
              <div
                className={`adminy-bar-fill ${colorClass}`}
                style={{ height: `${pct}%` }}
              />
              <span className="adminy-bar-lbl">{row.label?.split(' ')[1] || row.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BreakdownCard({ title, rows, labelKey = 'name', countKey = 'value', totalOverride = null }) {
  const total = useMemo(() => {
    if (Number.isFinite(totalOverride) && totalOverride > 0) return totalOverride;
    return (rows || []).reduce((acc, r) => acc + Number(r?.[countKey] || 0), 0) || 1;
  }, [rows, countKey, totalOverride]);

  return (
    <div className="adminy-card">
      <div className="adminy-card-head">
        <span className="adminy-label">{title}</span>
        <span className="adminy-pill">{(rows || []).length} groups</span>
      </div>
      <div className="adminy-breakdown-list">
        {!rows || rows.length === 0 ? (
          <span style={{ color: '#64748b', fontSize: 13 }}>No data recorded yet.</span>
        ) : (
          rows.map((r, idx) => {
            const val = Number(r?.[countKey] || 0);
            const pct = Math.min(100, Math.round((val / total) * 100));
            return (
              <div key={`${r?.[labelKey] || idx}-${idx}`} className="adminy-bd-row">
                <div className="adminy-bd-top">
                  <span>{String(r?.[labelKey] || 'Unknown')}</span>
                  <strong>
                    {fmtInt(val)} ({pct}%)
                  </strong>
                </div>
                <div className="adminy-bd-track">
                  <div className="adminy-bd-fill" style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

const ADMIN_TOKEN_STORAGE_KEY = 'handover_adminyash_token_v1';

function readStoredAdminToken() {
  try {
    if (typeof window === 'undefined') return '';
    return window.sessionStorage?.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeStoredAdminToken(token) {
  try {
    if (typeof window === 'undefined') return;
    if (token) {
      window.sessionStorage?.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage?.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

const ADMIN_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'economy', label: 'Economy & Store' },
  { id: 'referrals', label: 'Invites & Referrals' },
  { id: 'rooms', label: 'Audio Rooms' },
  { id: 'calls', label: 'Voice Calls' },
  { id: 'content', label: 'Posts & Overs' },
  { id: 'deals', label: 'Deals & Feedback' },
  { id: 'infra', label: 'Infra & Telemetry' },
];

export default function AdminDashboard() {
  const [adminToken, setAdminToken] = useState(() => readStoredAdminToken());
  const [authStatus, setAuthStatus] = useState('checking'); // 'checking' | 'locked' | 'unlocked'
  const [adminUsername, setAdminUsername] = useState('');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [activeTab, setActiveTab] = useState('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [confirmEndAll, setConfirmEndAll] = useState(false);
  const [contentView, setContentView] = useState('posts');
  const [topupUser, setTopupUser] = useState(null);
  const [topupAmount, setTopupAmount] = useState('50000');
  const [ecoSubTab, setEcoSubTab] = useState('ledger'); // ledger | gifts | frames | packs
  const [uploadingImg, setUploadingImg] = useState(false);
  const [newGift, setNewGift] = useState({
    id: '',
    label: '',
    emoji: '🎁',
    pack: 'romance',
    cost: 500,
    isBigGift: true,
    glowColor: '#ff4d8d',
    glowSecondary: '#fde047',
    headline: '',
    imageUrl: '',
  });
  const [giftEdits, setGiftEdits] = useState({});
  const [frameEdits, setFrameEdits] = useState({});
  const [packEdits, setPackEdits] = useState({});
  const [data, setData] = useState(null);

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 3000);
  }, []);

  const buildAuthHeaders = useCallback(
    (overrideToken = null, extra = {}) => {
      const tok = overrideToken !== null ? overrideToken : adminToken;
      const headers = { ...extra };
      if (tok) headers.Authorization = `Bearer ${tok}`;
      return headers;
    },
    [adminToken]
  );

  const lockOutSession = useCallback((message = '') => {
    writeStoredAdminToken('');
    setAdminToken('');
    setAdminUsername('');
    setData(null);
    setErrorMsg('');
    setAuthStatus('locked');
    setLoading(false);
    if (message) setLoginError(message);
  }, []);

  const loadDashboard = useCallback(
    async (overrideToken = null) => {
      try {
        const origin = getAwsApiOrigin();
        const params = new URLSearchParams();
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        if (roleFilter !== 'all') params.set('role', roleFilter);
        const url = `${origin}/api/adminyash${params.toString() ? `?${params.toString()}` : ''}`;
        const res = await fetch(url, {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: buildAuthHeaders(overrideToken),
        });
        const json = await res.json().catch(() => null);
        if (res.status === 401) {
          lockOutSession();
          return;
        }
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `HTTP_${res.status}`);
        }
        setAuthStatus('unlocked');
        if (json?.adminSession?.username) {
          setAdminUsername(json.adminSession.username);
        }
        setData(json);
        setErrorMsg('');
      } catch (err) {
        setErrorMsg(err?.message || 'Could not load admin telemetry.');
      } finally {
        setLoading(false);
      }
    },
    [searchQuery, roleFilter, buildAuthHeaders, lockOutSession]
  );

  useEffect(() => {
    if (authStatus === 'locked') return undefined;
    const t = setTimeout(() => {
      loadDashboard();
    }, searchQuery ? 220 : 0);
    return () => clearTimeout(t);
  }, [authStatus, loadDashboard, searchQuery]);

  useEffect(() => {
    if (authStatus !== 'unlocked' || !autoRefresh) return undefined;
    const t = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadDashboard();
      }
    }, 10000);
    return () => clearInterval(t);
  }, [authStatus, autoRefresh, loadDashboard]);

  const handleAdminLogin = async (e) => {
    e.preventDefault();
    if (loggingIn) return;
    const username = loginUsername.trim();
    const password = loginPassword;
    if (!username || !password) {
      setLoginError('Enter both username and password.');
      return;
    }
    setLoggingIn(true);
    setLoginError('');
    try {
      const origin = getAwsApiOrigin();
      const res = await fetch(`${origin}/api/adminyash/login`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 429) {
        throw new Error(
          `Too many failed attempts. Wait ${json?.retryAfterSec || 60}s and try again.`
        );
      }
      if (!res.ok || !json?.ok || !json?.token) {
        throw new Error('Invalid admin username or password.');
      }
      writeStoredAdminToken(json.token);
      setAdminToken(json.token);
      setAdminUsername(json.username || username);
      setLoginPassword('');
      setLoginError('');
      setLoading(true);
      setAuthStatus('unlocked');
      await loadDashboard(json.token);
    } catch (err) {
      setLoginError(err?.message || 'Authentication failed.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      const origin = getAwsApiOrigin();
      await fetch(`${origin}/api/adminyash/logout`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders(),
      });
    } catch {
      // Clear local session regardless of network response
    }
    lockOutSession();
  };

  const runAction = async (payload, successMsg) => {
    setBusyAction(payload.action);
    try {
      const origin = getAwsApiOrigin();
      const res = await fetch(`${origin}/api/adminyash`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders(null, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 401) {
        lockOutSession('Admin session expired. Sign in again.');
        return;
      }
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'Action failed');
      }
      showToast(successMsg);
      await loadDashboard();
    } catch (err) {
      showToast(err?.message || 'Action failed');
    } finally {
      setBusyAction('');
      setConfirmEndAll(false);
    }
  };

  const handleUploadGiftImage = async (file) => {
    if (!file) return;
    const ext = (file.name?.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp';
    setUploadingImg(true);
    try {
      const origin = getAwsApiOrigin();
      const buf = await file.arrayBuffer();
      const res = await fetch(`${origin}/api/adminyash/upload`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders(null, {
          'Content-Type': file.type || 'application/octet-stream',
          'x-file-ext': ext,
        }),
        body: buf,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !json.publicUrl) {
        throw new Error(json?.error || 'Image upload failed');
      }
      setNewGift((prev) => ({ ...prev, imageUrl: json.publicUrl }));
      showToast(`Uploaded image (${json.storage || 'saved'})`);
    } catch (err) {
      showToast(err?.message || 'Image upload failed');
    } finally {
      setUploadingImg(false);
    }
  };

  if (authStatus === 'checking') {
    return (
      <div className="adminy-root">
        <div className="adminy-lock-wrap">
          <div className="adminy-lock-card">
            <div className="adminy-lock-head">
              <div className="adminy-badge-icon">H</div>
              <div>
                <h1 className="adminy-title">Handover Admin</h1>
                <p className="adminy-lock-sub">Verifying administrator session...</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus !== 'unlocked') {
    return (
      <div className="adminy-root">
        <div className="adminy-lock-wrap">
          <form className="adminy-lock-card" onSubmit={handleAdminLogin}>
            <div className="adminy-lock-head">
              <div className="adminy-badge-icon">H</div>
              <div>
                <h1 className="adminy-title">Handover Admin · Locked</h1>
                <p className="adminy-lock-sub">
                  Sign in with administrator credentials to access /adminyash
                </p>
              </div>
            </div>

            {loginError && (
              <div className="adminy-lock-error" role="alert">
                {loginError}
              </div>
            )}

            <label className="adminy-lock-field">
              <span>Username</span>
              <input
                type="text"
                className="adminy-lock-input"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Enter admin username"
                required
              />
            </label>

            <label className="adminy-lock-field">
              <span>Password</span>
              <div className="adminy-lock-pass-row">
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="adminy-lock-input"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter admin password"
                  required
                />
                <button
                  type="button"
                  className="adminy-btn"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            <button
              type="submit"
              className="adminy-btn is-primary adminy-lock-submit"
              disabled={loggingIn}
            >
              {loggingIn ? 'Unlocking...' : 'Unlock Admin Panel'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const ov = data?.overview || {};
  const infra = data?.infra || {};
  const series = data?.timeseries14d || [];
  const bd = data?.breakdowns || {};
  const callMetrics = infra.callMetrics || {};
  const pushMetrics = infra.pushMetrics || {};

  return (
    <div className="adminy-root">
      <div className="adminy-shell">
        <header className="adminy-topbar">
          <div className="adminy-brand">
            <div className="adminy-badge-icon">H</div>
            <div>
              <h1 className="adminy-title">Handover Command Center · /adminyash</h1>
              <div className="adminy-sub">
                <span className="adminy-pill is-live">
                  <span className="adminy-dot" /> Live AWS Telemetry
                </span>
                <span className="adminy-pill is-info">
                  Protected · {adminUsername || 'admin'}
                </span>
                <span className="adminy-pill">
                  Updated {data?.generatedAt ? fmtDate(data.generatedAt) : '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="adminy-actions">
            <button
              type="button"
              className="adminy-btn"
              onClick={() => setAutoRefresh((v) => !v)}
            >
              {autoRefresh ? 'Auto 10s: ON' : 'Auto 10s: PAUSED'}
            </button>
            <button
              type="button"
              className="adminy-btn"
              disabled={busyAction === 'flush_redis_cache'}
              onClick={() =>
                runAction({ action: 'flush_redis_cache' }, 'Flushed Redis app caches')
              }
            >
              Flush Redis
            </button>
            <button
              type="button"
              className="adminy-btn is-primary"
              onClick={() => loadDashboard()}
            >
              Refresh Now
            </button>
            <a
              href="/rajpanel"
              className="adminy-btn"
              style={{ textDecoration: 'none' }}
            >
              🏷️ 180 Tags (/rajpanel)
            </a>
            <button
              type="button"
              className="adminy-btn is-danger"
              onClick={handleAdminLogout}
            >
              Lock Admin
            </button>
          </div>
        </header>

        {errorMsg && (
          <div
            className="adminy-card"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.5)',
              background: 'rgba(127, 29, 29, 0.28)',
              marginBottom: 16,
            }}
          >
            <strong>Error loading telemetry:</strong> {errorMsg}
          </div>
        )}

        <div className="adminy-tabs-row">
          <nav className="adminy-tabs" aria-label="Admin sections">
            {ADMIN_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`adminy-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <label className="adminy-search-box" aria-label="Search users or rooms">
            <span style={{ color: '#64748b' }}>⌕</span>
            <input
              type="search"
              className="adminy-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search users, @handles, phones, rooms..."
            />
          </label>
        </div>

        {loading && !data ? (
          <div className="adminy-card">Loading live Handover database &amp; RTC metrics...</div>
        ) : null}

        {data && activeTab === 'overview' && (
          <>
            <section className="adminy-hero-grid">
              <div className="adminy-hero-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Total Users</span>
                  <span className="adminy-pill is-live">+{fmtInt(ov.newUsers24h)} / 24h</span>
                </div>
                <div className="adminy-big-val">{fmtInt(ov.totalUsers)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Founders: <strong>{fmtInt(ov.foundersCount)}</strong>
                  </span>
                  <span>
                    Creators: <strong>{fmtInt(ov.creatorsCount)}</strong>
                  </span>
                  <span>
                    +7d: <strong>{fmtInt(ov.newUsers7d)}</strong>
                  </span>
                  <span>
                    Incomplete: <strong>{fmtInt(ov.incompleteUsers)}</strong>
                  </span>
                </div>
              </div>

              <div className="adminy-hero-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Active Users &amp; Sessions</span>
                  <span className="adminy-pill is-info">{fmtInt(infra.wsConnections)} WS Online</span>
                </div>
                <div className="adminy-big-val">{fmtInt(ov.dau24h)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Sessions: <strong>{fmtInt(ov.activeSessionsCount)}</strong>
                  </span>
                  <span>
                    Devices: <strong>{fmtInt(ov.registeredDevices)}</strong>
                  </span>
                  <span>
                    Web Push: <strong>{fmtInt(ov.pushSubscriptionsCount)}</strong>
                  </span>
                </div>
              </div>

              <div className="adminy-hero-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Live Audio Rooms</span>
                  <span className={`adminy-pill ${ov.liveRoomsCount > 0 ? 'is-live' : ''}`}>
                    {fmtInt(ov.connectedRoomUsersNow)} in rooms now
                  </span>
                </div>
                <div className="adminy-big-val">{fmtInt(ov.liveRoomsCount)}</div>
                <div className="adminy-meta-row">
                  <span>
                    All-time: <strong>{fmtInt(ov.totalRooms)}</strong>
                  </span>
                  <span>
                    24h Created: <strong>{fmtInt(ov.rooms24h)}</strong>
                  </span>
                  <span>
                    Total Joins: <strong>{fmtInt(ov.totalRoomJoins)}</strong>
                  </span>
                </div>
              </div>

              <div className="adminy-hero-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">1:1 Voice Calls</span>
                  <span className={`adminy-pill ${ov.activeCallsNow > 0 ? 'is-live' : ''}`}>
                    {fmtInt(ov.activeCallsNow)} live now
                  </span>
                </div>
                <div className="adminy-big-val">{fmtInt(ov.totalCallSessions)}</div>
                <div className="adminy-meta-row">
                  <span>
                    24h: <strong>{fmtInt(ov.calls24h)}</strong>
                  </span>
                  <span>
                    Avg: <strong>{fmtInt(ov.avgCallDurationSec)}s</strong>
                  </span>
                  <span>
                    Total Talk: <strong>{fmtInt(ov.totalCallMinutes)}m</strong>
                  </span>
                </div>
              </div>
            </section>

            <section className="adminy-kpi-grid">
              <div className="adminy-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Feed Posts</span>
                  <span className="adminy-pill">+{fmtInt(ov.posts24h)} / 24h</span>
                </div>
                <div className="adminy-mid-val">{fmtInt(ov.totalPosts)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Comments: <strong>{fmtInt(ov.totalComments)}</strong>
                  </span>
                  <span>
                    Likes: <strong>{fmtInt(ov.totalPostLikes)}</strong>
                  </span>
                </div>
              </div>

              <div className="adminy-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Overs Reels (R2)</span>
                  <span className={`adminy-pill ${infra.r2Configured ? 'is-live' : 'is-warn'}`}>
                    {infra.r2Configured ? 'R2 Active' : 'Local Disk'}
                  </span>
                </div>
                <div className="adminy-mid-val">{fmtInt(ov.totalOvers)}</div>
                <div className="adminy-meta-row">
                  <span>
                    24h: <strong>{fmtInt(ov.overs24h)}</strong>
                  </span>
                  <span>
                    Likes: <strong>{fmtInt(ov.totalOverLikes)}</strong>
                  </span>
                  <span>
                    Comments: <strong>{fmtInt(ov.totalOverComments)}</strong>
                  </span>
                </div>
              </div>

              <div className="adminy-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Direct Messages</span>
                  <span className="adminy-pill">+{fmtInt(ov.dms24h)} / 24h</span>
                </div>
                <div className="adminy-mid-val">{fmtInt(ov.totalDms)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Delivered: <strong>{fmtInt(ov.dmsDelivered)}</strong>
                  </span>
                  <span>
                    Read: <strong>{fmtInt(ov.dmsRead)}</strong> ({ov.dmReadRatePct}%)
                  </span>
                </div>
              </div>

              <div className="adminy-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Graph &amp; Deals</span>
                  <span className="adminy-pill">
                    Deals: {fmtInt(ov.activeDeals)}/{fmtInt(ov.totalDeals)}
                  </span>
                </div>
                <div className="adminy-mid-val">{fmtInt(ov.totalFollows)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Deal Apps: <strong>{fmtInt(ov.totalDealApplications)}</strong>
                  </span>
                  <span>
                    Feedback: <strong>{fmtInt(ov.totalFeedback)}</strong> (★{ov.avgFeedbackRating})
                  </span>
                </div>
              </div>
            </section>

            <section className="adminy-two-col">
              <MiniBarChart
                title="Daily New Users (Last 14 Days)"
                subtitle={`${fmtInt(ov.newUsers7d)} this week`}
                rows={series}
                valueKey="users"
              />
              <MiniBarChart
                title="Daily Direct Messages (Last 14 Days)"
                subtitle={`${fmtInt(ov.dms24h)} last 24h`}
                rows={series}
                valueKey="messages"
                colorClass="is-green"
              />
              <MiniBarChart
                title="Daily Posts + Overs (Last 14 Days)"
                subtitle={`${fmtInt(ov.posts24h + ov.overs24h)} last 24h`}
                rows={series}
                valueKey={(r) => Number(r.posts || 0) + Number(r.overs || 0)}
                colorClass="is-amber"
              />
              <MiniBarChart
                title="Daily Rooms + Calls (Last 14 Days)"
                subtitle={`${fmtInt(ov.rooms24h + ov.calls24h)} last 24h`}
                rows={series}
                valueKey={(r) => Number(r.rooms || 0) + Number(r.calls || 0)}
                colorClass="is-pink"
              />
            </section>

            <section className="adminy-two-col">
              <BreakdownCard
                title="User Role Split"
                rows={bd.roles}
                totalOverride={ov.totalUsers}
              />
              <BreakdownCard
                title="Voice Call Outcomes"
                rows={bd.callOutcomes}
                totalOverride={ov.totalCallSessions}
              />
              <BreakdownCard
                title="Devices & App Versions"
                rows={(bd.platforms || []).map((p) => ({
                  name: `${p.platform.toUpperCase()} · v${p.app_version}`,
                  value: p.devices,
                }))}
                totalOverride={ov.registeredDevices}
              />
              <BreakdownCard title="Founder Top Sectors" rows={bd.topSectors} />
            </section>
          </>
        )}

        {data && activeTab === 'users' && (
          <section>
            <div className="adminy-filter-row">
              <div className="adminy-chip-row">
                {[
                  { id: 'all', label: `All (${fmtInt(ov.totalUsers)})` },
                  { id: 'founder', label: `Founders (${fmtInt(ov.foundersCount)})` },
                  { id: 'creator', label: `Creators (${fmtInt(ov.creatorsCount)})` },
                  { id: 'incomplete', label: `Incomplete (${fmtInt(ov.incompleteUsers)})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`adminy-chip ${roleFilter === f.id ? 'active' : ''}`}
                    onClick={() => setRoleFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="adminy-pill">Showing {fmtInt(data.users?.length)} users</span>
            </div>

            <div className="adminy-table-wrap">
              <table className="adminy-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Company / Sector</th>
                    <th>Phone</th>
                    <th>Diamonds</th>
                    <th>VIP Level</th>
                    <th>Activity</th>
                    <th>Device</th>
                    <th>Joined</th>
                    <th>Top-Up</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.users || []).map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="adminy-user-cell">
                          {u.avatar_url ? (
                            <img src={u.avatar_url} alt={u.username || u.full_name} className="adminy-avatar" />
                          ) : (
                            <span className="adminy-avatar">
                              {(u.full_name || u.username || '?').slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <div>
                            <strong style={{ display: 'block', color: '#fff' }}>
                              {u.full_name || 'Unnamed'}
                            </strong>
                            <span style={{ color: '#94a3b8', fontSize: 12 }}>
                              @{u.username || 'no-handle'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`adminy-pill ${
                            u.role === 'founder'
                              ? 'is-info'
                              : u.role === 'creator'
                                ? 'is-live'
                                : 'is-warn'
                          }`}
                        >
                          {u.role || 'incomplete'}
                        </span>
                      </td>
                      <td>
                        <div>{u.company_name || '—'}</div>
                        <div style={{ color: '#94a3b8', fontSize: 11.5 }}>{u.sector || ''}</div>
                      </td>
                      <td>{u.phone || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 700, color: '#38bdf8' }}>
                        💎 {fmtInt(u.diamonds ?? 0)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <select
                          aria-label={`Set VIP level for @${u.username || u.full_name || u.id}`}
                          className="adminy-vip-select"
                          value={Math.max(1, Math.min(12, Number(u.profile_level) || 1))}
                          disabled={busyAction === 'set_vip_level'}
                          onChange={(e) => {
                            const nextLvl = Math.max(1, Math.min(12, Number(e.target.value) || 1));
                            runAction(
                              { action: 'set_vip_level', userId: u.id, vipLevel: nextLvl },
                              `Updated @${u.username || u.full_name || 'user'} to VIP ${nextLvl}`
                            );
                          }}
                          style={{
                            background: '#0f172a',
                            color: '#fde68a',
                            border: '1px solid rgba(250, 204, 21, 0.35)',
                            borderRadius: 8,
                            padding: '4px 8px',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((lvl) => (
                            <option key={lvl} value={lvl}>
                              VIP {lvl}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <span style={{ whiteSpace: 'nowrap' }}>
                          {u.posts_count}p · {u.overs_count}o · {u.followers_count}f
                        </span>
                      </td>
                      <td>
                        {u.latest_platform ? (
                          <span>
                            {u.latest_platform} {u.latest_app_version ? `v${u.latest_app_version}` : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(u.created_at)}</td>
                      <td>
                        <button
                          type="button"
                          className="adminy-btn is-primary"
                          onClick={() => {
                            setTopupUser(u);
                            setTopupAmount('50000');
                          }}
                        >
                          + 💎
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && activeTab === 'referrals' && (() => {
          const refSum = data.referralsSummary || {};
          const refRows = data.referrals || [];
          const topRefs = data.topReferrers || [];
          const convPct =
            refSum.totalClicks > 0
              ? Math.min(100, Math.round((refSum.totalInvites / refSum.totalClicks) * 1000) / 10)
              : 0;
          return (
            <section className="adminy-section">
              <div className="adminy-hero-grid" style={{ marginBottom: 16 }}>
                <div className="adminy-hero-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Total Successful Invites</span>
                    <span className="adminy-pill is-live">{fmtInt(refSum.deferredApkInvites)} Deferred APK</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#4ade80' }}>
                    {fmtInt(refSum.totalInvites)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Clicks: <strong>{fmtInt(refSum.totalClicks)}</strong></span>
                    <span>Conv: <strong>{convPct}%</strong></span>
                  </div>
                </div>
                <div className="adminy-hero-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Referral Diamonds Credited</span>
                    <span className="adminy-pill is-info">5K · 10K · 15K+</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#38bdf8' }}>
                    💎 {fmtInt(refSum.totalRewardDiamonds)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Top Inviters: <strong>{fmtInt(topRefs.length)}</strong></span>
                  </div>
                </div>
              </div>

              {topRefs.length > 0 && (
                <div className="adminy-card" style={{ marginBottom: 16 }}>
                  <div className="adminy-card-head">
                    <span className="adminy-label">Top Inviters Leaderboard</span>
                  </div>
                  <div className="adminy-table-wrap">
                    <table className="adminy-table">
                      <thead>
                        <tr>
                          <th>Inviter</th>
                          <th>Code</th>
                          <th>Invites</th>
                          <th>Diamonds Earned</th>
                        </tr>
                      </thead>
                      <tbody>
                        {topRefs.map((tr) => (
                          <tr key={tr.id}>
                            <td>
                              <strong style={{ color: '#fff' }}>{tr.full_name || tr.username}</strong>{' '}
                              <span style={{ color: '#94a3b8' }}>@{tr.username}</span>
                            </td>
                            <td><span className="adminy-pill is-info">{tr.invite_code}</span></td>
                            <td><strong>{fmtInt(tr.invites_count)}</strong></td>
                            <td style={{ color: '#38bdf8', fontWeight: 700 }}>💎 {fmtInt(tr.diamonds_earned)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="adminy-card">
                <div className="adminy-card-head">
                  <span className="adminy-label">Who Invited Whom ({refRows.length})</span>
                </div>
                <div className="adminy-table-wrap">
                  <table className="adminy-table">
                    <thead>
                      <tr>
                        <th>Referrer (Inviter)</th>
                        <th>Invited User</th>
                        <th>Invite #</th>
                        <th>Source</th>
                        <th>Reward</th>
                        <th>Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {refRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8', padding: 20 }}>
                            No completed referrals yet. Share an invite link from Profile to test!
                          </td>
                        </tr>
                      ) : (
                        refRows.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <strong style={{ color: '#fff' }}>{r.referrer_full_name || r.referrer_username}</strong>{' '}
                              <span style={{ color: '#94a3b8' }}>@{r.referrer_username}</span>
                            </td>
                            <td>
                              <strong style={{ color: '#e2e8f0' }}>{r.referred_full_name || r.referred_username}</strong>{' '}
                              <span style={{ color: '#94a3b8' }}>@{r.referred_username}</span>
                            </td>
                            <td><span className="adminy-pill is-live">#{r.invite_number}</span></td>
                            <td>
                              <span className={`adminy-pill ${r.attribution_source === 'deferred_apk' ? 'is-info' : 'is-warn'}`}>
                                {r.attribution_source === 'deferred_apk' ? 'Deferred APK' : 'Direct Link'}
                              </span>
                            </td>
                            <td style={{ color: '#4ade80', fontWeight: 700 }}>
                              +{fmtInt(r.reward_diamonds)} 💎
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.created_at)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          );
        })()}

        {data && activeTab === 'economy' && (() => {
          const eco = data.economySummary || {};
          const giftEvents = data.giftEvents || [];
          const topGifters = data.topGifters || [];
          const topReceivers = data.topReceivers || [];
          const catalogGifts = data.catalog?.gifts || [];
          const catalogFrames = data.catalog?.frames || [];
          const catalogPacks = data.catalog?.topupPacks || [];

          return (
            <section>
              {/* Diamond Burn & Economy Hero KPIs */}
              <div className="adminy-hero-grid" style={{ marginBottom: 14 }}>
                <div className="adminy-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Total Diamonds Burned</span>
                    <span className="adminy-pill is-live">+{fmtInt(eco.burned24hDiamonds)} / 24h</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#fb7185' }}>
                    🔥 {fmtInt(eco.totalBurnedDiamonds)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Gifts: <strong>{fmtInt(eco.giftsBurnedDiamonds)}</strong></span>
                    <span>Frames: <strong>{fmtInt(eco.framesBurnedDiamonds)}</strong></span>
                  </div>
                </div>

                <div className="adminy-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Room Gifts Burned</span>
                    <span className="adminy-pill is-info">{fmtInt(eco.totalGiftEvents)} sends</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#fde047' }}>
                    🎁 {fmtInt(eco.giftsBurnedDiamonds)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Total Gifting XP: <strong>{fmtInt(eco.totalGiftingXp)}</strong></span>
                  </div>
                </div>

                <div className="adminy-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Frames Burned</span>
                    <span className="adminy-pill">{fmtInt(eco.totalFramesSold)} sold</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#c084fc' }}>
                    🖼️ {fmtInt(eco.framesBurnedDiamonds)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Active Frames: <strong>{catalogFrames.filter((f) => f.is_active).length}</strong></span>
                  </div>
                </div>

                <div className="adminy-card">
                  <div className="adminy-card-head">
                    <span className="adminy-label">Wallet Supply &amp; Inflow</span>
                    <span className="adminy-pill is-live">₹{fmtInt(Math.round((eco.topupRevenuePaise || 0) / 100))}</span>
                  </div>
                  <div className="adminy-big-val" style={{ color: '#38bdf8' }}>
                    💎 {fmtInt(eco.circulatingDiamonds)}
                  </div>
                  <div className="adminy-meta-row">
                    <span>Paid: <strong>{fmtInt(eco.purchasedDiamonds)}</strong></span>
                    <span>Daily: <strong>{fmtInt(eco.dailyClaimedDiamonds)}</strong></span>
                  </div>
                </div>
              </div>

              {/* Sub-navigation */}
              <div className="adminy-filter-row">
                <div className="adminy-chip-row">
                  {[
                    { id: 'ledger', label: `🔥 Burn & Gift Ledger (${giftEvents.length})` },
                    { id: 'gifts', label: `🎁 Gifts & Stickers (${catalogGifts.length})` },
                    { id: 'frames', label: `🖼️ Avatar Frames (${catalogFrames.length})` },
                    { id: 'packs', label: `💳 INR Top-Up Packs (${catalogPacks.length})` },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`adminy-chip ${ecoSubTab === st.id ? 'active' : ''}`}
                      onClick={() => setEcoSubTab(st.id)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {ecoSubTab === 'ledger' && (
                <>
                  <div className="adminy-two-col" style={{ marginBottom: 14 }}>
                    <div className="adminy-card">
                      <div className="adminy-card-head">
                        <span className="adminy-label">Top Diamond Burners (Gifters)</span>
                      </div>
                      <div className="adminy-table-wrap">
                        <table className="adminy-table">
                          <thead>
                            <tr>
                              <th>User</th>
                              <th>Burned (Sent)</th>
                              <th>VIP</th>
                            </tr>
                          </thead>
                          <tbody>
                            {topGifters.length === 0 ? (
                              <tr><td colSpan={3} style={{ color: '#94a3b8' }}>No gifts sent yet</td></tr>
                            ) : topGifters.map((g) => (
                              <tr key={`tg-${g.id}`}>
                                <td><strong>@{g.username || g.full_name}</strong></td>
                                <td style={{ color: '#fb7185', fontWeight: 700 }}>🔥 {fmtInt(g.gift_diamonds_sent)} 💎</td>
                                <td><span className="adminy-pill is-info">VIP {g.profile_level || 1}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="adminy-card">
                      <div className="adminy-card-head">
                        <span className="adminy-label">Top Gift Receivers</span>
                      </div>
                      <div className="adminy-table-wrap">
                        <table className="adminy-table">
                          <thead>
                            <tr>
                              <th>User</th>
                              <th>Gifts Received</th>
                              <th>VIP</th>
                            </tr>
                          </thead>
                          <tbody>
                            {topReceivers.length === 0 ? (
                              <tr><td colSpan={3} style={{ color: '#94a3b8' }}>No gifts received yet</td></tr>
                            ) : topReceivers.map((r) => (
                              <tr key={`tr-${r.id}`}>
                                <td><strong>@{r.username || r.full_name}</strong></td>
                                <td style={{ color: '#fde047', fontWeight: 700 }}>🎁 {fmtInt(r.gift_diamonds_received)} 💎</td>
                                <td><span className="adminy-pill is-live">VIP {r.profile_level || 1}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  <div className="adminy-table-wrap">
                    <table className="adminy-table">
                      <thead>
                        <tr>
                          <th>Sender</th>
                          <th>Gift</th>
                          <th>Recipient</th>
                          <th>Where (Room)</th>
                          <th>Burned</th>
                          <th>When</th>
                        </tr>
                      </thead>
                      <tbody>
                        {giftEvents.length === 0 ? (
                          <tr><td colSpan={6} style={{ color: '#94a3b8' }}>No gift burn events recorded yet.</td></tr>
                        ) : giftEvents.map((ev) => (
                          <tr key={ev.id}>
                            <td><strong>@{ev.sender_username || ev.sender_name || 'member'}</strong></td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                {ev.gift_image_url && (
                                  <img
                                    src={ev.gift_image_url}
                                    alt={ev.gift_label}
                                    style={{ width: 28, height: 28, objectFit: 'contain' }}
                                  />
                                )}
                                <span>{ev.gift_label}</span>
                                {ev.is_big_gift && <span className="adminy-pill is-warn">BIG</span>}
                              </div>
                            </td>
                            <td>
                              {ev.recipient_username ? (
                                <strong>@{ev.recipient_username}</strong>
                              ) : (
                                <span style={{ color: '#94a3b8' }}>Full Room</span>
                              )}
                            </td>
                            <td>{ev.room_name || (ev.room_id ? String(ev.room_id).slice(0, 8) : '—')}</td>
                            <td style={{ color: '#fb7185', fontWeight: 800 }}>🔥 {fmtInt(ev.diamonds_spent)} 💎</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(ev.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {ecoSubTab === 'gifts' && (
                <>
                  <div className="adminy-card" style={{ marginBottom: 14 }}>
                    <div className="adminy-card-head">
                      <span className="adminy-label">Add / Upload New Gift or Sticker (Live Without App Rebuild)</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Gift Name</span>
                        <input
                          type="text"
                          className="adminy-lock-input"
                          placeholder="e.g. Golden Crown"
                          value={newGift.label}
                          onChange={(e) => setNewGift((p) => ({ ...p, label: e.target.value }))}
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Pack</span>
                        <select
                          className="adminy-lock-input"
                          value={newGift.pack}
                          onChange={(e) => setNewGift((p) => ({ ...p, pack: e.target.value }))}
                        >
                          <option value="romance">Romance</option>
                          <option value="grand">Grand Gifts</option>
                          <option value="vibes">Core Vibes</option>
                          <option value="meme">Meme &amp; Roast</option>
                          <option value="love">Love &amp; Glow</option>
                          <option value="vip">VIP Luxury</option>
                        </select>
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Diamond Price (💎)</span>
                        <input
                          type="number"
                          min="1"
                          className="adminy-lock-input"
                          value={newGift.cost}
                          onChange={(e) => setNewGift((p) => ({ ...p, cost: Number(e.target.value) }))}
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Room Headline</span>
                        <input
                          type="text"
                          className="adminy-lock-input"
                          placeholder="Sent a Golden Crown!"
                          value={newGift.headline}
                          onChange={(e) => setNewGift((p) => ({ ...p, headline: e.target.value }))}
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Upload PNG/WebP Image</span>
                        <input
                          type="file"
                          accept="image/png,image/webp,image/jpeg,image/gif"
                          className="adminy-lock-input"
                          disabled={uploadingImg}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadGiftImage(f);
                          }}
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="adminy-label">Or Image URL</span>
                        <input
                          type="text"
                          className="adminy-lock-input"
                          placeholder="/media/catalog/..."
                          value={newGift.imageUrl}
                          onChange={(e) => setNewGift((p) => ({ ...p, imageUrl: e.target.value }))}
                        />
                      </label>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 10, flexWrap: 'wrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#e2e8f0', fontSize: 13 }}>
                        <input
                          type="checkbox"
                          checked={newGift.isBigGift}
                          onChange={(e) => setNewGift((p) => ({ ...p, isBigGift: e.target.checked }))}
                        />
                        <span>Full-Room Glowing Big Gift Showcase</span>
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {newGift.imageUrl && (
                          <img src={newGift.imageUrl} alt="Preview" style={{ width: 40, height: 40, objectFit: 'contain' }} />
                        )}
                        <button
                          type="button"
                          className="adminy-btn is-primary"
                          disabled={uploadingImg || busyAction === 'upsert_gift' || !newGift.label.trim() || !newGift.imageUrl.trim()}
                          onClick={async () => {
                            await runAction(
                              { action: 'upsert_gift', ...newGift },
                              `Saved gift "${newGift.label}" (${fmtInt(newGift.cost)} 💎) — live in rooms!`
                            );
                            setNewGift((p) => ({ ...p, id: '', label: '', headline: '', imageUrl: '' }));
                          }}
                        >
                          {uploadingImg ? 'Uploading...' : 'Publish Gift Live'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="adminy-table-wrap">
                    <table className="adminy-table">
                      <thead>
                        <tr>
                          <th>Gift</th>
                          <th>Pack</th>
                          <th>Label</th>
                          <th>Price (💎)</th>
                          <th>Big Gift</th>
                          <th>Active</th>
                          <th>Save</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalogGifts.map((g) => {
                          const ed = giftEdits[g.id] || {};
                          const curLabel = ed.label ?? g.label;
                          const curCost = ed.cost ?? g.cost;
                          const curActive = ed.is_active ?? g.is_active;
                          return (
                            <tr key={g.id}>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <img src={g.image_url} alt={g.label} style={{ width: 32, height: 32, objectFit: 'contain' }} />
                                  <span style={{ fontSize: 11, color: '#94a3b8' }}>{g.id}</span>
                                </div>
                              </td>
                              <td><span className="adminy-pill">{g.pack}</span></td>
                              <td>
                                <input
                                  type="text"
                                  className="adminy-lock-input"
                                  style={{ padding: '6px 8px', minWidth: 120 }}
                                  value={curLabel}
                                  onChange={(e) => setGiftEdits((prev) => ({ ...prev, [g.id]: { ...ed, label: e.target.value } }))}
                                />
                              </td>
                              <td>
                                <input
                                  type="number"
                                  min="1"
                                  className="adminy-lock-input"
                                  style={{ padding: '6px 8px', width: 96 }}
                                  value={curCost}
                                  onChange={(e) => setGiftEdits((prev) => ({ ...prev, [g.id]: { ...ed, cost: Number(e.target.value) } }))}
                                />
                              </td>
                              <td>{g.is_big_gift ? '🌟 Yes' : 'Mini'}</td>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={Boolean(curActive)}
                                  onChange={(e) => setGiftEdits((prev) => ({ ...prev, [g.id]: { ...ed, is_active: e.target.checked } }))}
                                />
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="adminy-btn is-primary"
                                  disabled={busyAction === 'upsert_gift'}
                                  onClick={() =>
                                    runAction(
                                      {
                                        action: 'upsert_gift',
                                        id: g.id,
                                        label: curLabel,
                                        emoji: g.emoji,
                                        pack: g.pack,
                                        cost: Number(curCost) || g.cost,
                                        tier: g.tier,
                                        isBigGift: g.is_big_gift,
                                        glowColor: g.glow_color,
                                        glowSecondary: g.glow_secondary,
                                        headline: g.headline,
                                        particleGlyphs: g.particle_glyphs,
                                        imageUrl: g.image_url,
                                        isActive: Boolean(curActive),
                                        sortOrder: g.sort_order,
                                      },
                                      `Updated ${curLabel} → ${fmtInt(curCost)} 💎`
                                    )
                                  }
                                >
                                  Save
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {ecoSubTab === 'frames' && (
                <div className="adminy-table-wrap">
                  <table className="adminy-table">
                    <thead>
                      <tr>
                        <th>Frame ID</th>
                        <th>Name</th>
                        <th>Tier</th>
                        <th>Price (💎)</th>
                        <th>Active</th>
                        <th>Save</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogFrames.map((f) => {
                        const ed = frameEdits[f.id] || {};
                        const curName = ed.name ?? f.name;
                        const curTier = ed.tier ?? f.tier;
                        const curPrice = ed.price_diamonds ?? f.price_diamonds;
                        const curActive = ed.is_active ?? f.is_active;
                        return (
                          <tr key={f.id}>
                            <td style={{ fontSize: 12, color: '#94a3b8' }}>{f.id}</td>
                            <td>
                              <input
                                type="text"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', minWidth: 150 }}
                                value={curName}
                                onChange={(e) => setFrameEdits((prev) => ({ ...prev, [f.id]: { ...ed, name: e.target.value } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', width: 110 }}
                                value={curTier}
                                onChange={(e) => setFrameEdits((prev) => ({ ...prev, [f.id]: { ...ed, tier: e.target.value } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="1"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', width: 110 }}
                                value={curPrice}
                                onChange={(e) => setFrameEdits((prev) => ({ ...prev, [f.id]: { ...ed, price_diamonds: Number(e.target.value) } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="checkbox"
                                checked={Boolean(curActive)}
                                onChange={(e) => setFrameEdits((prev) => ({ ...prev, [f.id]: { ...ed, is_active: e.target.checked } }))}
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="adminy-btn is-primary"
                                disabled={busyAction === 'update_frame'}
                                onClick={() =>
                                  runAction(
                                    {
                                      action: 'update_frame',
                                      id: f.id,
                                      name: curName,
                                      tier: curTier,
                                      priceDiamonds: Number(curPrice) || f.price_diamonds,
                                      tagline: f.tagline,
                                      isActive: Boolean(curActive),
                                    },
                                    `Updated frame ${curName} → ${fmtInt(curPrice)} 💎`
                                  )
                                }
                              >
                                Save
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {ecoSubTab === 'packs' && (
                <div className="adminy-table-wrap">
                  <table className="adminy-table">
                    <thead>
                      <tr>
                        <th>Pack</th>
                        <th>Title</th>
                        <th>Badge</th>
                        <th>Diamonds (💎)</th>
                        <th>Price (₹ INR)</th>
                        <th>Active</th>
                        <th>Save</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalogPacks.map((pk) => {
                        const ed = packEdits[pk.id] || {};
                        const curTitle = ed.title ?? pk.title;
                        const curBadge = ed.badge ?? pk.badge;
                        const curDiamonds = ed.diamonds ?? pk.diamonds;
                        const curRupees = ed.rupees ?? Math.round((pk.amount_paise || 4900) / 100);
                        const curActive = ed.is_active ?? pk.is_active;
                        return (
                          <tr key={pk.id}>
                            <td style={{ fontSize: 12, color: '#94a3b8' }}>{pk.id}</td>
                            <td>
                              <input
                                type="text"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', minWidth: 150 }}
                                value={curTitle}
                                onChange={(e) => setPackEdits((prev) => ({ ...prev, [pk.id]: { ...ed, title: e.target.value } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', width: 100 }}
                                value={curBadge}
                                onChange={(e) => setPackEdits((prev) => ({ ...prev, [pk.id]: { ...ed, badge: e.target.value } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="1"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', width: 100 }}
                                value={curDiamonds}
                                onChange={(e) => setPackEdits((prev) => ({ ...prev, [pk.id]: { ...ed, diamonds: Number(e.target.value) } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="1"
                                className="adminy-lock-input"
                                style={{ padding: '6px 8px', width: 90 }}
                                value={curRupees}
                                onChange={(e) => setPackEdits((prev) => ({ ...prev, [pk.id]: { ...ed, rupees: Number(e.target.value) } }))}
                              />
                            </td>
                            <td>
                              <input
                                type="checkbox"
                                checked={Boolean(curActive)}
                                onChange={(e) => setPackEdits((prev) => ({ ...prev, [pk.id]: { ...ed, is_active: e.target.checked } }))}
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="adminy-btn is-primary"
                                disabled={busyAction === 'update_topup_pack'}
                                onClick={() =>
                                  runAction(
                                    {
                                      action: 'update_topup_pack',
                                      id: pk.id,
                                      title: curTitle,
                                      badge: curBadge,
                                      diamonds: Number(curDiamonds) || pk.diamonds,
                                      amountPaise: Math.max(100, Math.round((Number(curRupees) || 49) * 100)),
                                      subtitle: pk.subtitle,
                                      isActive: Boolean(curActive),
                                    },
                                    `Updated ${curTitle} → ${fmtInt(curDiamonds)} 💎 for ₹${fmtInt(curRupees)}`
                                  )
                                }
                              >
                                Save
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })()}

        {data && activeTab === 'rooms' && (
          <section>
            <div className="adminy-filter-row">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="adminy-pill is-live">Live Rooms: {fmtInt(ov.liveRoomsCount)}</span>
                <span className="adminy-pill">Connected Now: {fmtInt(ov.connectedRoomUsersNow)}</span>
                <span className="adminy-pill">
                  Pending Speaker Requests: {fmtInt(ov.pendingSpeakerRequests)}
                </span>
              </div>
              {ov.liveRoomsCount > 0 && (
                <div>
                  {confirmEndAll ? (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="adminy-btn is-danger"
                        disabled={busyAction === 'end_all_live_rooms'}
                        onClick={() =>
                          runAction({ action: 'end_all_live_rooms' }, 'Ended all live audio rooms')
                        }
                      >
                        Confirm End All ({ov.liveRoomsCount})
                      </button>
                      <button
                        type="button"
                        className="adminy-btn"
                        onClick={() => setConfirmEndAll(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="adminy-btn is-danger"
                      onClick={() => setConfirmEndAll(true)}
                    >
                      End All Live Rooms
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="adminy-table-wrap">
              <table className="adminy-table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Status</th>
                    <th>Visibility</th>
                    <th>Host</th>
                    <th>Connected</th>
                    <th>Created</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.rooms || []).map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong style={{ color: '#fff', display: 'block' }}>{r.name}</strong>
                        <span style={{ color: '#94a3b8', fontSize: 11.5 }}>ID #{r.room_code}</span>
                      </td>
                      <td>
                        <span className={`adminy-pill ${r.status === 'live' ? 'is-live' : ''}`}>
                          {r.status}
                        </span>
                      </td>
                      <td>{r.visibility}</td>
                      <td>@{r.host_username || 'host'}</td>
                      <td>
                        <strong>{r.connected_count}</strong> live ({r.speakers_count} stage ·{' '}
                        {r.total_joined} total joins)
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.created_at)}</td>
                      <td>
                        {r.status === 'live' ? (
                          <button
                            type="button"
                            className="adminy-btn is-danger"
                            disabled={busyAction === 'end_room'}
                            onClick={() =>
                              runAction({ action: 'end_room', roomId: r.id }, `Ended room "${r.name}"`)
                            }
                          >
                            End Room
                          </button>
                        ) : (
                          <span style={{ color: '#64748b' }}>Ended {fmtDate(r.ended_at)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && activeTab === 'calls' && (
          <section>
            <section className="adminy-kpi-grid">
              <div className="adminy-card">
                <span className="adminy-label">Calls Initiated (Runtime)</span>
                <div className="adminy-mid-val">{fmtInt(callMetrics.initiatedTotal)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Ring Acks: <strong>{fmtInt(callMetrics.ringAcksTotal)}</strong>
                  </span>
                  <span>
                    Accepted: <strong>{fmtInt(callMetrics.acceptedTotal)}</strong>
                  </span>
                </div>
              </div>
              <div className="adminy-card">
                <span className="adminy-label">Setup &amp; Ring Latency</span>
                <div className="adminy-mid-val">{fmtInt(callMetrics.avgSetupLatencyMs)} ms</div>
                <div className="adminy-meta-row">
                  <span>
                    Ring Ack Avg: <strong>{fmtInt(callMetrics.avgRingAckLatencyMs)} ms</strong>
                  </span>
                </div>
              </div>
              <div className="adminy-card">
                <span className="adminy-label">Connected vs Missed</span>
                <div className="adminy-mid-val">{fmtInt(ov.connectedCallsCount)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Missed: <strong>{fmtInt(ov.missedCallsCount)}</strong>
                  </span>
                  <span>
                    Declined: <strong>{fmtInt(ov.declinedCallsCount)}</strong>
                  </span>
                </div>
              </div>
              <div className="adminy-card">
                <span className="adminy-label">Runtime Failures</span>
                <div className="adminy-mid-val">{fmtInt(callMetrics.failedTotal)}</div>
                <div className="adminy-meta-row">
                  <span>
                    Busy: <strong>{fmtInt(callMetrics.busyTotal)}</strong>
                  </span>
                  <span>
                    Cancelled: <strong>{fmtInt(callMetrics.cancelledTotal)}</strong>
                  </span>
                </div>
              </div>
            </section>

            <div className="adminy-table-wrap">
              <table className="adminy-table">
                <thead>
                  <tr>
                    <th>Caller → Receiver</th>
                    <th>State</th>
                    <th>Origin</th>
                    <th>Duration</th>
                    <th>End Reason</th>
                    <th>Started</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.calls || []).map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>@{c.caller_username || 'caller'}</strong> →{' '}
                        <strong>@{c.receiver_username || 'receiver'}</strong>
                      </td>
                      <td>
                        <span
                          className={`adminy-pill ${
                            c.state === 'ACTIVE' || c.state === 'ENDED'
                              ? 'is-live'
                              : c.state === 'MISSED' || c.state === 'FAILED'
                                ? 'is-danger'
                                : 'is-warn'
                          }`}
                        >
                          {c.state}
                        </span>
                      </td>
                      <td>{c.origin_type || 'CHAT'}</td>
                      <td>{c.duration_seconds ? `${c.duration_seconds}s` : '—'}</td>
                      <td>{c.end_reason || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {data && activeTab === 'content' && (
          <section>
            <div className="adminy-filter-row">
              <div className="adminy-chip-row">
                <button
                  type="button"
                  className={`adminy-chip ${contentView === 'posts' ? 'active' : ''}`}
                  onClick={() => setContentView('posts')}
                >
                  Posts ({fmtInt(ov.totalPosts)})
                </button>
                <button
                  type="button"
                  className={`adminy-chip ${contentView === 'overs' ? 'active' : ''}`}
                  onClick={() => setContentView('overs')}
                >
                  Overs Short Video ({fmtInt(ov.totalOvers)})
                </button>
              </div>
            </div>

            {contentView === 'posts' ? (
              <div className="adminy-table-wrap">
                <table className="adminy-table">
                  <thead>
                    <tr>
                      <th>Author</th>
                      <th>Headline</th>
                      <th>Category</th>
                      <th>Engagement</th>
                      <th>Posted</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.posts || []).map((p) => (
                      <tr key={p.id}>
                        <td>@{p.author_username || 'member'}</td>
                        <td style={{ maxWidth: 420 }}>{p.headline || '—'}</td>
                        <td>
                          <span className="adminy-pill">{p.category || 'General'}</span>
                        </td>
                        <td>
                          {p.likes_count} likes · {p.comments_count} comments
                          {p.has_image ? ' · 🖼 Image' : ''}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.created_at)}</td>
                        <td>
                          <button
                            type="button"
                            className="adminy-btn is-danger"
                            disabled={busyAction === 'soft_delete_post'}
                            onClick={() =>
                              runAction(
                                { action: 'soft_delete_post', postId: p.id },
                                'Removed post cleanly'
                              )
                            }
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="adminy-table-wrap">
                <table className="adminy-table">
                  <thead>
                    <tr>
                      <th>Creator</th>
                      <th>Caption / Tag</th>
                      <th>Media</th>
                      <th>Engagement</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.overs || []).map((o) => (
                      <tr key={o.id}>
                        <td>@{o.author_username || 'creator'}</td>
                        <td style={{ maxWidth: 380 }}>
                          <div>{o.caption || '—'}</div>
                          {o.tag && <span style={{ color: '#7dd3fc', fontSize: 11.5 }}>{o.tag}</span>}
                        </td>
                        <td>
                          {o.media_url ? (
                            <a
                              href={o.media_url}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#60a5fa', fontWeight: 700 }}
                            >
                              {o.media_type || 'video'} ({Math.round(o.duration_seconds || 0)}s) ↗
                            </a>
                          ) : (
                            <span>{o.media_type || 'media'}</span>
                          )}
                        </td>
                        <td>
                          {o.likes_count} likes · {o.comments_count} comments
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {data && activeTab === 'deals' && (
          <>
          <section className="adminy-two-col">
            <div>
              <div className="adminy-filter-row">
                <span className="adminy-label">Brand Deals ({fmtInt(ov.totalDeals)})</span>
                <span className="adminy-pill is-live">Active: {fmtInt(ov.activeDeals)}</span>
              </div>
              <div className="adminy-table-wrap">
                <table className="adminy-table">
                  <thead>
                    <tr>
                      <th>Brand</th>
                      <th>Payout</th>
                      <th>Apps</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.deals || []).map((d) => (
                      <tr key={d.id}>
                        <td>
                          <strong style={{ color: '#fff', display: 'block' }}>{d.brand_name}</strong>
                          <span style={{ color: '#94a3b8', fontSize: 11.5 }}>{d.headline}</span>
                        </td>
                        <td>{d.payment_amount}</td>
                        <td>{d.applications_count}</td>
                        <td>
                          <span className={`adminy-pill ${d.is_active ? 'is-live' : ''}`}>
                            {d.is_active ? 'Active' : 'Paused'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="adminy-filter-row">
                <span className="adminy-label">
                  User Feedback &amp; Support ({fmtInt(ov.totalFeedback)})
                </span>
                <span className="adminy-pill is-warn">Avg Rating ★ {ov.avgFeedbackRating}</span>
              </div>
              <div className="adminy-table-wrap">
                <table className="adminy-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Kind</th>
                      <th>Rating</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!data.feedback || data.feedback.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ color: '#64748b' }}>
                          No feedback messages submitted yet.
                        </td>
                      </tr>
                    ) : (
                      data.feedback.map((f) => (
                        <tr key={f.id}>
                          <td>@{f.username || 'guest'}</td>
                          <td>{f.kind}</td>
                          <td>{f.rating ? `★ ${f.rating}` : '—'}</td>
                          <td>{f.message}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section style={{ marginTop: 18 }}>
            <div className="adminy-filter-row">
              <span className="adminy-label">
                Recent Deal Applications ({fmtInt(ov.totalDealApplications)})
              </span>
              <span className="adminy-pill is-warn">
                Pending: {fmtInt(ov.pendingDealApplications)}
              </span>
            </div>
            <div className="adminy-table-wrap">
              <table className="adminy-table">
                <thead>
                  <tr>
                    <th>Applicant</th>
                    <th>Brand / Deal</th>
                    <th>Payout</th>
                    <th>Status</th>
                    <th>Applied</th>
                  </tr>
                </thead>
                <tbody>
                  {!data.dealApplications || data.dealApplications.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ color: '#64748b' }}>
                        No deal applications submitted yet.
                      </td>
                    </tr>
                  ) : (
                    data.dealApplications.map((a) => (
                      <tr key={a.id}>
                        <td>@{a.applicant_username || 'creator'}</td>
                        <td>
                          <strong style={{ color: '#fff' }}>{a.brand_name || a.deal_id}</strong>
                          <span style={{ display: 'block', color: '#94a3b8', fontSize: 11.5 }}>
                            {a.headline || ''}
                          </span>
                        </td>
                        <td>{a.payment_amount || '—'}</td>
                        <td>
                          <span className="adminy-pill">{a.status}</span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(a.created_at)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          </>
        )}

        {data && activeTab === 'infra' && (
          <section className="adminy-kpi-grid">
            <div className="adminy-card">
              <div className="adminy-card-head">
                <span className="adminy-label">RTC Server Runtime</span>
                <span className="adminy-pill is-live">Up {fmtUptime(infra.serverUptimeSec)}</span>
              </div>
              <div className="adminy-mid-val">{fmtInt(infra.rssMb)} MB RSS</div>
              <div className="adminy-meta-row">
                <span>
                  Heap: <strong>{fmtInt(infra.heapUsedMb)}/{fmtInt(infra.heapTotalMb)} MB</strong>
                </span>
                <span>
                  Node: <strong>{infra.nodeVersion}</strong>
                </span>
              </div>
            </div>

            <div className="adminy-card">
              <div className="adminy-card-head">
                <span className="adminy-label">WebSocket &amp; Mediasoup</span>
                <span className={`adminy-pill ${infra.mediasoupActive ? 'is-live' : ''}`}>
                  {infra.mediasoupActive ? 'SFU Active' : 'SFU Idle'}
                </span>
              </div>
              <div className="adminy-mid-val">{fmtInt(infra.wsConnections)} Clients</div>
              <div className="adminy-meta-row">
                <span>
                  Topics: <strong>{fmtInt(infra.wsTopics)}</strong>
                </span>
                <span>
                  Events: <strong>{fmtInt(infra.wsEventsTotal)}</strong>
                </span>
                <span>
                  Rate Drops: <strong>{fmtInt(infra.wsRateLimitedDrops)}</strong>
                </span>
                <span>
                  Routers: <strong>{fmtInt(infra.mediasoupRouters)}</strong>
                </span>
              </div>
            </div>

            <div className="adminy-card">
              <div className="adminy-card-head">
                <span className="adminy-label">PostgreSQL &amp; Redis</span>
                <span className={`adminy-pill ${infra.redisConnected ? 'is-live' : 'is-warn'}`}>
                  {infra.redisConnected ? 'Redis Connected' : 'Redis Off'}
                </span>
              </div>
              <div className="adminy-mid-val">{infra.dbSizePretty || '—'}</div>
              <div className="adminy-meta-row">
                <span>
                  DB Conns: <strong>{fmtInt(infra.dbConnections)}</strong>
                </span>
                <span>
                  Redis Keys: <strong>{infra.redisKeys !== null ? fmtInt(infra.redisKeys) : '—'}</strong>
                </span>
                <span>
                  PG: <strong>{String(infra.postgresVersion || '').split(' ')[0]}</strong>
                </span>
              </div>
            </div>

            <div className="adminy-card">
              <div className="adminy-card-head">
                <span className="adminy-label">R2 Storage &amp; Push</span>
                <span className={`adminy-pill ${pushMetrics.fcmConfigured ? 'is-live' : 'is-warn'}`}>
                  {pushMetrics.fcmConfigured ? 'FCM Ready' : 'FCM Off'}
                </span>
              </div>
              <div className="adminy-mid-val">
                {infra.r2Configured ? `R2: ${infra.r2Bucket}` : 'Local Fallback'}
              </div>
              <div className="adminy-meta-row">
                <span>
                  FCM Sent/Err: <strong>{fmtInt(pushMetrics.fcmSent)}/{fmtInt(pushMetrics.fcmErrors)}</strong>
                </span>
                <span>
                  Outbox P/F: <strong>{fmtInt(ov.outboxPending)}/{fmtInt(ov.outboxFailed)}</strong>
                </span>
              </div>
            </div>
          </section>
        )}
      </div>

      {topupUser && (
        <div
          className="adminy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Admin Diamond Top-Up"
          onClick={() => {
            if (busyAction !== 'grant_diamonds') setTopupUser(null);
          }}
        >
          <div className="adminy-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="adminy-card-head">
              <div>
                <h2 style={{ margin: 0, fontSize: 17, color: '#fff' }}>
                  Credit Diamonds to @{topupUser.username || topupUser.full_name}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#94a3b8' }}>
                  Current balance: <strong style={{ color: '#38bdf8' }}>💎 {fmtInt(topupUser.diamonds ?? 0)}</strong> · Updates user in real time
                </p>
              </div>
              <button
                type="button"
                className="adminy-btn"
                onClick={() => setTopupUser(null)}
                disabled={busyAction === 'grant_diamonds'}
              >
                Close
              </button>
            </div>

            <div className="adminy-preset-row">
              {[1000, 10000, 50000, 100000, 500000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  className={`adminy-chip ${Number(topupAmount) === amt ? 'active' : ''}`}
                  onClick={() => setTopupAmount(String(amt))}
                >
                  +{fmtInt(amt)} 💎
                </button>
              ))}
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="adminy-label">Custom Diamond Amount</span>
              <input
                type="number"
                min="1"
                max="10000000"
                step="1"
                className="adminy-lock-input"
                value={topupAmount}
                onChange={(e) => setTopupAmount(e.target.value)}
                placeholder="Enter diamonds (e.g. 50000)"
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="adminy-btn"
                onClick={() => setTopupUser(null)}
                disabled={busyAction === 'grant_diamonds'}
              >
                Cancel
              </button>
              <button
                type="button"
                className="adminy-btn is-primary"
                disabled={busyAction === 'grant_diamonds' || !(Number(topupAmount) >= 1)}
                onClick={async () => {
                  const amt = Math.floor(Number(topupAmount) || 0);
                  if (amt < 1) return;
                  const target = topupUser;
                  await runAction(
                    { action: 'grant_diamonds', userId: target.id, amount: amt },
                    `Credited +${fmtInt(amt)} 💎 to @${target.username || target.full_name} (realtime push sent)`
                  );
                  setTopupUser(null);
                }}
              >
                {busyAction === 'grant_diamonds'
                  ? 'Crediting...'
                  : `Credit +${fmtInt(Math.max(0, Math.floor(Number(topupAmount) || 0)))} 💎`}
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="adminy-toast" role="status">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
