import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import {
  fetchLivePermissionsSnapshot,
  getVisiblePermissionCatalog,
  openSystemSettingsForPermission,
  requestAllRuntimePermissions,
  togglePermissionFromSettings,
} from '../services/permissionsService';
import { callNativeBridge } from '../utils/callNativeBridge';
import {
  enrollBiometricPasskey,
  isPlatformBiometricAvailable,
  submitUserFeedback,
  updateProfileDetailsInDb,
} from '../services/settingsService';
import { compressImageFile } from '../utils/imageCompress';
import {
  triggerLightHaptic,
  triggerMediumHaptic,
  triggerSuccessHaptic,
} from '../utils/nativeBridge';
import {
  fetchBlockedUsersForCalls,
  fetchCallPrivacySettings,
  saveCallPrivacySettings,
  unblockUserForCalls,
} from '../services/callEngine';
import { playNotificationSound } from '../services/soundService';
import BadgesPage from './BadgesPage';
import { BackTriangleIcon, SearchIcon } from './Icons';
import PasscodeLockScreen from './PasscodeLockScreen';

const PLAN_OPTIONS = [
  {
    id: 'free',
    name: 'Starter Free',
    price: '$0 / mo',
    desc: 'Core feed, direct chat, company founder badge & comments.',
  },
  {
    id: 'pro',
    name: 'Handover Pro',
    price: '$9 / mo',
    desc: 'AI audience insights, verified creator boosts, and priority discovery.',
  },
  {
    id: 'founder_pro',
    name: 'Founder Studio',
    price: '$24 / mo',
    desc: 'Brand campaign analytics, team seats, and highlighted founder card.',
  },
];

const LANGUAGES = [
  { name: 'English', native: 'English (US)' },
  { name: 'Hindi', native: 'हिन्दी' },
  { name: 'Spanish', native: 'Español' },
  { name: 'French', native: 'Français' },
  { name: 'German', native: 'Deutsch' },
  { name: 'Japanese', native: '日本語' },
];

function ChevronRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 6L15 12L9 18"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`settings-switch ${checked ? 'is-on' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
    >
      <span className="settings-switch-thumb" />
    </button>
  );
}

function SettingIcon({ name }) {
  const stroke = 'currentColor';
  switch (name) {
    case 'gear':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="3" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.02 1.51 1.08H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            stroke={stroke}
            strokeWidth="1.6"
          />
        </svg>
      );
    case 'card':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <rect x="2.5" y="5" width="19" height="14" rx="3" stroke={stroke} strokeWidth="1.8" />
          <path d="M2.5 10H21.5" stroke={stroke} strokeWidth="1.8" />
          <path d="M6.5 14.5H10.5" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'badge':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="9" r="5.5" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M8.5 14L7 21L12 18.2L17 21L15.5 14"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'haptic':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <rect x="7" y="4" width="10" height="16" rx="2.5" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M3.5 8.5L2 10L3.5 11.5L2 13L3.5 14.5M20.5 8.5L22 10L20.5 11.5L22 13L20.5 14.5"
            stroke={stroke}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'sound':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'lock':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <rect x="4" y="10" width="16" height="10" rx="2.5" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M8 10V7a4 4 0 1 1 8 0v3"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="15" r="1.4" fill={stroke} />
        </svg>
      );
    case 'sliders':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 7H20M4 12H20M4 17H20"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="9" cy="7" r="2" fill="#0d1a38" stroke={stroke} strokeWidth="1.8" />
          <circle cx="15" cy="12" r="2" fill="#0d1a38" stroke={stroke} strokeWidth="1.8" />
          <circle cx="10" cy="17" r="2" fill="#0d1a38" stroke={stroke} strokeWidth="1.8" />
        </svg>
      );
    case 'shield':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3L4.5 6.2V11.8C4.5 16.5 7.7 19.9 12 21.2C16.3 19.9 19.5 16.5 19.5 11.8V6.2L12 3Z"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M12 10.5V14.5" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'help':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M9.5 9.5C9.5 8.1 10.6 7 12 7C13.4 7 14.5 8.1 14.5 9.5C14.5 10.9 12 11.4 12 13"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="16.5" r="1" fill={stroke} />
        </svg>
      );
    case 'feedback':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path
            d="M4 5.5C4 4.4 4.9 3.5 6 3.5H18C19.1 3.5 20 4.4 20 5.5V15.5C20 16.6 19.1 17.5 18 17.5H8.5L4 21V5.5Z"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'appearance':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="4.5" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M12 2.5V5M12 19V21.5M4.9 4.9L6.7 6.7M17.3 17.3L19.1 19.1M2.5 12H5M19 12H21.5M4.9 19.1L6.7 17.3M17.3 6.7L19.1 4.9"
            stroke={stroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'language':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke={stroke} strokeWidth="1.8" />
          <path
            d="M3.5 12H20.5M12 3C14.6 5.8 14.6 18.2 12 21M12 3C9.4 5.8 9.4 18.2 12 21"
            stroke={stroke}
            strokeWidth="1.6"
          />
        </svg>
      );
    case 'phone':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path
            d="M6.6 3.5H9.4C9.95 3.5 10.42 3.88 10.54 4.42L11.2 7.4C11.3 7.86 11.12 8.34 10.74 8.62L9.1 9.85C10.15 12.1 11.9 13.85 14.15 14.9L15.38 13.26C15.66 12.88 16.14 12.7 16.6 12.8L19.58 13.46C20.12 13.58 20.5 14.05 20.5 14.6V17.4C20.5 18.56 19.54 19.5 18.38 19.45C10.65 19.08 4.92 13.35 4.55 5.62C4.5 4.46 5.44 3.5 6.6 3.5Z"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'permissions':
      return (
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3L4.5 6.2V11.8C4.5 16.5 7.7 19.9 12 21.2C16.3 19.9 19.5 16.5 19.5 11.8V6.2L12 3Z"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M9 12.2L11.2 14.4L15.4 10"
            stroke={stroke}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return null;
  }
}

