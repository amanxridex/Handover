export const DIAMOND_TOPUP_PACKS_INR = [
  {
    id: 'starter_crate',
    title: 'Starter Loot Crate',
    diamonds: 500,
    baseDiamonds: 500,
    bonusDiamonds: 0,
    amountPaise: 4900,
    priceInr: 49,
    badge: '',
    stickerUrl: '/stickers/gem.webp',
    accent: '#2563eb',
    subtitle: 'Quick sticker boost',
  },
  {
    id: 'spark_crate',
    title: 'Spark Loot Box',
    diamonds: 1200,
    baseDiamonds: 1000,
    bonusDiamonds: 200,
    amountPaise: 9900,
    priceInr: 99,
    badge: '+20% Bonus',
    stickerUrl: '/stickers/lightning.webp',
    accent: '#0284c7',
    subtitle: '1,000 + 200 bonus 💎',
  },
  {
    id: 'royal_crate',
    title: 'Royal Treasure Chest',
    diamonds: 3500,
    baseDiamonds: 2800,
    bonusDiamonds: 700,
    amountPaise: 24900,
    priceInr: 249,
    badge: 'POPULAR',
    stickerUrl: '/stickers/crown.webp',
    accent: '#7c3aed',
    subtitle: '2,800 + 700 bonus 💎',
  },
  {
    id: 'mega_crate',
    title: 'Mega Vault Crate',
    diamonds: 8000,
    baseDiamonds: 6200,
    bonusDiamonds: 1800,
    amountPaise: 49900,
    priceInr: 499,
    badge: '+29% Bonus',
    stickerUrl: '/stickers/trophy.webp',
    accent: '#d97706',
    subtitle: '6,200 + 1,800 bonus 💎',
  },
  {
    id: 'dragon_crate',
    title: 'Dragon Hoard Chest',
    diamonds: 18000,
    baseDiamonds: 13500,
    bonusDiamonds: 4500,
    amountPaise: 99900,
    priceInr: 999,
    badge: 'BEST VALUE',
    stickerUrl: '/stickers/dragon.webp',
    accent: '#16a34a',
    subtitle: '13,500 + 4,500 bonus 💎',
  },
  {
    id: 'titan_crate',
    title: 'Handover Titan Vault',
    diamonds: 50000,
    baseDiamonds: 35000,
    bonusDiamonds: 15000,
    amountPaise: 249900,
    priceInr: 2499,
    badge: 'VIP +43%',
    stickerUrl: '/stickers/unicorn.webp',
    accent: '#db2777',
    subtitle: '35,000 + 15,000 bonus 💎',
  },
];

export function applyLiveTopupPacksCatalog(livePacks = []) {
  if (!Array.isArray(livePacks) || livePacks.length === 0) return;
  DIAMOND_TOPUP_PACKS_INR.splice(0, DIAMOND_TOPUP_PACKS_INR.length, ...livePacks);
}

export function getTopupPackById(packId) {
  const clean = String(packId || '').trim().toLowerCase();
  return DIAMOND_TOPUP_PACKS_INR.find((p) => p.id === clean) || null;
}

export function formatInrPrice(amountPaiseOrRupees, { isPaise = true } = {}) {
  const raw = Number(amountPaiseOrRupees) || 0;
  const rupees = isPaise ? Math.round(raw / 100) : Math.round(raw);
  return `₹${rupees.toLocaleString('en-IN')}`;
}
