export const STICKER_PACKS = [
  { id: 'all', label: 'All Packs', badge: '✨' },
  { id: 'vibes', label: 'Core Vibes', badge: '🔥' },
  { id: 'meme', label: 'Meme & Roast', badge: '🤣' },
  { id: 'love', label: 'Love & Glow', badge: '💖' },
  { id: 'vip', label: 'VIP Luxury', badge: '👑' },
];

export const ROOM_STICKERS = [
  // Pack 1: Core Vibes (5 - 15 Diamonds)
  { id: 'wave', label: 'Wave', emoji: '👋', pack: 'vibes', cost: 5, tier: 'standard', url: '/stickers/wave.webp' },
  { id: 'clap', label: 'Clap', emoji: '👏', pack: 'vibes', cost: 5, tier: 'standard', url: '/stickers/clap.webp' },
  { id: 'fire', label: 'Lit', emoji: '🔥', pack: 'vibes', cost: 10, tier: 'standard', url: '/stickers/fire.webp' },
  { id: '100', label: '100%', emoji: '💯', pack: 'vibes', cost: 10, tier: 'standard', url: '/stickers/100.webp' },
  { id: 'salute', label: 'Respect', emoji: '🫡', pack: 'vibes', cost: 10, tier: 'standard', url: '/stickers/salute.webp' },
  { id: 'party-face', label: 'Vibe', emoji: '🥳', pack: 'vibes', cost: 15, tier: 'standard', url: '/stickers/party-face.webp' },
  { id: 'party', label: 'Party', emoji: '🎉', pack: 'vibes', cost: 15, tier: 'standard', url: '/stickers/party.webp' },

  // Pack 2: Meme & Roast (10 - 25 Diamonds)
  { id: 'tears-of-joy', label: 'LOL', emoji: '😂', pack: 'meme', cost: 10, tier: 'standard', url: '/stickers/tears-of-joy.webp' },
  { id: 'eyes', label: 'Sus', emoji: '👀', pack: 'meme', cost: 10, tier: 'standard', url: '/stickers/eyes.webp' },
  { id: 'poo', label: 'Nope', emoji: '💩', pack: 'meme', cost: 10, tier: 'standard', url: '/stickers/poo.webp' },
  { id: 'clown', label: 'Clown', emoji: '🤡', pack: 'meme', cost: 15, tier: 'standard', url: '/stickers/clown.webp' },
  { id: 'rofl', label: 'ROFL', emoji: '🤣', pack: 'meme', cost: 15, tier: 'standard', url: '/stickers/rofl.webp' },
  { id: 'skull', label: 'Dead', emoji: '💀', pack: 'meme', cost: 15, tier: 'standard', url: '/stickers/skull.webp' },
  { id: 'zany', label: 'Crazy', emoji: '🤪', pack: 'meme', cost: 15, tier: 'standard', url: '/stickers/zany.webp' },
  { id: 'mind-blown', label: 'Boom', emoji: '🤯', pack: 'meme', cost: 20, tier: 'rare', url: '/stickers/mind-blown.webp' },
  { id: 'shush', label: 'Quiet', emoji: '🤫', pack: 'meme', cost: 20, tier: 'rare', url: '/stickers/shush.webp' },
  { id: 'ghost', label: 'Ghost', emoji: '👻', pack: 'meme', cost: 20, tier: 'rare', url: '/stickers/ghost.webp' },
  { id: 'devil', label: 'Savage', emoji: '😈', pack: 'meme', cost: 25, tier: 'rare', url: '/stickers/devil.webp' },
  { id: 'alien', label: 'Alien', emoji: '👽', pack: 'meme', cost: 25, tier: 'rare', url: '/stickers/alien.webp' },

  // Pack 3: Love & Glow (10 - 50 Diamonds)
  { id: 'red-heart', label: 'Love', emoji: '❤️', pack: 'love', cost: 10, tier: 'standard', url: '/stickers/red-heart.webp' },
  { id: 'heart-eyes', label: 'Adore', emoji: '😍', pack: 'love', cost: 15, tier: 'standard', url: '/stickers/heart-eyes.webp' },
  { id: 'heart-arrow', label: 'Cupid', emoji: '💘', pack: 'love', cost: 20, tier: 'rare', url: '/stickers/heart-arrow.webp' },
  { id: 'kiss', label: 'Kiss', emoji: '💋', pack: 'love', cost: 25, tier: 'rare', url: '/stickers/kiss.webp' },
  { id: 'angel', label: 'Angel', emoji: '😇', pack: 'love', cost: 30, tier: 'rare', url: '/stickers/angel.webp' },
  { id: 'champagne', label: 'Cheers', emoji: '🥂', pack: 'love', cost: 35, tier: 'rare', url: '/stickers/champagne.webp' },
  { id: 'sparkle-star', label: 'Starstruck', emoji: '🤩', pack: 'love', cost: 40, tier: 'epic', url: '/stickers/sparkle-star.webp' },
  { id: 'star', label: 'Superstar', emoji: '⭐', pack: 'love', cost: 50, tier: 'epic', url: '/stickers/star.webp' },

  // Pack 4: VIP Luxury (75 - 500 Diamonds)
  { id: 'lightning', label: 'Volt', emoji: '⚡', pack: 'vip', cost: 75, tier: 'epic', url: '/stickers/lightning.webp' },
  { id: 'sunglasses', label: 'Boss', emoji: '😎', pack: 'vip', cost: 75, tier: 'epic', url: '/stickers/sunglasses.webp' },
  { id: 'gem', label: 'Diamond', emoji: '💎', pack: 'vip', cost: 100, tier: 'vip', url: '/stickers/gem.webp' },
  { id: 'rocket', label: 'To Moon', emoji: '🚀', pack: 'vip', cost: 100, tier: 'vip', url: '/stickers/rocket.webp' },
  { id: 'crown', label: 'Royalty', emoji: '👑', pack: 'vip', cost: 150, tier: 'vip', url: '/stickers/crown.webp' },
  { id: 'trophy', label: 'Champion', emoji: '🏆', pack: 'vip', cost: 200, tier: 'vip', url: '/stickers/trophy.webp' },
  { id: 'money-wings', label: 'Big Flex', emoji: '💸', pack: 'vip', cost: 250, tier: 'vip', url: '/stickers/money-wings.webp' },
  { id: 'unicorn', label: 'Mythic', emoji: '🦄', pack: 'vip', cost: 300, tier: 'legend', url: '/stickers/unicorn.webp' },
  { id: 'dragon', label: 'Dragon', emoji: '🐉', pack: 'vip', cost: 500, tier: 'legend', url: '/stickers/dragon.webp' },
];

const STICKER_MAP = new Map(ROOM_STICKERS.map((s) => [s.id, s]));

export function getRoomStickerById(id) {
  return STICKER_MAP.get(id) || null;
}

export function formatDiamondCount(val) {
  const n = Math.max(0, Math.floor(Number(val) || 0));
  return n.toLocaleString('en-US');
}
