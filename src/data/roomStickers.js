export const ROOM_STICKERS = [
  { id: 'red-heart', label: 'Love', emoji: '❤️', category: 'love', url: '/stickers/red-heart.webp' },
  { id: 'heart-arrow', label: 'Cupid', emoji: '💘', category: 'love', url: '/stickers/heart-arrow.webp' },
  { id: 'heart-eyes', label: 'Adore', emoji: '😍', category: 'love', url: '/stickers/heart-eyes.webp' },
  { id: 'kiss', label: 'Kiss', emoji: '💋', category: 'love', url: '/stickers/kiss.webp' },
  { id: 'clown', label: 'Clown', emoji: '🤡', category: 'funny', url: '/stickers/clown.webp' },
  { id: 'tears-of-joy', label: 'LOL', emoji: '😂', category: 'funny', url: '/stickers/tears-of-joy.webp' },
  { id: 'rofl', label: 'ROFL', emoji: '🤣', category: 'funny', url: '/stickers/rofl.webp' },
  { id: 'mind-blown', label: 'Boom', emoji: '🤯', category: 'funny', url: '/stickers/mind-blown.webp' },
  { id: 'skull', label: 'Dead', emoji: '💀', category: 'funny', url: '/stickers/skull.webp' },
  { id: 'poo', label: 'Nope', emoji: '💩', category: 'funny', url: '/stickers/poo.webp' },
  { id: 'zany', label: 'Crazy', emoji: '🤪', category: 'funny', url: '/stickers/zany.webp' },
  { id: 'eyes', label: 'Sus', emoji: '👀', category: 'funny', url: '/stickers/eyes.webp' },
  { id: 'fire', label: 'Lit', emoji: '🔥', category: 'hype', url: '/stickers/fire.webp' },
  { id: 'party-face', label: 'Vibe', emoji: '🥳', category: 'hype', url: '/stickers/party-face.webp' },
  { id: 'party', label: 'Party', emoji: '🎉', category: 'hype', url: '/stickers/party.webp' },
  { id: 'clap', label: 'Clap', emoji: '👏', category: 'hype', url: '/stickers/clap.webp' },
  { id: '100', label: '100%', emoji: '💯', category: 'hype', url: '/stickers/100.webp' },
  { id: 'sunglasses', label: 'Boss', emoji: '😎', category: 'hype', url: '/stickers/sunglasses.webp' },
  { id: 'rocket', label: 'Moon', emoji: '🚀', category: 'hype', url: '/stickers/rocket.webp' },
  { id: 'salute', label: 'Respect', emoji: '🫡', category: 'hype', url: '/stickers/salute.webp' },
];

const STICKER_MAP = new Map(ROOM_STICKERS.map((s) => [s.id, s]));

export function getRoomStickerById(id) {
  return STICKER_MAP.get(id) || null;
}
