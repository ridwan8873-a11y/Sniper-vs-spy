import type { RankInfo } from '../shared/ranks.ts';
import type { BotDifficulty, MatchMode, RoleType } from '../server/matchEngine.ts';

export type PresenceStatus = 'ONLINE' | 'OFFLINE' | 'IN MATCH' | 'IN LOBBY';

export interface PublicUser {
  id: number;
  playerId: string;
  username: string;
  avatar: string;
  level: number;
  xp: number;
  nextLevelXp: number;
  totalMatches: number;
  totalWins: number;
  totalLosses: number;
  winRate: number;
  sniperStats: {
    matches: number;
    wins: number;
    shotsFired: number;
    shotsHit: number;
    civilianHits: number;
    accuracy: number;
    rank: RankInfo;
  };
  spyStats: {
    matches: number;
    wins: number;
    terminalsHacked: number;
    extractions: number;
    rank: RankInfo;
  };
  lastSeenAt?: string;
  createdAt?: string;
  presence?: PresenceStatus;
  relation?: string;
  relationDirection?: string | null;
}

export interface FriendRequestItem {
  requestId: number;
  createdAt: string;
  player: PublicUser;
}

export interface SuggestedFriendItem {
  score: number;
  reason: string;
  player: PublicUser;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  message: string;
  payload?: Record<string, unknown>;
  isRead: boolean;
  expiresAt?: string;
  createdAt: string;
}

export interface GameInviteItem {
  inviteId: string;
  roomCode: string;
  fromUserId: number;
  fromUsername: string;
  toUserId: number;
  mode: 'private' | 'rematch';
  expiresAt: number;
}

export interface PartyInviteItem {
  inviteId: string;
  partyId: string;
  fromUserId: number;
  fromUsername: string;
  toUserId: number;
  expiresAt: number;
}

export interface RoomMemberView {
  userId: number;
  username: string;
  playerId: string;
  avatar: string;
  level: number;
  sniperRank: RankInfo;
  spyRank: RankInfo;
  ready: boolean;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  preferredRole?: RoleType;
  presence?: PresenceStatus;
  isLeader?: boolean;
}

export interface RoomView {
  code: string;
  hostId: number;
  mode: MatchMode;
  isRanked: boolean;
  members: RoomMemberView[];
}

export interface PartyView {
  id: string;
  leaderId: number;
  members: RoomMemberView[];
}

export interface LeaderboardEntry {
  id: number;
  playerId: string;
  username: string;
  avatar: string;
  level: number;
  totalWins: number;
  totalMatches: number;
  sniperWins: number;
  sniperRp: number;
  sniperRank: RankInfo;
  spyWins: number;
  spyRp: number;
  spyRank: RankInfo;
  combinedRp: number;
}

export interface MatchResultPayload {
  matchId: string;
  status: 'completed' | 'protected' | 'cancelled';
  reason: string;
  isRanked: boolean;
  winnerIdx: 0 | 1 | null;
  myIdx: 0 | 1;
  scores: [number, number];
  players: [RoomMemberView, RoomMemberView];
  roundResults: Array<{
    round: number;
    winnerIdx: 0 | 1;
    winnerRole: RoleType;
    reason: string;
    timeUsed: number;
  }>;
  opponentUserId: number | null;
  rankUpdate: {
    sniperRpDelta: number;
    spyRpDelta: number;
    oldSniperRank: RankInfo;
    newSniperRank: RankInfo;
    oldSpyRank: RankInfo;
    newSpyRank: RankInfo;
    xpGained: number;
    sniperPromoted: boolean;
    spyPromoted: boolean;
    sniperDemoted: boolean;
    spyDemoted: boolean;
  } | null;
}
