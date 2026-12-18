export const VERIFIED_TICKS_CATALOG = [
  {
    id: '01-blue',
    name: 'Blue Verified',
    src: '/verified-ticks/01-blue.svg',
    priceDiamonds: 1000000,
    tier: '10L',
    accent: '#168cff',
    desc: 'Classic animated metallic blue verification tick',
  },
  {
    id: '02-gold',
    name: 'Gold Verified',
    src: '/verified-ticks/02-gold.svg',
    priceDiamonds: 2000000,
    tier: '20L',
    accent: '#f59e0b',
    desc: 'Radiant 24K animated gold verification badge',
  },
  {
    id: '03-platinum-double',
    name: 'Platinum Double',
    src: '/verified-ticks/03-platinum-double.svg',
    priceDiamonds: 3500000,
    tier: '35L',
    accent: '#cbd5e1',
    desc: 'Dual-check animated platinum prestige crest',
  },
  {
    id: '04-emerald',
    name: 'Emerald Verified',
    src: '/verified-ticks/04-emerald.svg',
    priceDiamonds: 5000000,
    tier: '50L',
    accent: '#10b981',
    desc: 'Luminous emerald animated verification tick',
  },
  {
    id: '05-ruby',
    name: 'Ruby Verified',
    src: '/verified-ticks/05-ruby.svg',
    priceDiamonds: 7500000,
    tier: '75L',
    accent: '#ef4444',
    desc: 'Crimson ruby animated verification emblem',
  },
  {
    id: '06-amethyst',
    name: 'Amethyst Verified',
    src: '/verified-ticks/06-amethyst.svg',
    priceDiamonds: 10000000,
    tier: '1Cr',
    accent: '#a855f7',
    desc: 'Royal violet amethyst animated tick',
  },
  {
    id: '07-rose-gold',
    name: 'Rose Gold Verified',
    src: '/verified-ticks/07-rose-gold.svg',
    priceDiamonds: 15000000,
    tier: '1.5Cr',
    accent: '#fb7185',
    desc: 'Brushed rose-gold animated verification badge',
  },
  {
    id: '08-diamond-double',
    name: 'Diamond Double',
    src: '/verified-ticks/08-diamond-double.svg',
    priceDiamonds: 25000000,
    tier: '2.5Cr',
    accent: '#22d3ee',
    desc: 'Crystalline double-tick animated diamond crest',
  },
  {
    id: '09-obsidian-double',
    name: 'Obsidian Double',
    src: '/verified-ticks/09-obsidian-double.svg',
    priceDiamonds: 50000000,
    tier: '5Cr',
    accent: '#64748b',
    desc: 'Stealth obsidian double-tick with chrome gleam',
  },
  {
    id: '10-royal-prism-double',
    name: 'Royal Prism Double',
    src: '/verified-ticks/10-royal-prism-double.svg',
    priceDiamonds: 100000000,
    tier: '10Cr',
    accent: '#f43f5e',
    desc: 'Ultimate prismatic double-check crown emblem',
  },
];

export const VERIFIED_TICKS_BY_ID = Object.fromEntries(
  VERIFIED_TICKS_CATALOG.map((t) => [t.id, t])
);

export function getVerifiedTickById(tickId) {
  if (!tickId || typeof tickId !== 'string') return null;
  return VERIFIED_TICKS_BY_ID[tickId.trim()] || null;
}

export function formatVerifiedDiamonds(amount) {
  const n = Number(amount) || 0;
  return n.toLocaleString('en-IN');
}
