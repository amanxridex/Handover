export const DAILY_DIAMOND_REWARDS = [
  { day: 1, diamonds: 100, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Starter Gem' },
  { day: 2, diamonds: 125, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 2' },
  { day: 3, diamonds: 150, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 3' },
  { day: 4, diamonds: 175, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 4' },
  { day: 5, diamonds: 200, isMilestone: false, stickerUrl: '/stickers/fire.webp', label: 'Day 5' },
  { day: 6, diamonds: 250, isMilestone: false, stickerUrl: '/stickers/lightning.webp', label: 'Day 6' },
  { day: 7, diamonds: 500, isMilestone: true, stickerUrl: '/stickers/crown.webp', label: 'Week 1 Bonus' },
  { day: 8, diamonds: 225, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 8' },
  { day: 9, diamonds: 250, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 9' },
  { day: 10, diamonds: 275, isMilestone: false, stickerUrl: '/stickers/party.webp', label: 'Day 10' },
  { day: 11, diamonds: 300, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 11' },
  { day: 12, diamonds: 350, isMilestone: false, stickerUrl: '/stickers/star.webp', label: 'Day 12' },
  { day: 13, diamonds: 400, isMilestone: false, stickerUrl: '/stickers/rocket.webp', label: 'Day 13' },
  { day: 14, diamonds: 750, isMilestone: true, stickerUrl: '/stickers/trophy.webp', label: 'Week 2 Bonus' },
  { day: 15, diamonds: 350, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 15' },
  { day: 16, diamonds: 400, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 16' },
  { day: 17, diamonds: 450, isMilestone: false, stickerUrl: '/stickers/sparkle-star.webp', label: 'Day 17' },
  { day: 18, diamonds: 500, isMilestone: false, stickerUrl: '/stickers/champagne.webp', label: 'Day 18' },
  { day: 19, diamonds: 550, isMilestone: false, stickerUrl: '/stickers/sunglasses.webp', label: 'Day 19' },
  { day: 20, diamonds: 600, isMilestone: false, stickerUrl: '/stickers/money-wings.webp', label: 'Day 20' },
  { day: 21, diamonds: 1000, isMilestone: true, stickerUrl: '/stickers/crown.webp', label: 'Week 3 Bonus' },
  { day: 22, diamonds: 500, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 22' },
  { day: 23, diamonds: 550, isMilestone: false, stickerUrl: '/stickers/gem.webp', label: 'Day 23' },
  { day: 24, diamonds: 600, isMilestone: false, stickerUrl: '/stickers/lightning.webp', label: 'Day 24' },
  { day: 25, diamonds: 650, isMilestone: false, stickerUrl: '/stickers/fire.webp', label: 'Day 25' },
  { day: 26, diamonds: 700, isMilestone: false, stickerUrl: '/stickers/rocket.webp', label: 'Day 26' },
  { day: 27, diamonds: 800, isMilestone: false, stickerUrl: '/stickers/star.webp', label: 'Day 27' },
  { day: 28, diamonds: 900, isMilestone: false, stickerUrl: '/stickers/unicorn.webp', label: 'Day 28' },
  { day: 29, diamonds: 1000, isMilestone: false, stickerUrl: '/stickers/trophy.webp', label: 'Day 29' },
  { day: 30, diamonds: 2500, isMilestone: true, stickerUrl: '/stickers/dragon.webp', label: 'Day 30 Grand Prize' },
];

export const TOTAL_30_DAY_DIAMONDS = DAILY_DIAMOND_REWARDS.reduce(
  (sum, item) => sum + item.diamonds,
  0
);

export function getRewardForDay(day) {
  const idx = Math.max(1, Math.min(30, Number(day) || 1)) - 1;
  return DAILY_DIAMOND_REWARDS[idx] || DAILY_DIAMOND_REWARDS[0];
}
