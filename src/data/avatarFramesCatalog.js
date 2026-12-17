const CUSTOM_SVG_URLS = {
  meridian: '/frames/Meridian.svg',
  regalia: '/frames/Regalia.svg',
  seraph: '/frames/Seraph.svg',
};

export const AVATAR_FRAMES_CATALOG = [
  {
    id: 'meridian',
    name: 'Meridian',
    tier: 'MYTHIC',
    priceDiamonds: 60000,
    tagline: 'Celestial Meridian animated SVG frame',
    colors: ['#38bdf8', '#818cf8', '#e0f2fe'],
    crestSticker: '',
    svgUrl: '/frames/Meridian.svg',
  },
  {
    id: 'regalia',
    name: 'Regalia',
    tier: 'LEGENDARY',
    priceDiamonds: 75000,
    tagline: 'Royal Regalia animated SVG frame',
    colors: ['#fbbf24', '#f59e0b', '#fef08a'],
    crestSticker: '',
    svgUrl: '/frames/Regalia.svg',
  },
  {
    id: 'seraph',
    name: 'Seraph',
    tier: 'MYTHIC',
    priceDiamonds: 90000,
    tagline: 'Radiant Seraph animated SVG frame',
    colors: ['#f472b6', '#c084fc', '#fde047'],
    crestSticker: '',
    svgUrl: '/frames/Seraph.svg',
  },
  {
    id: 'prism_halo',
    name: 'Prism Halo',
    tier: 'RARE',
    priceDiamonds: 6000,
    tagline: 'Triple holographic prism rings & diamond glints',
    colors: ['#38bdf8', '#c084fc', '#f472b6'],
    crestSticker: '',
  },
  {
    id: 'cyber_circuit',
    name: 'Cyber Circuit',
    tier: 'EPIC',
    priceDiamonds: 9000,
    tagline: 'Counter-rotating HUD brackets & laser nodes',
    colors: ['#00f0ff', '#6366f1', '#22d3ee'],
    crestSticker: '',
  },
  {
    id: 'lightning_surge',
    name: 'Lightning Surge',
    tier: 'EPIC',
    priceDiamonds: 12000,
    tagline: 'High-voltage plasma arc & thunderbolts',
    colors: ['#fde047', '#38bdf8', '#2563eb'],
    crestSticker: '/stickers/lightning.webp',
  },
  {
    id: 'solar_flare',
    name: 'Solar Flare',
    tier: 'EPIC',
    priceDiamonds: 15000,
    tagline: 'Blazing solar corona spikes & molten embers',
    colors: ['#fb923c', '#ef4444', '#fde047'],
    crestSticker: '/stickers/fire.webp',
  },
  {
    id: 'neon_glitch',
    name: 'Neon Cyber Strobe',
    tier: 'LEGENDARY',
    priceDiamonds: 18000,
    tagline: 'Chromatic RGB strobe rings & neon shards',
    colors: ['#ec4899', '#06b6d4', '#facc15'],
    crestSticker: '',
  },
  {
    id: 'golden_laurel',
    name: 'Champion Gold Crest',
    tier: 'LEGENDARY',
    priceDiamonds: 25000,
    tagline: '24K gilded royal wings & diamond crown',
    colors: ['#fbbf24', '#fef08a', '#d97706'],
    crestSticker: '/stickers/crown.webp',
  },
  {
    id: 'galaxy_vortex',
    name: 'Galaxy Vortex',
    tier: 'MYTHIC',
    priceDiamonds: 32000,
    tagline: 'Cosmic spiral nebula & orbiting starfield',
    colors: ['#818cf8', '#e879f9', '#38bdf8'],
    crestSticker: '/stickers/sparkle-star.webp',
  },
  {
    id: 'void_eclipse',
    name: 'Void Eclipse',
    tier: 'MYTHIC',
    priceDiamonds: 40000,
    tagline: 'Ultraviolet shockwave & dark matter corona',
    colors: ['#a855f7', '#ec4899', '#312e81'],
    crestSticker: '',
  },
  {
    id: 'audio_equalizer',
    name: 'RGB Beat Ring',
    tier: 'VIP',
    priceDiamonds: 50000,
    tagline: '24-band flashing radial DJ bass visualizer',
    colors: ['#22c55e', '#38bdf8', '#a855f7'],
    crestSticker: '',
  },
  {
    id: 'dragon_inferno',
    name: 'Dragon Sovereign',
    tier: 'GRANDMASTER',
    priceDiamonds: 75000,
    tagline: 'Imperial crimson-gold dragon horns & flame aura',
    colors: ['#ef4444', '#facc15', '#fb923c'],
    crestSticker: '/stickers/dragon.webp',
  },
];

export function applyLiveFramesCatalog(liveFrames = []) {
  if (!Array.isArray(liveFrames) || liveFrames.length === 0) return;
  const enriched = liveFrames.map((f) => ({
    ...f,
    svgUrl: f.svgUrl || CUSTOM_SVG_URLS[String(f.id || '').toLowerCase()] || '',
  }));
  AVATAR_FRAMES_CATALOG.splice(0, AVATAR_FRAMES_CATALOG.length, ...enriched);
}

export function getAvatarFrameById(frameId) {
  const clean = String(frameId || '').trim().toLowerCase();
  if (!clean) return null;
  return AVATAR_FRAMES_CATALOG.find((f) => f.id === clean) || null;
}
