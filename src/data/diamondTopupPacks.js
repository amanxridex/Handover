export const DIAMOND_TOPUP_PACKS_INR = [
  {
    id: 'starter_crate',
    title: 'Starter Loot Crate',
    diamonds: 50000,
    baseDiamonds: 50000,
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
    diamonds: 120000,
    baseDiamonds: 100000,
    bonusDiamonds: 20000,
    amountPaise: 9900,
    priceInr: 99,
    badge: '+20% Bonus',
    stickerUrl: '/stickers/lightning.webp',
    accent: '#0284c7',
    subtitle: '100K + 20K bonus 💎',
  },
  {
    id: 'royal_crate',
    title: 'Royal Treasure Chest',
    diamonds: 350000,
    baseDiamonds: 280000,
    bonusDiamonds: 70000,
    amountPaise: 24900,
    priceInr: 249,
    badge: 'POPULAR',
    stickerUrl: '/stickers/crown.webp',
    accent: '#7c3aed',
    subtitle: '280K + 70K bonus 💎',
  },
  {
    id: 'mega_crate',
    title: 'Mega Vault Crate',
    diamonds: 800000,
    baseDiamonds: 620000,
    bonusDiamonds: 180000,
    amountPaise: 49900,
    priceInr: 499,
    badge: '+29% Bonus',
    stickerUrl: '/stickers/trophy.webp',
    accent: '#d97706',
    subtitle: '620K + 180K bonus 💎',
  },
  {
    id: 'dragon_crate',
    title: 'Dragon Hoard Chest',
    diamonds: 1800000,
    baseDiamonds: 1350000,
    bonusDiamonds: 450000,
    amountPaise: 99900,
    priceInr: 999,
    badge: 'BEST VALUE',
    stickerUrl: '/stickers/dragon.webp',
    accent: '#16a34a',
    subtitle: '1.35M + 450K bonus 💎',
  },
  {
    id: 'titan_crate',
    title: 'Handover Titan Vault',
    diamonds: 5000000,
    baseDiamonds: 3500000,
    bonusDiamonds: 1500000,
    amountPaise: 249900,
    priceInr: 2499,
    badge: 'VIP +43%',
    stickerUrl: '/stickers/unicorn.webp',
    accent: '#db2777',
    subtitle: '3.5M + 1.5M bonus 💎',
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
