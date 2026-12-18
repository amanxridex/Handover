export const PROFILE_LEVELS = [
  {
    level: 1,
    name: 'VIP 1',
    tierKey: 'vip1',
    minXp: 0,
    icon: '🥉',
    colors: ['#b45309', '#d97706', '#f59e0b'],
    perk: 'Base Handover Profile',
  },
  {
    level: 2,
    name: 'VIP 2',
    tierKey: 'vip2',
    minXp: 250000,
    icon: '🥈',
    colors: ['#cbd5e1', '#94a3b8', '#e2e8f0'],
    perk: 'Silver Shimmer Wave Profile Animation',
  },
  {
    level: 3,
    name: 'VIP 3',
    tierKey: 'vip3',
    minXp: 750000,
    icon: '🥇',
    colors: ['#f59e0b', '#fde047', '#d97706'],
    perk: 'Royal Gold Rays + Floating Sparks',
  },
  {
    level: 4,
    name: 'VIP 4',
    tierKey: 'vip4',
    minXp: 1750000,
    icon: '💠',
    colors: ['#67e8f9', '#38bdf8', '#e0f2fe'],
    perk: 'Platinum Prism Aurora + Ice Glints',
  },
  {
    level: 5,
    name: 'VIP 5',
    tierKey: 'vip5',
    minXp: 3500000,
    icon: '💚',
    colors: ['#10b981', '#34d399', '#6ee7b7'],
    perk: 'Emerald Neon Aurora Ribbons',
  },
  {
    level: 6,
    name: 'VIP 6',
    tierKey: 'vip6',
    minXp: 6000000,
    icon: '💎',
    colors: ['#2563eb', '#38bdf8', '#818cf8'],
    perk: 'Sapphire Electric Surge & Spin Rings',
  },
  {
    level: 7,
    name: 'VIP 7',
    tierKey: 'vip7',
    minXp: 10000000,
    icon: '❤️‍🔥',
    colors: ['#ef4444', '#fb7185', '#f97316'],
    perk: 'Ruby Flame Corona & Ember Storm',
  },
  {
    level: 8,
    name: 'VIP 8',
    tierKey: 'vip8',
    minXp: 17500000,
    icon: '👑',
    colors: ['#38bdf8', '#f472b6', '#ffffff'],
    perk: 'Crystal Prism Beams & Flashing Shards',
  },
  {
    level: 9,
    name: 'VIP 9',
    tierKey: 'vip9',
    minXp: 30000000,
    icon: '⚡',
    colors: ['#a855f7', '#ec4899', '#6366f1'],
    perk: 'Mythic Plasma Vortex & Ultraviolet Flashes',
  },
  {
    level: 10,
    name: 'VIP 10',
    tierKey: 'vip10',
    minXp: 50000000,
    icon: '🌟',
    colors: ['#fde047', '#f472b6', '#38bdf8'],
    perk: 'Max Supernova Rainbow-Gold Profile Storm',
  },
  {
    level: 11,
    name: 'VIP 11',
    tierKey: 'vip11',
    minXp: 80000000,
    icon: '🔱',
    colors: ['#f43f5e', '#f59e0b', '#fde047'],
    perk: 'Celestial Sovereign Aura & VIP 11 Crest',
  },
  {
    level: 12,
    name: 'VIP 12',
    tierKey: 'vip12',
    minXp: 120000000,
    icon: '🌌',
    colors: ['#ffffff', '#38bdf8', '#facc15'],
    perk: 'Eternal Emperor Halo & Max VIP 12 Crest',
  },
];

export function computeLevelIndexForXp(giftingXp) {
  const xp = Math.max(0, Math.floor(Number(giftingXp) || 0));
  let idx = 0;
  for (let i = 0; i < PROFILE_LEVELS.length; i += 1) {
    if (xp >= PROFILE_LEVELS[i].minXp) {
      idx = i;
    }
  }
  return idx;
}

