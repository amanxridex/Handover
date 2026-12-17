export const PROFILE_LEVELS = [
  {
    level: 1,
    name: 'Bronze',
    tierKey: 'bronze',
    minXp: 0,
    icon: '🥉',
    colors: ['#b45309', '#d97706', '#f59e0b'],
    perk: 'Base Handover Profile',
  },
  {
    level: 2,
    name: 'Silver',
    tierKey: 'silver',
    minXp: 50000,
    icon: '🥈',
    colors: ['#cbd5e1', '#94a3b8', '#e2e8f0'],
    perk: 'Silver Shimmer Wave Profile Animation',
  },
  {
    level: 3,
    name: 'Gold',
    tierKey: 'gold',
    minXp: 150000,
    icon: '🥇',
    colors: ['#f59e0b', '#fde047', '#d97706'],
    perk: 'Royal Gold Rays + Floating Sparks',
  },
  {
    level: 4,
    name: 'Platinum',
    tierKey: 'platinum',
    minXp: 350000,
    icon: '💠',
    colors: ['#67e8f9', '#38bdf8', '#e0f2fe'],
    perk: 'Platinum Prism Aurora + Ice Glints',
  },
  {
    level: 5,
    name: 'Emerald',
    tierKey: 'emerald',
    minXp: 700000,
    icon: '💚',
    colors: ['#10b981', '#34d399', '#6ee7b7'],
    perk: 'Emerald Neon Aurora Ribbons',
  },
  {
    level: 6,
    name: 'Sapphire',
    tierKey: 'sapphire',
    minXp: 1200000,
    icon: '💎',
    colors: ['#2563eb', '#38bdf8', '#818cf8'],
    perk: 'Sapphire Electric Surge & Spin Rings',
  },
  {
    level: 7,
    name: 'Ruby',
    tierKey: 'ruby',
    minXp: 2000000,
    icon: '❤️‍🔥',
    colors: ['#ef4444', '#fb7185', '#f97316'],
    perk: 'Ruby Flame Corona & Ember Storm',
  },
  {
    level: 8,
    name: 'Diamond',
    tierKey: 'diamond',
    minXp: 3500000,
    icon: '👑',
    colors: ['#38bdf8', '#f472b6', '#ffffff'],
    perk: 'Crystal Prism Beams & Flashing Shards',
  },
  {
    level: 9,
    name: 'Mythic',
    tierKey: 'mythic',
    minXp: 6000000,
    icon: '⚡',
    colors: ['#a855f7', '#ec4899', '#6366f1'],
    perk: 'Mythic Plasma Vortex & Ultraviolet Flashes',
  },
  {
    level: 10,
    name: 'Celestial',
    tierKey: 'celestial',
    minXp: 10000000,
    icon: '🌟',
    colors: ['#fde047', '#f472b6', '#38bdf8'],
    perk: 'Max Supernova Rainbow-Gold Profile Storm',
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

export function getProfileLevelProgress(giftingXp) {
  const xp = Math.max(0, Math.floor(Number(giftingXp) || 0));
  const idx = computeLevelIndexForXp(xp);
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
