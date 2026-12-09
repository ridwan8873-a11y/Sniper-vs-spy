export type RankTierName =
  | 'Unranked'
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Master'
  | 'Grandmaster';

export type RankDivision = 'III' | 'II' | 'I' | '';

export interface RankInfo {
  tier: RankTierName;
  division: RankDivision;
  label: string;
  rp: number;
  placementPlayed: number;
  isPlacement: boolean;
  color: string;
  nextTierRp: number | null;
  progressPct: number;
}

export const PLACEMENT_MATCHES_REQUIRED = 3;
export const RP_WIN = 25;
export const RP_LOSS = -20;
export const RP_DRAW = 0;

export function getRankInfo(rp: number, placementPlayed: number): RankInfo {
  const safeRp = Math.max(0, Math.floor(rp));
  if (placementPlayed < PLACEMENT_MATCHES_REQUIRED) {
    return {
      tier: 'Unranked',
      division: '',
      label: `UNRANKED (${placementPlayed}/${PLACEMENT_MATCHES_REQUIRED})`,
      rp: safeRp,
      placementPlayed,
      isPlacement: true,
      color: '#94A3B8',
      nextTierRp: null,
      progressPct: Math.round((placementPlayed / PLACEMENT_MATCHES_REQUIRED) * 100),
    };
  }

  let tier: RankTierName = 'Bronze';
  let minRp = 0;
  let maxRp = 499;
  let color = '#CD7F32';

  if (safeRp >= 3000) {
    tier = 'Grandmaster';
    minRp = 3000;
    maxRp = 4500;
    color = '#F43F5E';
  } else if (safeRp >= 2500) {
    tier = 'Master';
    minRp = 2500;
    maxRp = 2999;
    color = '#A855F7';
  } else if (safeRp >= 2000) {
    tier = 'Diamond';
    minRp = 2000;
    maxRp = 2499;
    color = '#38BDF8';
  } else if (safeRp >= 1500) {
    tier = 'Platinum';
    minRp = 1500;
    maxRp = 1999;
    color = '#2DD4BF';
  } else if (safeRp >= 1000) {
    tier = 'Gold';
    minRp = 1000;
    maxRp = 1499;
    color = '#FACC15';
  } else if (safeRp >= 500) {
    tier = 'Silver';
    minRp = 500;
    maxRp = 999;
    color = '#CBD5E1';
  }

  const span = maxRp - minRp + 1;
  const rel = Math.min(span - 1, Math.max(0, safeRp - minRp));
  const third = span / 3;
  let division: RankDivision = 'III';
  if (rel >= third * 2) division = 'I';
  else if (rel >= third) division = 'II';

  const progressPct =
    tier === 'Grandmaster'
      ? 100
      : Math.min(100, Math.round(((safeRp - minRp) / 500) * 100));

  return {
    tier,
    division,
    label: `${tier.toUpperCase()} ${division}`,
    rp: safeRp,
    placementPlayed,
    isPlacement: false,
    color,
    nextTierRp: tier === 'Grandmaster' ? null : minRp + 500,
    progressPct,
  };
}

export function getTierOrder(tier: RankTierName): number {
  switch (tier) {
    case 'Unranked':
      return 0;
    case 'Bronze':
      return 1;
    case 'Silver':
      return 2;
    case 'Gold':
      return 3;
    case 'Platinum':
      return 4;
    case 'Diamond':
      return 5;
    case 'Master':
      return 6;
    case 'Grandmaster':
      return 7;
  }
}

export function getXpForNextLevel(level: number): number {
  return 100 + (level - 1) * 60;
}