export default function SettingsScreen({
  currentUser,
  roleDetails,
  settings,
  onUpdateSettings,
  onProfileUpdated,
  onTriggerLockTest,
  onBack,
  onLogout,
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [activeSheet, setActiveSheet] = useState(null); // null | edit-profile | passcode | plan | preferences | permissions | calls | privacy | support | feedback | language
  const [badgesPageOpen, setBadgesPageOpen] = useState(false);
  const [passcodeSetupOpen, setPasscodeSetupOpen] = useState(false);
  const [pendingBioEnable, setPendingBioEnable] = useState(false);
  const [permSnapshot, setPermSnapshot] = useState(null);
  const [permBusyId, setPermBusyId] = useState(null);
  const [toastMsg, setToastMsg] = useState('');

  const permissionItems = useMemo(() => getVisiblePermissionCatalog(), []);

  const refreshPermissions = useCallback(async () => {
    const snap = await fetchLivePermissionsSnapshot(settings).catch(() => null);
    if (snap) setPermSnapshot(snap);
    return snap;
  }, [settings]);

  useEffect(() => {
    refreshPermissions();
    let nativeHandle = null;
    if (callNativeBridge.isSupported()) {
      callNativeBridge.onPermissionsChanged(() => refreshPermissions()).then((h) => {
        nativeHandle = h;
      });
    }
    const onResume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshPermissions();
      }
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      nativeHandle?.remove?.();
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [refreshPermissions]);

  const grantedPermCount = useMemo(() => {
    if (!permSnapshot) return null;
    return permissionItems.filter((item) => Boolean(permSnapshot.effective?.[item.id])).length;
  }, [permSnapshot, permissionItems]);

  const osNotifPerm = permSnapshot?.os?.notifications
    ? 'granted'
    : permSnapshot?.state?.notifications === 'denied'
      ? 'denied'
      : 'default';
  const [callPrivacy, setCallPrivacy] = useState({
    allow_voice_calls: settings.allowVoiceCalls !== false,
    who_can_call: settings.whoCanCall || 'everyone',
    call_notifications_enabled: settings.callNotificationsEnabled !== false,
    call_ringtone_enabled: settings.callRingtoneEnabled !== false,
    call_vibration_enabled: settings.callVibrationEnabled !== false,
    call_lockscreen_preview: settings.callLockscreenPreview !== false,
  });
  const [blockedUsers, setBlockedUsers] = useState([]);

  // Edit profile form state
  const avatarInputRef = useRef(null);
  const [editName, setEditName] = useState(currentUser?.name || '');
  const [editBio, setEditBio] = useState(currentUser?.bio || '');
  const [editAvatar, setEditAvatar] = useState(
    currentUser?.avatar || avatarDefault
  );
  const [editCompany, setEditCompany] = useState(roleDetails?.companyName || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Feedback / support form state
  const [rating, setRating] = useState(5);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2200);
  };

  const openEditProfile = () => {
    triggerLightHaptic();
    setEditName(currentUser?.name || '');
    setEditBio(currentUser?.bio || '');
    setEditAvatar(currentUser?.avatar || avatarDefault);
    setEditCompany(roleDetails?.companyName || '');
    setActiveSheet('edit-profile');
  };

  const handleAvatarPick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file, 360, 0.8, 45 * 1024);
    if (compressed) {
      setEditAvatar(compressed);
    }
    e.target.value = '';
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!editName.trim() || savingProfile) return;
    triggerLightHaptic();
    const avatarChanged = Boolean(
      editAvatar &&
        editAvatar !== (currentUser?.avatar || avatarDefault) &&
        !String(editAvatar).startsWith('/api/avatar')
    );
    setSavingProfile(true);
    const res = await updateProfileDetailsInDb(currentUser?.id, {
      fullName: editName.trim(),
      bio: editBio.trim(),
      avatarUrl: avatarChanged ? editAvatar : undefined,
      companyName:
        roleDetails?.role === 'founder' ? editCompany.trim() : undefined,
    });
    setSavingProfile(false);
    if (res.ok) {
      triggerSuccessHaptic();
      onProfileUpdated?.({
        name: editName.trim(),
        bio: editBio.trim(),
        avatar: avatarChanged ? editAvatar : currentUser?.avatar || avatarDefault,
        companyName:
          roleDetails?.role === 'founder' ? editCompany.trim() : undefined,
      });
      setActiveSheet(null);
      showToast('Profile saved to database');
    } else {
      showToast(res.error || 'Could not update profile');
    }
  };

  const handleHapticsToggle = async (nextVal) => {
    await onUpdateSettings({ hapticsEnabled: nextVal });
    if (nextVal) {
      triggerMediumHaptic(true);
      showToast('Haptic feedback enabled');
    } else {
      showToast('Haptic feedback muted');
    }
  };

  const handleSoundToggle = async (nextVal) => {
    await onUpdateSettings({ soundEnabled: nextVal });
    if (nextVal) {
      triggerLightHaptic();
      playNotificationSound({ type: 'notification', force: true });
      showToast('Notification sounds enabled');
    } else {
      showToast('Notification sounds muted');
    }
  };

  const handleBiometricToggle = async (nextVal) => {
    triggerLightHaptic();
    if (!nextVal) {
      await onUpdateSettings({ biometricLockEnabled: false });
      showToast('Face ID / Fingerprint lock disabled');
      return;
    }

    // Attempt platform WebAuthn enrollment when available
    let credentialId = settings.biometricCredentialId || '';
    const supported = await isPlatformBiometricAvailable();
    if (supported && !credentialId) {
      const enrolled = await enrollBiometricPasskey({
        username: currentUser?.username,
        displayName: currentUser?.name,
      });
      if (enrolled?.credentialId) {
        credentialId = enrolled.credentialId;
      }
    }

    if (!settings.hasPasscode) {
      setPendingBioEnable(true);
      if (credentialId) {
        await onUpdateSettings({ biometricCredentialId: credentialId });
      }
      setPasscodeSetupOpen(true);
      return;
    }

    await onUpdateSettings({
      biometricLockEnabled: true,
      biometricCredentialId: credentialId,
    });
    triggerSuccessHaptic();
    showToast(
      credentialId
        ? 'Face ID & Passcode lock enabled'
        : '4-digit Passcode App Lock enabled'
    );
  };

  const handlePasscodeSet = async (rawPin) => {
    setPasscodeSetupOpen(false);
    await onUpdateSettings({
      newPasscode: rawPin,
      biometricLockEnabled: pendingBioEnable || settings.biometricLockEnabled,
    });
    setPendingBioEnable(false);
    showToast('Passcode saved & encrypted on server');
  };

  const handleSendFeedback = async (e, kind) => {
    e.preventDefault();
    if (!messageText.trim() || sendingMessage) return;
    triggerLightHaptic();
    setSendingMessage(true);
    const res = await submitUserFeedback({
      profileId: currentUser?.id,
      kind,
      rating: kind === 'feedback' ? rating : null,
      message: messageText.trim(),
    });
    setSendingMessage(false);
    if (res.ok) {
      triggerSuccessHaptic();
      setMessageText('');
      setActiveSheet(null);
      showToast(
        kind === 'support'
          ? 'Support request submitted'
          : 'Thank you for your feedback!'
      );
    } else {
      showToast(res.error || 'Could not send right now');
    }
  };

  const matchesQuery = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return (label) => !q || label.toLowerCase().includes(q);
  }, [searchText]);

  const currentPlanLabel =
    PLAN_OPTIONS.find((p) => p.id === settings.planTier)?.name || 'Starter Free';

  if (badgesPageOpen) {
    return (
      <BadgesPage
        showBadges={settings.showBadges}
        onToggleShowBadges={(val) => onUpdateSettings({ showBadges: val })}
        onBack={() => setBadgesPageOpen(false)}
      />
    );
  }

  return (
    <section className="settings-screen" aria-label="Settings">
      <div className="settings-glow" aria-hidden="true" />

      {/* Top Navigation */}
      <header className="settings-top-bar">
        <button
          type="button"
          className="settings-circle-btn"
          onClick={() => {
            triggerLightHaptic();
            onBack();
          }}
          aria-label="Back to profile"
        >
          <BackTriangleIcon />
        </button>

        <h1 className="settings-top-title">Profile &amp; Settings</h1>

        <button
          type="button"
          className="settings-circle-btn"
          onClick={() => {
            triggerLightHaptic();
            setSearchOpen((prev) => !prev);
            setSearchText('');
          }}
          aria-label="Search settings"
        >
          <SearchIcon />
        </button>
      </header>

      {searchOpen && (
        <div className="settings-search-wrap">
          <input
            type="text"
            className="settings-search-input"
            placeholder="Search passcode, haptics, plan, language..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            autoFocus
          />
        </div>
      )}

      {/* Scrollable Settings Cards */}
      <div className="settings-scroll">
        {/* User Summary Card */}
        <button
          type="button"
          className="settings-profile-card"
          onClick={openEditProfile}
        >
          <img
            src={currentUser?.avatar || avatarDefault}
            alt={currentUser?.name || 'User'}
            className="settings-profile-avatar"
          />
          <div className="settings-profile-meta">
            <div className="settings-profile-name-row">
              <span className="settings-profile-name">
                {currentUser?.name || 'Handover Member'}
              </span>
              {roleDetails?.role === 'founder' &&
                (roleDetails?.companyLogoUrl ? (
                  <img
                    src={roleDetails.companyLogoUrl}
                    alt={roleDetails.companyName || 'Founder'}
                    className="feed-founder-badge"
                  />
                ) : null)}
            </div>
            <span className="settings-profile-sub">
              @{currentUser?.username || 'member'} · {currentPlanLabel}
            </span>
          </div>
          <span className="settings-row-chevron">
            <ChevronRight />
          </span>
        </button>

        {/* Upgrade to Pro Banner */}
        <div className="settings-pro-banner">
          <div className="settings-pro-sparkle" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8L12 2Z"
                fill="url(#proSparkleGrad)"
              />
              <defs>
                <linearGradient id="proSparkleGrad" x1="2" y1="2" x2="22" y2="22">
                  <stop stopColor="#60A5FA" />
                  <stop offset="1" stopColor="#1A66FF" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div className="settings-pro-copy">
            <div className="settings-pro-title">
              {settings.planTier === 'free'
                ? 'Upgrade to Pro'
                : `${currentPlanLabel} Active`}
            </div>
            <div className="settings-pro-desc">
              Unlock analytics insights, custom badges &amp; priority founder reach.
            </div>
          </div>
          <button
            type="button"
            className="settings-pro-btn"
            onClick={() => {
              triggerLightHaptic();
              setActiveSheet('plan');
            }}
          >
            <span>{settings.planTier === 'free' ? 'Upgrade' : 'Manage'}</span>
            <ChevronRight />
          </button>
        </div>

        {/* Group 1: Security, Plan, Badges, Haptics, Biometric */}
        <div className="settings-section-label">Account &amp; Security</div>
        <div className="settings-card-group">
          {matchesQuery('passcode security lock settings') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setActiveSheet('passcode');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="gear" />
              </span>
              <span className="settings-row-label">Passcode &amp; App Lock</span>
              <span className="settings-row-value">
                {settings.hasPasscode ? 'Set' : 'Off'}
              </span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('plan subscription pro pricing') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setActiveSheet('plan');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="card" />
              </span>
              <span className="settings-row-label">Plan &amp; Subscription</span>
              <span className="settings-row-value">{currentPlanLabel}</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('badges founder verification') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setBadgesPageOpen(true);
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="badge" />
              </span>
              <span className="settings-row-label">Badges</span>
              <span className="settings-row-value">
                {settings.showBadges ? 'Visible' : 'Hidden'}
              </span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('haptics vibration feedback') && (
            <div
              className="settings-row"
              onClick={() => handleHapticsToggle(!settings.hapticsEnabled)}
            >
              <span className="settings-row-icon">
                <SettingIcon name="haptic" />
              </span>
              <span className="settings-row-label">Haptic Feedback</span>
              <ToggleSwitch
                checked={settings.hapticsEnabled}
                onChange={handleHapticsToggle}
                label="Toggle haptic feedback"
              />
            </div>
          )}

          {matchesQuery('sound audio chime notification sound') && (
            <div
              className="settings-row"
              onClick={() => handleSoundToggle(settings.soundEnabled === false ? true : false)}
            >
              <span className="settings-row-icon">
                <SettingIcon name="sound" />
              </span>
              <span className="settings-row-label">Notification Sound</span>
              <ToggleSwitch
                checked={settings.soundEnabled !== false}
                onChange={handleSoundToggle}
                label="Toggle notification sound"
              />
            </div>
          )}

          {matchesQuery('enable finger print face id biometric lock') && (
            <div
              className="settings-row"
              onClick={() =>
                handleBiometricToggle(!settings.biometricLockEnabled)
              }
            >
              <span className="settings-row-icon">
                <SettingIcon name="lock" />
              </span>
              <span className="settings-row-label">
                Enable Finger Print / Face ID
              </span>
              <ToggleSwitch
                checked={settings.biometricLockEnabled}
                onChange={handleBiometricToggle}
                label="Toggle Fingerprint or Face ID lock"
              />
            </div>
          )}
        </div>

        {/* Group 2: Appearance, Preferences, Privacy, Help */}
        <div className="settings-section-label">Preferences &amp; Support</div>
        <div className="settings-card-group">
          {matchesQuery('appearance theme dark mode light mode') && (
            <div className="settings-row settings-theme-row">
              <span className="settings-row-icon">
                <SettingIcon name="appearance" />
              </span>
              <span className="settings-row-label">Appearance</span>
              <div
                className="settings-theme-segment"
                role="group"
                aria-label="Theme mode"
              >
                {['dark', 'light'].map((mode) => {
                  const active = (settings.themeMode || 'dark') === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      className={`settings-theme-opt ${active ? 'active' : ''}`}
                      onClick={async () => {
                        if (active) return;
                        triggerLightHaptic();
                        await onUpdateSettings({ themeMode: mode });
                        showToast(
                          mode === 'light'
                            ? 'Light mode enabled'
                            : 'Dark mode enabled'
                        );
                      }}
                      aria-pressed={active}
                    >
                      {mode === 'light' ? 'Light' : 'Dark'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {matchesQuery('app permissions notifications mic microphone camera location media photos bluetooth battery lockscreen') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                refreshPermissions();
                setActiveSheet('permissions');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="permissions" />
              </span>
              <span className="settings-row-label">App Permissions</span>
              <span className="settings-row-value">
                {grantedPermCount === null
                  ? 'Manage'
                  : grantedPermCount === permissionItems.length
                    ? 'All Allowed'
                    : `${grantedPermCount}/${permissionItems.length} On`}
              </span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('voice calls privacy ringtone vibration blocked lockscreen') && (
            <button
              type="button"
              className="settings-row"
              onClick={async () => {
                triggerLightHaptic();
                setActiveSheet('calls');
                const [cp, blocked] = await Promise.all([
                  fetchCallPrivacySettings(),
                  fetchBlockedUsersForCalls(),
                ]);
                if (cp) setCallPrivacy(cp);
                setBlockedUsers(blocked);
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="phone" />
              </span>
              <span className="settings-row-label">Voice Calls &amp; Privacy</span>
              <span className="settings-row-value">
                {callPrivacy.allow_voice_calls ? 'On' : 'Off'}
              </span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('preferences notifications privacy autoplay') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setActiveSheet('preferences');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="sliders" />
              </span>
              <span className="settings-row-label">Preferences</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('privacy policy security data') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setActiveSheet('privacy');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="shield" />
              </span>
              <span className="settings-row-label">Privacy Policy</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('help support faq contact') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setMessageText('');
                setActiveSheet('support');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="help" />
              </span>
              <span className="settings-row-label">Help &amp; Support</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}
        </div>

        {/* Group 3: Feedback & Language */}
        <div className="settings-section-label">Feedback &amp; App</div>
        <div className="settings-card-group">
          {matchesQuery('feedback rating review') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setMessageText('');
                setActiveSheet('feedback');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="feedback" />
              </span>
              <span className="settings-row-label">Feedback</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}

          {matchesQuery('language english translation') && (
            <button
              type="button"
              className="settings-row"
              onClick={() => {
                triggerLightHaptic();
                setActiveSheet('language');
              }}
            >
              <span className="settings-row-icon">
                <SettingIcon name="language" />
              </span>
              <span className="settings-row-label">Language</span>
              <span className="settings-row-value">{settings.language}</span>
              <span className="settings-row-chevron">
                <ChevronRight />
              </span>
            </button>
          )}
        </div>

        {/* Log out row */}
        {matchesQuery('log out logout sign out account exit') && (
          <div className="settings-card-group">
            <button
              type="button"
              className="settings-row settings-logout-row"
              onClick={() => {
                triggerLightHaptic();
                onLogout?.();
              }}
            >
              <span className="settings-row-label">Log out</span>
            </button>
          </div>
        )}
      </div>

      {/* Sub-sheets */}
      {activeSheet && (
        <div
          className="settings-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveSheet(null)}
        >
          <div className="settings-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="settings-sheet-handle" />

            {activeSheet === 'edit-profile' && (
              <form className="settings-sheet-body" onSubmit={handleSaveProfile}>
                <h2 className="settings-sheet-title">Edit Profile</h2>

                <div className="settings-edit-avatar-row">
                  <img
                    src={editAvatar}
                    alt="Profile avatar"
                    className="settings-edit-avatar"
                  />
                  <button
                    type="button"
                    className="settings-secondary-btn"
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    Change photo
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={handleAvatarPick}
                  />
                </div>

                <label className="settings-input-label">
                  Full name
                  <input
                    type="text"
                    className="settings-sheet-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </label>

                {roleDetails?.role === 'founder' && (
                  <label className="settings-input-label">
                    Company name
                    <input
                      type="text"
                      className="settings-sheet-input"
                      value={editCompany}
                      onChange={(e) => setEditCompany(e.target.value)}
                    />
                  </label>
                )}

                <label className="settings-input-label">
                  Bio
                  <textarea
                    rows={3}
                    className="settings-sheet-textarea"
                    placeholder="Share a short bio..."
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                  />
                </label>

                <button
                  type="submit"
                  className="onboarding-next-btn"
                  disabled={savingProfile}
                >
                  <span className="onboarding-next-label">
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </span>
                </button>
              </form>
            )}

            {activeSheet === 'passcode' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Passcode &amp; App Lock</h2>
                <p className="settings-sheet-desc">
                  Protect Handover with a 4-digit passcode and Face ID /
                  Fingerprint unlock whenever you open the app.
                </p>

                <div className="settings-sheet-actions-stack">
                  <button
                    type="button"
                    className="onboarding-next-btn"
                    onClick={() => {
                      triggerLightHaptic();
                      setActiveSheet(null);
                      setPasscodeSetupOpen(true);
                    }}
                  >
                    <span className="onboarding-next-label">
                      {settings.hasPasscode
                        ? 'Change 4-Digit Passcode'
                        : 'Set 4-Digit Passcode'}
                    </span>
                  </button>

                  {settings.hasPasscode && (
                    <>
                      <button
                        type="button"
                        className="settings-secondary-btn full"
                        onClick={() => {
                          triggerLightHaptic();
                          setActiveSheet(null);
                          onTriggerLockTest?.();
                        }}
                      >
                        Lock App Now (Test Lock Screen)
                      </button>

                      <button
                        type="button"
                        className="settings-danger-btn"
                        onClick={async () => {
                          triggerLightHaptic();
                          await onUpdateSettings({
                            clearPasscode: true,
                            biometricLockEnabled: false,
                          });
                          setActiveSheet(null);
                          showToast('Passcode & app lock removed');
                        }}
                      >
                        Remove Passcode
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {activeSheet === 'plan' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Plan &amp; Subscription</h2>
                <div className="settings-plan-list">
                  {PLAN_OPTIONS.map((plan) => {
                    const selected = settings.planTier === plan.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        className={`settings-plan-card ${selected ? 'selected' : ''}`}
                        onClick={async () => {
                          triggerSuccessHaptic();
                          await onUpdateSettings({ planTier: plan.id });
                          showToast(`Switched to ${plan.name}`);
                        }}
                      >
                        <div className="settings-plan-top">
                          <span className="settings-plan-name">{plan.name}</span>
                          <span className="settings-plan-price">{plan.price}</span>
                        </div>
                        <p className="settings-plan-desc">{plan.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSheet === 'badges' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Your Badges</h2>
                <div className="settings-badges-grid">
                  <div className="settings-badge-item">
                    <span className="settings-badge-pill blue">Early Adopter</span>
                    <p>Joined Handover Founding Wave</p>
                  </div>
                  <div className="settings-badge-item">
                    <span className="settings-badge-pill">
                      {roleDetails?.role === 'founder'
                        ? `Founder · ${roleDetails.companyName || 'Company'}`
                        : 'Verified Creator'}
                    </span>
                    <p>Shown beside your name on posts &amp; comments</p>
                  </div>
                </div>

                <div
                  className="settings-pref-row"
                  onClick={async () => {
                    triggerLightHaptic();
                    await onUpdateSettings({
                      showBadges: !settings.showBadges,
                    });
                  }}
                >
                  <span>Display badges publicly</span>
                  <ToggleSwitch
                    checked={settings.showBadges}
                    onChange={(val) => onUpdateSettings({ showBadges: val })}
                    label="Display badges publicly"
                  />
                </div>
              </div>
            )}

            {activeSheet === 'permissions' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">App Permissions</h2>
                <p className="settings-sheet-desc">
                  Enable or disable permissions for Handover in real time. Turning a permission off stops access immediately in the app (and pauses server push for Notifications).
                </p>

                {permSnapshot && grantedPermCount < permissionItems.length && (
                  <button
                    type="button"
                    className="onboarding-next-btn"
                    style={{ marginBottom: 14 }}
                    disabled={permBusyId === 'all'}
                    onClick={async () => {
                      triggerLightHaptic();
                      setPermBusyId('all');
                      const nextSnap = await requestAllRuntimePermissions(onUpdateSettings).catch(() => null);
                      setPermBusyId(null);
                      if (nextSnap) setPermSnapshot(nextSnap);
                      showToast('Permissions refreshed');
                    }}
                  >
                    <span className="onboarding-next-label">
                      {permBusyId === 'all' ? 'Requesting Permissions...' : 'Allow Missing Runtime Permissions'}
                    </span>
                  </button>
                )}

                <div className="perm-settings-list">
                  {permissionItems.map((item) => {
                    const effectiveOn = Boolean(permSnapshot?.effective?.[item.id]);
                    const osOn = Boolean(permSnapshot?.os?.[item.id]);
                    const appOn = permSnapshot?.app?.[item.id] !== false;
                    const rawState = permSnapshot?.state?.[item.id] || 'prompt';
                    const isNative = Boolean(permSnapshot?.native);

                    const statusLabel = item.specialOsOnly
                      ? osOn
                        ? item.id === 'batteryOptimization'
                          ? 'Unrestricted'
                          : 'Allowed'
                        : 'Needs Setup'
                      : effectiveOn
                        ? 'Allowed'
                        : !appOn
                          ? 'Disabled in App'
                          : rawState === 'denied'
                            ? 'Blocked in OS'
                            : 'Tap to Allow';

                    const badgeTone = effectiveOn
                      ? 'is-granted'
                      : !appOn
                        ? 'is-off'
                        : 'is-denied';

                    const handlePermToggle = async (nextVal) => {
                      triggerLightHaptic();
                      setPermBusyId(item.id);
                      const res = await togglePermissionFromSettings({
                        permId: item.id,
                        enable: nextVal,
                        currentSettings: settings,
                        onUpdateSettings,
                      }).catch(() => null);
                      setPermBusyId(null);
                      if (res?.snapshot) setPermSnapshot(res.snapshot);
                      else refreshPermissions();
                      if (res?.message) showToast(res.message);
                    };

                    return (
                      <div key={item.id} className="perm-settings-row">
                        <div className="perm-settings-main">
                          <div className="perm-settings-title-line">
                            <span className="settings-pref-title">{item.title}</span>
                            <span className={`perm-status-pill ${badgeTone}`}>
                              {statusLabel}
                            </span>
                          </div>
                          <div className="settings-pref-desc">{item.desc}</div>

                          {isNative && (
                            <div className="perm-settings-meta-row">
                              <span className="perm-os-label">
                                {item.specialOsOnly
                                  ? osOn
                                    ? 'Android system setting active'
                                    : 'Tap switch to open Android system setting'
                                  : osOn
                                    ? appOn
                                      ? 'OS access allowed'
                                      : 'OS access still on · Disabled in Handover'
                                    : 'OS permission currently off'}
                              </span>
                              {(item.specialOsOnly || !appOn || !osOn) && (
                                <button
                                  type="button"
                                  className="perm-system-link-btn"
                                  onClick={async () => {
                                    triggerLightHaptic();
                                    await openSystemSettingsForPermission(item.id);
                                  }}
                                >
                                  System Settings
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <ToggleSwitch
                          checked={item.specialOsOnly ? osOn : effectiveOn}
                          onChange={handlePermToggle}
                          label={`Toggle ${item.title}`}
                        />
                      </div>
                    );
                  })}
                </div>

                {permSnapshot?.native && (
                  <button
                    type="button"
                    className="settings-secondary-btn full"
                    style={{ marginTop: 14 }}
                    onClick={() => {
                      triggerLightHaptic();
                      callNativeBridge.openAppSettings().catch(() => {});
                    }}
                  >
                    Open Android App Info &amp; OS Permissions
                  </button>
                )}
              </div>
            )}

            {activeSheet === 'calls' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Voice Calls &amp; Privacy</h2>

                {[
                  {
                    key: 'allow_voice_calls',
                    localKey: 'allowVoiceCalls',
                    label: 'Allow Voice Calls',
                    desc: 'Let people call you directly from personal chats',
                  },
                  {
                    key: 'call_notifications_enabled',
                    localKey: 'callNotificationsEnabled',
                    label: 'Incoming Call Notifications',
                    desc: 'Receive high-priority push alerts when the app is closed',
                  },
                  {
                    key: 'call_ringtone_enabled',
                    localKey: 'callRingtoneEnabled',
                    label: 'Call Ringtone',
                    desc: 'Play original Handover ringtone for incoming calls',
                  },
                  {
                    key: 'call_vibration_enabled',
                    localKey: 'callVibrationEnabled',
                    label: 'Call Vibration',
                    desc: 'Vibrate when receiving a voice call',
                  },
                  {
                    key: 'call_lockscreen_preview',
                    localKey: 'callLockscreenPreview',
                    label: 'Show Caller on Lock Screen',
                    desc: 'Display caller name and avatar on lock-screen alerts',
                  },
                ].map((item) => {
                  const val = callPrivacy[item.key] !== false;
                  const toggleCallPref = async (nextVal) => {
                    triggerLightHaptic();
                    setCallPrivacy((prev) => ({ ...prev, [item.key]: nextVal }));
                    await onUpdateSettings({ [item.localKey]: nextVal });
                    await saveCallPrivacySettings({ [item.key]: nextVal });
                  };
                  return (
                    <div
                      key={item.key}
                      className="settings-pref-row"
                      onClick={() => toggleCallPref(!val)}
                    >
                      <div>
                        <div className="settings-pref-title">{item.label}</div>
                        <div className="settings-pref-desc">{item.desc}</div>
                      </div>
                      <ToggleSwitch
                        checked={val}
                        onChange={toggleCallPref}
                        label={item.label}
                      />
                    </div>
                  );
                })}

                <div className="settings-input-label" style={{ marginTop: 12 }}>
                  Who can call me
                  <div className="settings-theme-segment" style={{ marginTop: 8 }}>
                    {[
                      { id: 'everyone', label: 'Everyone' },
                      { id: 'following', label: 'Following' },
                      { id: 'nobody', label: 'Nobody' },
                    ].map((opt) => {
                      const active = (callPrivacy.who_can_call || 'everyone') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`settings-theme-opt ${active ? 'active' : ''}`}
                          onClick={async () => {
                            triggerLightHaptic();
                            setCallPrivacy((prev) => ({ ...prev, who_can_call: opt.id }));
                            await onUpdateSettings({ whoCanCall: opt.id });
                            await saveCallPrivacySettings({ who_can_call: opt.id });
                            showToast(`Caller access: ${opt.label}`);
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {blockedUsers.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div className="settings-pref-title" style={{ marginBottom: 6 }}>
                      Blocked Users ({blockedUsers.length})
                    </div>
                    {blockedUsers.map((u) => (
                      <div key={u.id} className="settings-pref-row">
                        <div>
                          <div className="settings-pref-title">{u.fullName}</div>
                          <div className="settings-pref-desc">@{u.username}</div>
                        </div>
                        <button
                          type="button"
                          className="settings-secondary-btn"
                          onClick={async () => {
                            triggerLightHaptic();
                            await unblockUserForCalls(u.id);
                            setBlockedUsers((prev) => prev.filter((x) => x.id !== u.id));
                            showToast(`Unblocked ${u.fullName}`);
                          }}
                        >
                          Unblock
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSheet === 'preferences' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Preferences</h2>
                {[
                  {
                    key: 'notificationsEnabled',
                    label: 'Push Notifications',
                    desc:
                      osNotifPerm === 'granted'
                        ? 'Likes, comments, follows & messages · OS Alerts Allowed'
                        : osNotifPerm === 'denied'
                          ? 'In-app alerts active · Browser OS notifications blocked'
                          : 'Likes, comments, follows & messages · Tap to allow OS alerts',
                  },
                  {
                    key: 'privateAccount',
                    label: 'Private Account',
                    desc: 'Approve followers before they see full activity',
                  },
                  {
                    key: 'autoplayMedia',
                    label: 'Auto-load High-Res Media',
                    desc: 'Sharper feed photos on cellular & Wi-Fi',
                  },
                  {
                    key: 'showActivity',
                    label: 'Show Active Status',
                    desc: 'Let chats know when you were recently active',
                  },
                ].map((item) => {
                  const handleTogglePref = async (nextVal) => {
                    triggerLightHaptic();
                    if (item.key === 'notificationsEnabled') {
                      const res = await togglePermissionFromSettings({
                        permId: 'notifications',
                        enable: nextVal,
                        currentSettings: settings,
                        onUpdateSettings,
                      }).catch(() => null);
                      if (res?.snapshot) setPermSnapshot(res.snapshot);
                      if (res?.message) showToast(res.message);
                      return;
                    }
                    await onUpdateSettings({ [item.key]: nextVal });
                  };

                  return (
                    <div
                      key={item.key}
                      className="settings-pref-row"
                      onClick={() => handleTogglePref(!settings[item.key])}
                    >
                      <div>
                        <div className="settings-pref-title">{item.label}</div>
                        <div className="settings-pref-desc">{item.desc}</div>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(settings[item.key])}
                        onChange={handleTogglePref}
                        label={item.label}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {activeSheet === 'privacy' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Privacy Policy</h2>
                <p className="settings-sheet-desc">
                  Handover stores your profile, posts, comments, and preferences
                  securely in encrypted Supabase PostgreSQL tables protected by
                  Row Level Security.
                </p>
                <p className="settings-sheet-desc">
                  Your password and 4-digit passcode are one-way hashed (bcrypt /
                  SHA-256) and are never readable in plaintext. Biometric Face
                  ID / Fingerprint checks remain strictly on your device via
                  WebAuthn.
                </p>
              </div>
            )}

            {activeSheet === 'support' && (
              <form
                className="settings-sheet-body"
                onSubmit={(e) => handleSendFeedback(e, 'support')}
              >
                <h2 className="settings-sheet-title">Help &amp; Support</h2>
                <p className="settings-sheet-desc">
                  Need help with your account, founder badge, or app lock? Send a
                  message directly to our team below.
                </p>
                <textarea
                  rows={4}
                  className="settings-sheet-textarea"
                  placeholder="Describe what you need help with..."
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                />
                <button
                  type="submit"
                  className="onboarding-next-btn"
                  disabled={!messageText.trim() || sendingMessage}
                >
                  <span className="onboarding-next-label">
                    {sendingMessage ? 'Sending...' : 'Send Support Request'}
                  </span>
                </button>
              </form>
            )}

            {activeSheet === 'feedback' && (
              <form
                className="settings-sheet-body"
                onSubmit={(e) => handleSendFeedback(e, 'feedback')}
              >
                <h2 className="settings-sheet-title">Share Feedback</h2>
                <div className="settings-rating-row">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      className={`settings-star-btn ${rating >= star ? 'active' : ''}`}
                      onClick={() => {
                        triggerLightHaptic();
                        setRating(star);
                      }}
                      aria-label={`${star} star rating`}
                    >
                      ★
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  className="settings-sheet-textarea"
                  placeholder="Tell us what you love or want improved..."
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                />
                <button
                  type="submit"
                  className="onboarding-next-btn"
                  disabled={!messageText.trim() || sendingMessage}
                >
                  <span className="onboarding-next-label">
                    {sendingMessage ? 'Submitting...' : 'Submit Feedback'}
                  </span>
                </button>
              </form>
            )}

            {activeSheet === 'language' && (
              <div className="settings-sheet-body">
                <h2 className="settings-sheet-title">Choose Language</h2>
                <div className="settings-lang-list">
                  {LANGUAGES.map((lang) => {
                    const active = settings.language === lang.name;
                    return (
                      <button
                        key={lang.name}
                        type="button"
                        className={`settings-lang-item ${active ? 'active' : ''}`}
                        onClick={async () => {
                          triggerLightHaptic();
                          await onUpdateSettings({ language: lang.name });
                          setActiveSheet(null);
                          showToast(`Language set to ${lang.name}`);
                        }}
                      >
                        <div>
                          <div className="settings-lang-name">{lang.name}</div>
                          <div className="settings-lang-native">{lang.native}</div>
                        </div>
                        {active && <span className="settings-lang-check">✓</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {passcodeSetupOpen && (
        <PasscodeLockScreen
          mode="setup"
          user={currentUser}
          onPasscodeSet={handlePasscodeSet}
          onCancel={() => {
            setPasscodeSetupOpen(false);
            setPendingBioEnable(false);
          }}
        />
      )}

      {toastMsg && (
        <div className="feed-toast" role="status">
          {toastMsg}
        </div>
      )}
    </section>
  );
}
