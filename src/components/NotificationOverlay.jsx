import React from 'react';
import avatarDefault from '../assets/avatar-default.jpg';
import { BellIcon } from './Icons';

const STARTUP_PERMISSION_ROWS = [
  {
    id: 'notifications',
    label: 'Notifications & Incoming Calls',
    desc: 'Receive live voice calls when closed or locked, plus DMs & likes',
  },
  {
    id: 'recordAudio',
    label: 'Microphone',
    desc: 'Required for 1:1 voice calls and Audio Rooms',
  },
  {
    id: 'camera',
    label: 'Camera',
    desc: 'Capture photos and vertical clips for posts & Overs',
  },
  {
    id: 'location',
    label: 'Location',
    desc: 'Location context & nearby discovery features',
  },
];

export function NotificationPermissionPrompt({
  open,
  mode = 'permissions',
  busy = false,
  permissionSnapshot = null,
  onAllow,
  onOpenSystemPermission,
  onDismiss,
}) {
  if (!open) return null;

  const isIosInstall = mode === 'ios-install';
  const isAllPermissions = mode === 'permissions';
  const osState = permissionSnapshot?.os || {};
  const isNative = Boolean(permissionSnapshot?.native);
  const needsLockScreen = isNative && osState.fullScreenIntent === false;
  const needsBattery = isNative && osState.batteryOptimization === false;
  const allCoreRuntimeGranted =
    Boolean(osState.notifications) &&
    Boolean(osState.recordAudio) &&
    Boolean(osState.camera) &&
    Boolean(osState.location);

  if (isAllPermissions) {
    return (
      <div
        className="notif-perm-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-perm-title"
      >
        <div className="notif-perm-card is-permissions-card">
          <div className="notif-perm-icon-ring" aria-hidden="true">
            <BellIcon />
          </div>
          <h2 id="notif-perm-title" className="notif-perm-title">
            {allCoreRuntimeGranted && (needsLockScreen || needsBattery)
              ? 'Lock-Screen Call Setup'
              : 'Allow App Permissions'}
          </h2>
          <p className="notif-perm-desc">
            {allCoreRuntimeGranted && (needsLockScreen || needsBattery)
              ? 'Enable lock-screen & background delivery so incoming calls always ring even when your phone is locked or closed.'
              : 'Grant permissions once for real-time incoming calls (even when locked/off), voice rooms, camera, and location. Manage anytime in Settings.'}
          </p>

          <div className="perm-startup-list">
            {STARTUP_PERMISSION_ROWS.map((row) => {
              const granted = Boolean(osState[row.id]);
              return (
                <div key={row.id} className="perm-startup-row">
                  <div className="perm-startup-copy">
                    <div className="perm-startup-name">{row.label}</div>
                    <div className="perm-startup-sub">{row.desc}</div>
                  </div>
                  <span className={`perm-status-pill ${granted ? 'is-granted' : 'is-pending'}`}>
                    {granted ? 'Allowed' : 'Needed'}
                  </span>
                </div>
              );
            })}

            {isNative && (needsLockScreen || osState.fullScreenIntent) && (
              <div className="perm-startup-row">
                <div className="perm-startup-copy">
                  <div className="perm-startup-name">Lock-Screen Calls</div>
                  <div className="perm-startup-sub">Full-screen incoming ring screen when phone is locked</div>
                </div>
                {osState.fullScreenIntent ? (
                  <span className="perm-status-pill is-granted">Allowed</span>
                ) : (
                  <button
                    type="button"
                    className="perm-inline-action-btn"
                    onClick={() => onOpenSystemPermission?.('fullScreenIntent')}
                  >
                    Allow
                  </button>
                )}
              </div>
            )}

            {isNative && (needsBattery || osState.batteryOptimization) && (
              <div className="perm-startup-row">
                <div className="perm-startup-copy">
                  <div className="perm-startup-name">Background Call Delivery</div>
                  <div className="perm-startup-sub">Bypass Doze so calls ring reliably when app is closed</div>
                </div>
                {osState.batteryOptimization ? (
                  <span className="perm-status-pill is-granted">Unrestricted</span>
                ) : (
                  <button
                    type="button"
                    className="perm-inline-action-btn"
                    onClick={() => onOpenSystemPermission?.('batteryOptimization')}
                  >
                    Allow
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="notif-perm-actions">
            {!(allCoreRuntimeGranted && (needsLockScreen || needsBattery)) ? (
              <button
                type="button"
                className="notif-perm-allow-btn"
                onClick={onAllow}
                disabled={busy}
              >
                {busy ? 'Requesting Permissions...' : 'Allow All Permissions'}
              </button>
            ) : (
              <button
                type="button"
                className="notif-perm-allow-btn"
                onClick={() =>
                  onOpenSystemPermission?.(
                    needsLockScreen ? 'fullScreenIntent' : 'batteryOptimization'
                  )
                }
                disabled={busy}
              >
                {needsLockScreen ? 'Enable Lock-Screen Calls' : 'Enable Background Delivery'}
              </button>
            )}
            <button
              type="button"
              className="notif-perm-later-btn"
              onClick={onDismiss}
              disabled={busy}
            >
              {allCoreRuntimeGranted ? 'Continue to Handover' : 'Set up later in Settings'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="notif-perm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notif-perm-title"
    >
      <div className="notif-perm-card">
        <div className="notif-perm-icon-ring" aria-hidden="true">
          <BellIcon />
        </div>
        <h2 id="notif-perm-title" className="notif-perm-title">
          {isIosInstall
            ? 'Enable iOS Push Notifications'
            : 'Turn on notifications'}
        </h2>
        <p className="notif-perm-desc">
          {isIosInstall
            ? 'To receive real-time APNs alerts on iPhone & iPad for messages, likes, comments, and followers: tap the Share button in Safari, choose "Add to Home Screen", then open Handover from your Home Screen.'
            : 'Allow priority real-time alerts so you know the millisecond someone likes your post, comments, follows you, or sends a message.'}
        </p>

        <div className="notif-perm-actions">
          {isIosInstall ? (
            <button
              type="button"
              className="notif-perm-allow-btn"
              onClick={onDismiss}
            >
              Got it
            </button>
          ) : (
            <>
              <button
                type="button"
                className="notif-perm-allow-btn"
                onClick={onAllow}
                disabled={busy}
              >
                {busy ? 'Enabling...' : 'Allow Notifications'}
              </button>
              <button
                type="button"
                className="notif-perm-later-btn"
                onClick={onDismiss}
                disabled={busy}
              >
                Not now
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function LiveNotificationBanner({
  alert,
  onTap,
  onDismiss,
}) {
  if (!alert) return null;

  const messages =
    Array.isArray(alert.messages) && alert.messages.length > 0
      ? alert.messages
      : [alert.body].filter(Boolean);
  const count = alert.count || messages.length;
  const isMulti = messages.length > 1;

  return (
    <div className="live-notif-banner-wrap" role="status" aria-live="polite">
      <div
        key={alert.bumpKey || alert.id || alert.tag}
        className={`live-notif-banner ${isMulti ? 'is-stacked' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => onTap?.(alert)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onTap?.(alert);
          }
        }}
      >
        <div className="live-notif-avatar-wrap">
          <img
            src={alert.avatar || avatarDefault}
            alt={alert.title}
            className="live-notif-avatar"
          />
          {count > 1 && (
            <span
              className="live-notif-badge-bubble"
              aria-label={`${count} messages`}
            >
              {count}
            </span>
          )}
        </div>

        <div className="live-notif-copy">
          <div className="live-notif-top-row">
            <span className="live-notif-title">{alert.title}</span>
            <span className={`live-notif-pill is-${alert.kind || 'info'}`}>
              {count > 1 ? `${count} new messages` : alert.label || 'Message'}
            </span>
          </div>

          <div className="live-notif-messages-list">
            {messages.slice(-3).map((text, idx, arr) => {
              const isLatest = idx === arr.length - 1;
              return (
                <div
                  key={`${idx}-${text}`}
                  className={`live-notif-msg-item ${
                    isLatest ? 'is-latest' : 'is-prev'
                  }`}
                >
                  {isMulti && <span className="live-notif-msg-bullet">•</span>}
                  <span className="live-notif-msg-text">{text}</span>
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          className="live-notif-close"
          aria-label="Dismiss notification"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss?.();
          }}
        >
          ×
        </button>
      </div>
    </div>
  );
}
