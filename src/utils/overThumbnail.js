const RANDOM_COVER_PALETTES = [
  ['#0f172a', '#1d4ed8', '#06b6d4'],
  ['#1e1b4b', '#6d28d9', '#ec4899'],
  ['#064e3b', '#059669', '#10b981'],
  ['#451a03', '#d97706', '#f59e0b'],
  ['#31102f', '#be185d', '#f43f5e'],
  ['#0c4a6e', '#0284c7', '#38bdf8'],
  ['#18181b', '#3f3f46', '#60a5fa'],
];

function canvasToJpegFile(canvas, fileName, quality = 0.86) {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        try {
          resolve(new File([blob], fileName, { type: 'image/jpeg' }));
        } catch {
          resolve(blob);
        }
      },
      'image/jpeg',
      quality
    );
  });
}

function measureAverageBrightness(ctx, width, height) {
  try {
    const sampleW = Math.min(24, width);
    const sampleH = Math.min(24, height);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let sum = 0;
    const pixels = sampleW * sampleH;
    for (let i = 0; i < data.length; i += 4) {
      sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    }
    return pixels > 0 ? sum / pixels : 255;
  } catch {
    return 128;
  }
}

function fitWithin(width, height, maxW = 720, maxH = 1280) {
  const vw = Math.max(1, Number(width) || 720);
  const vh = Math.max(1, Number(height) || 1280);
  const scale = Math.min(1, maxW / vw, maxH / vh);
  return {
    width: Math.max(2, Math.round(vw * scale)),
    height: Math.max(2, Math.round(vh * scale)),
  };
}

export async function createBrandedRandomCoverFile({ label = 'Handover Over' } = {}) {
  if (typeof document === 'undefined') return null;
  const palette =
    RANDOM_COVER_PALETTES[Math.floor(Math.random() * RANDOM_COVER_PALETTES.length)];
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, palette[0]);
  grad.addColorStop(0.55, palette[1]);
  grad.addColorStop(1, palette[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle decorative glow orbs
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  const cx = 180 + Math.random() * 360;
  const cy = 280 + Math.random() * 520;
  ctx.beginPath();
  ctx.arc(cx, cy, 220, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.arc(canvas.width - cx * 0.5, cy + 300, 160, 0, Math.PI * 2);
  ctx.fill();

  if (label) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.font = '700 34px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(label).slice(0, 28), canvas.width / 2, canvas.height - 140);
  }

  const file = await canvasToJpegFile(
    canvas,
    `over-random-cover-${Date.now()}.jpg`,
    0.88
  );
  if (!file) return null;
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    source: 'random-cover',
  };
}

export async function extractRandomVideoThumbnail(
  videoFile,
  { excludeTimeSec = null } = {}
) {
  if (
    !videoFile ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined'
  ) {
    return null;
  }

  const tmpUrl = URL.createObjectURL(videoFile);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  const cleanup = () => {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors
    }
    URL.revokeObjectURL(tmpUrl);
  };

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('VIDEO_META_TIMEOUT'));
        }
      }, 6000);

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };

      video.addEventListener('loadeddata', finish, { once: true });
      video.addEventListener('loadedmetadata', () => {
        if (video.readyState >= 2) finish();
      }, { once: true });
      video.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('VIDEO_LOAD_ERROR'));
        }
      }, { once: true });

      video.src = tmpUrl;
      video.load();
    });

    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 1280;
    const { width, height } = fitWithin(vw, vh, 720, 1280);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const pickRandomTime = () => {
      if (duration <= 0.6) return Math.max(0, duration * 0.4);
      const minT = Math.min(0.45, duration * 0.12);
      const maxT = Math.max(minT + 0.1, duration * 0.88);
      let candidate = minT + Math.random() * (maxT - minT);
      if (
        Number.isFinite(excludeTimeSec) &&
        duration > 2 &&
        Math.abs(candidate - excludeTimeSec) < 0.6
      ) {
        candidate =
          candidate + duration * 0.3 > maxT
            ? Math.max(minT, candidate - duration * 0.35)
            : candidate + duration * 0.3;
      }
      return Number(candidate.toFixed(2));
    };

    const captureAt = async (targetTime) => {
      await new Promise((resolve) => {
        let done = false;
        const t = setTimeout(() => {
          if (!done) {
            done = true;
            resolve();
          }
        }, 2500);
        video.addEventListener(
          'seeked',
          () => {
            if (!done) {
              done = true;
              clearTimeout(t);
              setTimeout(resolve, 60);
            }
          },
          { once: true }
        );
        try {
          video.currentTime = Math.max(0, Math.min(duration - 0.05, targetTime));
        } catch {
          if (!done) {
            done = true;
            clearTimeout(t);
            resolve();
          }
        }
      });

      ctx.drawImage(video, 0, 0, width, height);
      const avgLuma = measureAverageBrightness(ctx, width, height);
      const file = await canvasToJpegFile(
        canvas,
        `over-frame-${Date.now()}.jpg`,
        0.86
      );
      return { file, avgLuma, timeSec: targetTime };
    };

    const firstTime = pickRandomTime();
    let shot = await captureAt(firstTime);
    if ((!shot.file || shot.avgLuma < 8) && duration > 1) {
      const retryTime = Number((duration * (0.25 + Math.random() * 0.5)).toFixed(2));
      shot = await captureAt(retryTime);
    }

    if (!shot.file) return null;
    return {
      file: shot.file,
      previewUrl: URL.createObjectURL(shot.file),
      durationSeconds: Math.max(1, Math.round(duration)),
      timeSec: shot.timeSec,
      source: 'random-frame',
    };
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

export async function prepareCustomThumbnailFile(imageFile) {
  if (!imageFile) return null;
  const fallback = () => ({
    file: imageFile,
    previewUrl: URL.createObjectURL(imageFile),
    source: 'custom',
  });
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return fallback();
  }

  const tmpUrl = URL.createObjectURL(imageFile);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      const t = setTimeout(() => reject(new Error('IMG_TIMEOUT')), 5000);
      el.onload = () => {
        clearTimeout(t);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(t);
        reject(new Error('IMG_LOAD_ERR'));
      };
      el.src = tmpUrl;
    });

    const { width, height } = fitWithin(
      img.naturalWidth || 720,
      img.naturalHeight || 1280,
      720,
      1280
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback();
    ctx.drawImage(img, 0, 0, width, height);
    const compressed = await canvasToJpegFile(
      canvas,
      `over-custom-thumb-${Date.now()}.jpg`,
      0.88
    );
    if (!compressed) return fallback();
    return {
      file: compressed,
      previewUrl: URL.createObjectURL(compressed),
      source: 'custom',
    };
  } catch {
    return fallback();
  } finally {
    URL.revokeObjectURL(tmpUrl);
  }
}