export function getProfileLevelProgress(giftingXp, explicitLevel = null) {
  const xp = Math.max(0, Math.floor(Number(giftingXp) || 0));
  const parsedExplicit = Number(explicitLevel);
  const idx =
    Number.isFinite(parsedExplicit) && parsedExplicit >= 1 && parsedExplicit <= PROFILE_LEVELS.length
      ? Math.floor(parsedExplicit) - 1
      : computeLevelIndexForXp(xp);
  const current = PROFILE_LEVELS[idx];
  const next = PROFILE_LEVELS[idx + 1] || null;

  if (!next) {
    return {
      ...current,
      giftingXp: xp,
      nextLevel: null,
      xpIntoTier: xp - current.minXp,
      tierSpan: 0,
      remainingToNext: 0,
      progressPct: 100,
      isMaxLevel: true,
    };
  }

  const tierSpan = Math.max(1, next.minXp - current.minXp);
  const xpIntoTier = Math.max(0, xp - current.minXp);
  const remainingToNext = Math.max(0, next.minXp - xp);
  const progressPct = Math.max(0, Math.min(100, Math.round((xpIntoTier / tierSpan) * 100)));

  return {
    ...current,
    giftingXp: xp,
    nextLevel: next,
    xpIntoTier,
    tierSpan,
    remainingToNext,
    progressPct,
    isMaxLevel: false,
  };
}

export const VIP_BACKDROP_IMAGES = {
  1: '/vip-banners/vip-1.jpg',
};

export function getVipBackdropForLevel(level) {
  const lvl = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  return VIP_BACKDROP_IMAGES[lvl] || VIP_BACKDROP_IMAGES[1];
}

export function getVipBackdropVideoForLevel(level) {
  const lvl = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  if (lvl < 2) return null;
  return `/media/vip-videos/vip${lvl}.mp4`;
}

const vipVideoBlobMemoryCache = new Map();
const vipVideoInflightCache = new Map();

export async function getCachedVipVideoSrc(videoUrl) {
  if (!videoUrl || typeof window === 'undefined') return videoUrl;
  if (vipVideoBlobMemoryCache.has(videoUrl)) {
    return vipVideoBlobMemoryCache.get(videoUrl);
  }
  if (vipVideoInflightCache.has(videoUrl)) {
    return vipVideoInflightCache.get(videoUrl);
  }

  const task = (async () => {
    try {
      if ('caches' in window) {
        const cache = await window.caches.open('handover-vip-videos-v1');
        const cachedResp = await cache.match(videoUrl);
        if (cachedResp && cachedResp.ok) {
          const blob = await cachedResp.blob();
          const objUrl = URL.createObjectURL(blob);
          vipVideoBlobMemoryCache.set(videoUrl, objUrl);
          return objUrl;
        }
        // Not cached yet: stream directly via HTTP 206 byte-range immediately
        // and warm CacheStorage in the background without blocking or remounting <video>.
        cache.add(videoUrl).catch(() => {});
      }
    } catch {
      // Fallback to direct HTTP range-stream URL
    } finally {
      vipVideoInflightCache.delete(videoUrl);
    }
    return videoUrl;
  })();

  vipVideoInflightCache.set(videoUrl, task);
  return task;
}

export function getVipBadgeForLevel(level) {
  const lvl = Math.max(1, Math.min(12, Math.floor(Number(level) || 1)));
  return `/vip-badges/VIP${lvl}.webp`;
}

export const VIP_PURCHASE_TIERS_INR = PROFILE_LEVELS.map((tier, idx) => {
  const priceInr = 2000 * Math.pow(2, idx);
  return {
    id: `vip_${tier.level}`,
    level: tier.level,
    name: tier.name,
    perk: tier.perk,
    colors: tier.colors,
    minXp: tier.minXp,
    priceInr,
    amountPaise: priceInr * 100,
    badgeUrl: `/vip-badges/VIP${tier.level}.webp`,
  };
});
