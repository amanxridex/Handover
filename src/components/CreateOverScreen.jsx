import React, { useRef, useState } from 'react';
import { BackTriangleIcon, CloseXIcon } from './Icons';
import { publishOverRecord, uploadOverMedia } from '../services/oversService';
import { getStoredSettings } from '../services/settingsService';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/nativeBridge';

const AUDIO_PRESETS = [
  'Original audio',
  'Studio Pulse · 120 BPM',
  'Late Night Lo-Fi',
  'Tokyo Drift Synth',
];

export default function CreateOverScreen({ currentUser, onBack, onPublished }) {
  const [step, setStep] = useState('pick'); // 'pick' | 'details'
  const [mediaFile, setMediaFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isVideo, setIsVideo] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(15);
  const [muted, setMuted] = useState(false);
  const [caption, setCaption] = useState('');
  const [tag, setTag] = useState('');
  const [audioLabel, setAudioLabel] = useState(AUDIO_PRESETS[0]);
  const [shareToFeed, setShareToFeed] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const nextUrl = URL.createObjectURL(file);
    const videoFlag =
      file.type.startsWith('video/') ||
      /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name || '');
    setMediaFile(file);
    setPreviewUrl(nextUrl);
    setIsVideo(videoFlag);
    setDurationSeconds(15);
    e.target.value = '';
  };

  const handlePublish = async (e) => {
    e.preventDefault();
    if (!mediaFile || !previewUrl || publishing) {
      setError('Select a video or photo first.');
      return;
    }
    setPublishing(true);
    setError('');
    try {
      const { publicUrl } = await uploadOverMedia(
        mediaFile,
        currentUser?.id || currentUser?.username || 'creator'
      );
      const created = await publishOverRecord({
        authorId: currentUser?.id || null,
        authorName: currentUser?.fullName || currentUser?.name || 'Creator',
        authorUsername: currentUser?.username || 'creator',
        authorAvatarUrl: currentUser?.avatar || '',
        authorRole: currentUser?.role || 'creator',
        mediaUrl: publicUrl,
        mediaType: isVideo ? 'video' : 'image',
        caption,
        tag,
        audioLabel,
        durationSeconds,
      });
      triggerSuccessHaptic();
      onPublished?.(created, { shareToFeed });
    } catch (err) {
      setError(err?.message || 'Could not publish Over. Try again.');
      setPublishing(false);
    }
  };

  return (
    <div className="ig-over-screen">
      <input
        id="ig-over-file-input"
        ref={fileInputRef}
        type="file"
        accept="video/*,video/mp4,video/quicktime,video/webm,image/*"
        onChange={handleFileChange}
        className="ig-over-sr-input"
      />

      {step === 'pick' ? (
        <>
          <header className="ig-over-topbar">
            <button
              type="button"
              className="ig-over-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                onBack?.();
              }}
              aria-label="Close"
            >
              <CloseXIcon />
            </button>
            <h1 className="ig-over-title">New Over</h1>
            <button
              type="button"
              className="ig-over-next-btn"
              disabled={!previewUrl}
              onClick={() => {
                triggerLightHaptic();
                setStep('details');
              }}
            >
              Next
            </button>
          </header>

          <div className="ig-over-stage-wrap">
            {previewUrl ? (
              <div className="ig-over-preview-card">
                {isVideo ? (
                  <video
                    src={previewUrl}
                    className="ig-over-preview-media"
                    autoPlay
                    loop
                    playsInline
                    muted={muted}
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0) {
                        setDurationSeconds(Math.round(d));
                      }
                    }}
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Selected Over"
                    className="ig-over-preview-media"
                  />
                )}

                <div className="ig-over-preview-tools">
                  {isVideo && (
                    <button
                      type="button"
                      className="ig-over-tool-pill"
                      onClick={() => {
                        triggerLightHaptic();
                        setMuted((m) => !m);
                      }}
                    >
                      {muted ? 'Unmute' : 'Sound On'}
                    </button>
                  )}
                  <label
                    htmlFor="ig-over-file-input"
                    className="ig-over-tool-pill"
                    onClick={() => triggerLightHaptic()}
                  >
                    Change Clip
                  </label>
                </div>
              </div>
            ) : (
              <label
                htmlFor={getStoredSettings()?.permMediaAllowed === false ? undefined : 'ig-over-file-input'}
                className="ig-over-empty-picker"
                onClick={(e) => {
                  triggerLightHaptic();
                  if (getStoredSettings()?.permMediaAllowed === false) {
                    e.preventDefault();
                    setError('Photos & Media permission is turned off in Settings -> App Permissions.');
                  }
                }}
              >
                <span className="ig-over-picker-circle">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12 5V19M5 12H19"
                      stroke="#FFFFFF"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                <span className="ig-over-picker-title">Select video or photo</span>
                <span className="ig-over-picker-sub">
                  Vertical 9:16 clips look best on Overs
                </span>
              </label>
            )}
          </div>

          <footer className="ig-over-bottom-bar">
            <label
              htmlFor="ig-over-file-input"
              className="ig-over-gallery-btn"
              onClick={() => triggerLightHaptic()}
            >
              {previewUrl ? 'Choose Another Video' : 'Open Gallery'}
            </label>
          </footer>
        </>
      ) : (
        <form className="ig-over-details-form" onSubmit={handlePublish}>
          <header className="ig-over-topbar">
            <button
              type="button"
              className="ig-over-icon-btn"
              onClick={() => {
                triggerLightHaptic();
                setStep('pick');
              }}
              aria-label="Back to clip preview"
            >
              <BackTriangleIcon />
            </button>
            <h1 className="ig-over-title">New Over</h1>
            <span className="ig-over-topbar-spacer" />
          </header>

          <div className="ig-over-details-scroll">
            <div className="ig-over-compose-row">
              <div className="ig-over-thumb-box">
                {isVideo ? (
                  <video
                    src={previewUrl}
                    className="ig-over-thumb-media"
                    muted
                    playsInline
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Over thumbnail"
                    className="ig-over-thumb-media"
                  />
                )}
                <span className="ig-over-thumb-badge">
                  {isVideo ? `${durationSeconds}s` : 'CLIP'}
                </span>
              </div>
              <textarea
                className="ig-over-caption-input"
                rows={4}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Write a caption and add #hashtags..."
              />
            </div>

            <div className="ig-over-options-list">
              <label className="ig-over-option-row">
                <span className="ig-over-option-label">Tag / Topic</span>
                <input
                  type="text"
                  className="ig-over-option-input"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="e.g. Nike · Behind the Scenes"
                />
              </label>

              <div className="ig-over-option-block">
                <span className="ig-over-option-label">Audio</span>
                <div className="ig-over-audio-pills">
                  {AUDIO_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`ig-over-audio-pill ${audioLabel === preset ? 'active' : ''}`}
                      onClick={() => {
                        triggerLightHaptic();
                        setAudioLabel(preset);
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ig-over-option-row">
                <div className="ig-over-toggle-copy">
                  <span className="ig-over-option-label">Also share to Overs feed</span>
                  <span className="ig-over-option-sub">
                    Saves to database so everyone can watch
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shareToFeed}
                  className={`ig-over-switch ${shareToFeed ? 'on' : ''}`}
                  onClick={() => {
                    triggerLightHaptic();
                    setShareToFeed((v) => !v);
                  }}
                >
                  <span className="ig-over-switch-knob" />
                </button>
              </div>
            </div>

            {error && <p className="ig-over-error">{error}</p>}
          </div>

          <footer className="ig-over-share-footer">
            <button
              type="submit"
              className="ig-over-share-btn"
              disabled={publishing}
            >
              {publishing ? 'Sharing Over...' : 'Share'}
            </button>
          </footer>
        </form>
      )}
    </div>
  );
}
