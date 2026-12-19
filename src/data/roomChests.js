export const ROOM_CHEST_TIERS = [
  {
    level: 1,
    name: 'Chest 1 · Royal Bronze',
    threshold: 110000,
    shortLabel: '1.1L',
    accent: '#f59e0b',
    rewardFrameId: 'meridian',
    rewardFrameName: 'Meridian Frame',
    rewardTheme: '',
    rewardBonusDiamonds: 15000,
    rewardSummary: 'Meridian Frame + 15,000 Bonus 💎',
  },
  {
    level: 2,
    name: 'Chest 2 · Imperial Gold',
    threshold: 500000,
    shortLabel: '5L',
    accent: '#38bdf8',
    rewardFrameId: 'regalia',
    rewardFrameName: 'Regalia Frame',
    rewardTheme: 'Imperial Gold Profile Theme',
    rewardBonusDiamonds: 75000,
    rewardSummary: 'Regalia Frame + Imperial Theme + 75,000 💎',
  },
  {
    level: 3,
    name: 'Chest 3 · Mythic Diamond',
    threshold: 1500000,
    shortLabel: '15L',
    accent: '#a855f7',
    rewardFrameId: 'seraph',
    rewardFrameName: 'Seraph Frame',
    rewardTheme: 'Mythic Diamond Profile Theme',
    rewardBonusDiamonds: 250000,
    rewardSummary: 'Seraph Frame + Mythic Theme + 2,50,000 💎',
  },
];

export function getNextRoomChestTier(totalDiamonds = 0) {
  const n = Math.max(0, Number(totalDiamonds) || 0);
  return ROOM_CHEST_TIERS.find((t) => n < t.threshold) || ROOM_CHEST_TIERS[ROOM_CHEST_TIERS.length - 1];
}

export function formatChestDiamonds(amount = 0) {
  return Math.max(0, Math.floor(Number(amount) || 0)).toLocaleString('en-IN');
}
