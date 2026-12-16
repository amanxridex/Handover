import React, { useEffect, useRef, useState } from 'react';
import { BackTriangleIcon, CloseXIcon } from './Icons';
import { publishOverRecord, uploadOverMedia } from '../services/oversService';
import { getStoredSettings } from '../services/settingsService';
import {
  createBrandedRandomCoverFile,
  extractRandomVideoThumbnail,
  prepareCustomThumbnailFile,
} from '../utils/overThumbnail';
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
  const [thumbFile, setThumbFile] = useState(null);
  const [thumbPreviewUrl, setThumbPreviewUrl] = useState('');
  const [thumbSource, setThumbSource] = useState('auto'); // 'random-frame' | 'random-cover' | 'custom' | 'auto'
  const [extractingThumb, setExtractingThumb] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);
  const thumbInputRef = useRef(null);
  const lastFrameTimeRef = useRef(null);
  const thumbJobSeqRef = useRef(0);
  const thumbPromiseRef = useRef(null);
  const previewUrlRef = useRef('');
  const thumbPreviewUrlRef = useRef('');

  const replaceThumbPreview = (nextUrl) => {
    const prev = thumbPreviewUrlRef.current;
    if (prev && prev.startsWith('blob:') && prev !== nextUrl && prev !== previewUrlRef.current) {
      URL.revokeObjectURL(prev);
    }
    thumbPreviewUrlRef.current = nextUrl || '';
    setThumbPreviewUrl(nextUrl || '');
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current?.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      if (
        thumbPreviewUrlRef.current?.startsWith('blob:') &&
        thumbPreviewUrlRef.current !== previewUrlRef.current
      ) {
        URL.revokeObjectURL(thumbPreviewUrlRef.current);
      }
    };
  }, []);

  const fetchRandomThumbnail = (
    targetVideoFile = mediaFile,
    targetIsVideo = isVideo,
    options = {}
  ) => {
    const jobSeq = ++thumbJobSeqRef.current;
    setExtractingThumb(true);
    const job = (async () => {
      try {
        let picked = null;
        if (targetIsVideo && targetVideoFile) {
          picked = await extractRandomVideoThumbnail(targetVideoFile, {
            excludeTimeSec: options.excludePrev ? lastFrameTimeRef.current : null,
          });
        }
        if (!picked) {
          picked = await createBrandedRandomCoverFile({
            label: caption.trim() || tag.trim() || 'Handover Over',
          });
        }
        if (thumbJobSeqRef.current !== jobSeq) {
          if (picked?.previewUrl?.startsWith('blob:')) {
            URL.revokeObjectURL(picked.previewUrl);
          }
          return null;
        }
        if (picked?.file) {
          lastFrameTimeRef.current = Number.isFinite(picked.timeSec) ? picked.timeSec : null;
          if (Number.isFinite(picked.durationSeconds) && picked.durationSeconds > 0) {
            setDurationSeconds(picked.durationSeconds);
          }
          setThumbFile(picked.file);
          replaceThumbPreview(picked.previewUrl);
          setThumbSource(picked.source || 'random-frame');
          return picked.file;
        }
        return null;
      } finally {
        if (thumbJobSeqRef.current === jobSeq) {
          setExtractingThumb(false);
          if (thumbPromiseRef.current === job) {
            thumbPromiseRef.current = null;
          }
        }
      }
    })();
    thumbPromiseRef.current = job;
    return job;
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const nextUrl = URL.createObjectURL(file);
    if (previewUrlRef.current?.startsWith('blob:') && previewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;

    const videoFlag =
      file.type.startsWith('video/') ||
      /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name || '');
    setMediaFile(file);
    setPreviewUrl(nextUrl);
    setIsVideo(videoFlag);
    setDurationSeconds(15);
    lastFrameTimeRef.current = null;

    if (videoFlag) {
      setThumbFile(null);
      replaceThumbPreview('');
      setThumbSource('auto');
      fetchRandomThumbnail(file, true, { excludePrev: false }).catch(() => {});
    } else {
      thumbJobSeqRef.current += 1;
      setExtractingThumb(false);
      setThumbFile(null);
      replaceThumbPreview(nextUrl);
      setThumbSource('auto');
    }
    e.target.value = '';
  };

  const handleCustomThumbChange = async (e) => {
    const imgFile = e.target.files?.[0];
    e.target.value = '';
    if (!imgFile) return;
    triggerLightHaptic();
    const jobSeq = ++thumbJobSeqRef.current;
    setExtractingThumb(true);
    try {
      const prepared = await prepareCustomThumbnailFile(imgFile);
      if (thumbJobSeqRef.current !== jobSeq) {
        if (prepared?.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(prepared.previewUrl);
        }
        return;
      }
      if (prepared?.file) {
        setThumbFile(prepared.file);
        replaceThumbPreview(prepared.previewUrl);
        setThumbSource('custom');
      }
    } catch {
      setError('Could not load selected thumbnail image.');
    } finally {
      if (thumbJobSeqRef.current === jobSeq) {
        setExtractingThumb(false);
      }
    }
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
      const actorKey = currentUser?.id || currentUser?.username || 'creator';
      let activeThumbFile = thumbFile;
      if (!activeThumbFile && isVideo) {
        activeThumbFile = await (
          thumbPromiseRef.current ||
          fetchRandomThumbnail(mediaFile, true, { excludePrev: false })
        ).catch(() => null);
      }
      const [{ publicUrl }, thumbUpload] = await Promise.all([
        uploadOverMedia(mediaFile, actorKey),
        activeThumbFile
          ? uploadOverMedia(activeThumbFile, `${actorKey}-thumb`).catch(() => null)
          : Promise.resolve(null),
      ]);
      const created = await publishOverRecord({
        authorId: currentUser?.id || null,
        authorName: currentUser?.fullName || currentUser?.name || 'Creator',
        authorUsername: currentUser?.username || 'creator',
        authorAvatarUrl: currentUser?.avatar || '',
        authorRole: currentUser?.role || 'creator',
        mediaUrl: publicUrl,
        thumbnailUrl: thumbUpload?.publicUrl || (!isVideo ? publicUrl : null),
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
      <input
        id="ig-over-thumb-input"
        ref={thumbInputRef}
        type="file"
        accept="image/*,image/jpeg,image/png,image/webp"
        onChange={handleCustomThumbChange}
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
              <label
                htmlFor="ig-over-thumb-input"
                className="ig-over-thumb-box ig-over-thumb-clickable"
                title="Tap to upload custom thumbnail"
                onClick={() => triggerLightHaptic()}
              >
                {thumbPreviewUrl ? (
                  <img
                    src={thumbPreviewUrl}
                    alt="Over cover thumbnail"
                    className="ig-over-thumb-media"
                  />
                ) : isVideo ? (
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
                  {extractingThumb
                    ? '...'
                    : thumbSource === 'custom'
                      ? 'Custom'
                      : isVideo
                        ? `${durationSeconds}s`
                        : 'CLIP'}
                </span>
              </label>
              <textarea
                className="ig-over-caption-input"
                rows={4}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Write a caption and add #hashtags..."
              />
            </div>

            <div className="ig-over-options-list">
              <div className="ig-over-option-block">
                <div className="ig-over-thumb-head">
                  <span className="ig-over-option-label">Cover Thumbnail</span>
                  <span className="ig-over-option-sub">
                    {extractingThumb
                      ? 'Fetching random frame...'
                      : thumbSource === 'custom'
                        ? 'Custom image selected'
                        : thumbSource === 'random-frame'
                          ? 'Auto random video frame'
                          : thumbSource === 'random-cover'
                            ? 'Random cover generated'
                            : 'Default clip preview'}
                  </span>
                </div>
                <div className="ig-over-thumb-actions">
                  <button
                    type="button"
                    className={`ig-over-audio-pill ${thumbSource !== 'custom' && thumbFile ? 'active' : ''}`}
                    disabled={extractingThumb}
                    onClick={() => {
                      triggerLightHaptic();
                      fetchRandomThumbnail(mediaFile, isVideo, { excludePrev: true });
                    }}
                  >
                    {extractingThumb ? 'Fetching...' : 'Random Thumbnail'}
                  </button>
                  <label
                    htmlFor="ig-over-thumb-input"
                    className={`ig-over-audio-pill ${thumbSource === 'custom' ? 'active' : ''}`}
                    onClick={() => triggerLightHaptic()}
                  >
                    Upload Custom
                  </label>
                  {!isVideo && thumbSource !== 'auto' && previewUrl && (
                    <button
                      type="button"
                      className="ig-over-audio-pill"
                      onClick={() => {
                        triggerLightHaptic();
                        setThumbFile(null);
                        replaceThumbPreview(previewUrl);
                        setThumbSource('auto');
                      }}
                    >
                      Use Photo
                    </button>
                  )}
                </div>
              </div>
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
