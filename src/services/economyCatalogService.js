import { applyLiveFramesCatalog } from '../data/avatarFramesCatalog';
import { applyLiveTopupPacksCatalog } from '../data/diamondTopupPacks';
import { applyLiveGiftsCatalog } from '../data/roomStickers';
import { getAwsApiOrigin } from '../lib/supabase';

const CATALOG_CACHE_KEY = 'handover_live_economy_catalog_v1';

function applyCatalogPayload(payload) {
  if (!payload || typeof payload !== 'object') return false;
  let changed = false;
  if (Array.isArray(payload.gifts) && payload.gifts.length > 0) {
    applyLiveGiftsCatalog(payload.gifts);
    changed = true;
  }
  if (Array.isArray(payload.frames) && payload.frames.length > 0) {
    applyLiveFramesCatalog(payload.frames);
    changed = true;
  }
  if (Array.isArray(payload.topupPacks) && payload.topupPacks.length > 0) {
    applyLiveTopupPacksCatalog(payload.topupPacks);
    changed = true;
  }
  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('handover-economy-catalog-updated', { detail: payload }));
  }
  return changed;
}

// Hydrate from localStorage synchronously at module startup
if (typeof window !== 'undefined') {
  try {
    const raw = window.localStorage.getItem(CATALOG_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      applyCatalogPayload(parsed);
    }
  } catch {
    // Ignore cache parse error
  }
}

export async function fetchLiveEconomyCatalog({ force = false } = {}) {
  try {
    const origin = getAwsApiOrigin();
    const url = `${origin}/api/catalog${force ? `?t=${Date.now()}` : ''}`;
    const res = await fetch(url, { cache: force ? 'no-store' : 'default' });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const data = json?.data || json;
    if (data && typeof data === 'object' && (data.gifts || data.frames || data.topupPacks)) {
      applyCatalogPayload(data);
      try {
        window.localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(data));
      } catch {
        // Ignore storage error
      }
      return data;
    }
  } catch {
    // Keep built-in fallback catalogs offline
  }
  return null;
}
