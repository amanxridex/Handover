export const OVER_SHARE_PREFIX = '__HANDOVER_OVER_SHARE__:';

export function encodeOverShareMessage(over) {
  if (!over || !over.id) return '';
  const payload = {
    id: String(over.id),
    username: String(over.username || 'creator'),
    displayName: String(over.displayName || over.username || 'Creator'),
    caption: String(over.caption || '').slice(0, 120),
    thumbnailUrl: String(over.thumbnailUrl || over.media || ''),
    mediaType: over.videoUrl ? 'video' : 'image',
  };
  return `${OVER_SHARE_PREFIX}${JSON.stringify(payload)}`;
}

export function parseOverShareMessage(text) {
  const raw = String(text || '').trim();
  if (!raw.startsWith(OVER_SHARE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(raw.slice(OVER_SHARE_PREFIX.length));
    if (!parsed || !parsed.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function formatDmPreviewText(text) {
  const sharedOver = parseOverShareMessage(text);
  if (sharedOver) {
    return `🎬 Shared an Over by @${sharedOver.username || 'creator'}`;
  }
  return String(text || '');
}
