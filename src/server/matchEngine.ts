import crypto from 'crypto';
import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { and, eq, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { friendships, matchHistory, notifications, users } from '../db/schema.ts';
import {
  authenticateTokenString,
  formatPublicUser,
  type DbUser,
} from './auth.ts';
import type { PresenceProvider, PresenceStatus } from './socialRoutes.ts';
import {
  ARENA_HALF_SIZE,
  CANOPIES,
  clampPlazaPosition,
  EVAC_HOLD_SECONDS,
  EXTRACTION_POINT,
  FOUNTAIN_POS,
  HACK_DURATION_SECONDS,
  HOLD_BREATH_LASER_THRESHOLD,
  HOLD_BREATH_MAX_SECONDS,
  NPC_ARCHETYPES,
  NPC_WAYPOINTS,
  ROUND_DURATION_SECONDS,
  SMOKE_DURATION_SECONDS,
  SMOKE_RADIUS,
  SNIPER_MAX_BULLETS,
  SNIPER_ROOFTOP_POS,
  TERMINALS,
  TERMINALS_REQUIRED,
} from '../shared/arenaConfig.ts';
import {
  getRankInfo,
  getTierOrder,
  getXpForNextLevel,
  RP_DRAW,
  RP_LOSS,
  RP_WIN,
  type RankInfo,
} from '../shared/ranks.ts';

export type BotDifficulty = 'easy' | 'normal' | 'hard';
export type MatchMode = 'ranked' | 'quick' | 'private' | 'party' | 'bot';
export type RoleType = 'sniper' | 'spy';

interface ConnectedClient {
  ws: WebSocket;
  userId: number;
  username: string;
  playerId: string;
  avatar: string;
  level: number;
  sniperRp: number;
  sniperPlacementPlayed: number;
  spyRp: number;
  spyPlacementPlayed: number;
  lastPong: number;
}

interface PartyInvite {
  inviteId: string;
  partyId: string;
  fromUserId: number;
  fromUsername: string;
  toUserId: number;
  expiresAt: number;
}

interface GameInvite {
  inviteId: string;
  roomCode: string;
  fromUserId: number;
  fromUsername: string;
  toUserId: number;
  mode: 'private' | 'rematch';
  expiresAt: number;
}

interface Party {
  id: string;
  leaderId: number;
  memberIds: number[]; // Max 2 for 1v1
}

interface RoomMember {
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
}

interface PrivateRoom {
  code: string;
  hostId: number;
  mode: MatchMode;
  isRanked: boolean;
  members: RoomMember[];
  activeMatchId: string | null;
  createdAt: number;
}

interface QueueEntry {
  userId: number;
  ranked: boolean;
  rating: number;
  joinedAt: number;
  botOffered: boolean;
}

interface NpcEntity {
  id: number;
  archetypeId: number;
  x: number;
  z: number;
  rotY: number;
  state: 'walk' | 'idle' | 'sit' | 'phone';
  targetX: number;
  targetZ: number;
  timer: number;
  panicUntil: number;
}

interface TerminalState {
  id: number;
  progress: number;
  hacked: boolean;
  beingHacked: boolean;
}

interface SmokeCloud {
  id: string;
  x: number;
  z: number;
  expiresAt: number;
}

interface PlayerMatchStats {
  sniperMatches: number;
  sniperWins: number;
  shotsFired: number;
  shotsHit: number;
  civilianHits: number;
  spyMatches: number;
  spyWins: number;
  terminalsHacked: number;
  extractions: number;
  recordedRounds: Set<number>;
}

interface ActiveMatch {
  id: string;
  mode: MatchMode;
  isRanked: boolean;
  roomCode?: string;
  botDifficulty?: BotDifficulty;
  players: [RoomMember, RoomMember]; // index 0 = human (or player1), index 1 = human or bot
  round: 1 | 2;
  phase: 'playing' | 'round_intermission' | 'finished';
  phaseEndsAt: number;
  roundTimeLeft: number;
  sniperPlayerIdx: 0 | 1;
  spyPlayerIdx: 0 | 1;
  scores: [number, number];
  playerStats: [PlayerMatchStats, PlayerMatchStats];
  roundResults: Array<{
    round: number;
    winnerIdx: 0 | 1;
    winnerRole: RoleType;
    reason: string;
    timeUsed: number;
  }>;
  // Round state
  spyArchetypeId: number;
  spyState: {
    x: number;
    z: number;
    rotY: number;
    action: 'idle' | 'walk' | 'sprint' | 'phone' | 'hack' | 'sit';
    stamina: number;
    smokeLeft: number;
    alive: boolean;
    evacProgress: number;
    terminalsHacked: number;
  };
  sniperState: {
    yaw: number;
    pitch: number;
    zoom: 1 | 3 | 6;
    bulletsLeft: number;
    holdingBreath: boolean;
    breathTime: number;
    laserActive: boolean;
    stunUntil: number;
    shotsFired: number;
    shotsHit: number;
    civilianHits: number;
  };
  npcs: NpcEntity[];
  terminals: TerminalState[];
  smokes: SmokeCloud[];
  // Bot internal AI memory
  botAi: {
    spyTargetTerminal: number | null;
    spyPauseUntil: number;
    spySprintUntil: number;
    sniperSuspicion: Map<number, number>; // -1 = spy, >=0 = npc id
    sniperTargetYaw: number;
    sniperTargetPitch: number;
    sniperNextScanAt: number;
    sniperLockedTarget: number | null;
    sniperLockStartAt: number;
    sniperLastShotAt: number;
  };
  // Disconnect / reconnect tracking
  disconnectedAt: Map<number, number>;
  lastTickAt: number;
}

const INVITE_TTL_MS = 60_000;
const RECONNECT_GRACE_MS = 15_000;

export class MatchEngine implements PresenceProvider {
  private wss: WebSocketServer;
  private clientsByUser = new Map<number, Set<ConnectedClient>>();
  private userByWs = new Map<WebSocket, ConnectedClient>();
  private rooms = new Map<string, PrivateRoom>();
  private userRoomCode = new Map<number, string>();
  private parties = new Map<string, Party>();
  private userPartyId = new Map<number, string>();
  private partyInvites = new Map<string, PartyInvite>();
  private gameInvites = new Map<string, GameInvite>();
  private queue: QueueEntry[] = [];
  private matches = new Map<string, ActiveMatch>();
  private userMatchId = new Map<number, string>();
  private tickInterval: NodeJS.Timeout;
  private slowTickInterval: NodeJS.Timeout;

  constructor(server: HttpServer) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => this.handleConnection(ws));

    // 20 Hz gameplay simulation loop
    this.tickInterval = setInterval(() => this.tickMatches(), 50);
    // 1 Hz matchmaking, invites expiry, and disconnect cleanup loop
    this.slowTickInterval = setInterval(() => this.tickSlow(), 1000);
  }

  public destroy() {
    clearInterval(this.tickInterval);
    clearInterval(this.slowTickInterval);
    this.wss.close();
  }

  public getStatus(userId: number): PresenceStatus {
    const clients = this.clientsByUser.get(userId);
    if (!clients || clients.size === 0) return 'OFFLINE';
    if (this.userMatchId.has(userId)) return 'IN MATCH';
    if (this.userRoomCode.has(userId) || this.userPartyId.has(userId)) return 'IN LOBBY';
    return 'ONLINE';
  }

  public pushNotification(userId: number, notification: Record<string, unknown>) {
    this.sendToUser(userId, { type: 'notification:new', notification });
  }

  private sendWs(ws: WebSocket, data: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  private sendToUser(userId: number, data: unknown) {
    const set = this.clientsByUser.get(userId);
    if (!set) return;
    const payload = JSON.stringify(data);
    for (const c of set) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(payload);
      }
    }
  }

  private handleConnection(ws: WebSocket) {
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; [key: string]: unknown };
        if (msg.type === 'auth') {
          await this.handleAuth(ws, String(msg.token || ''));
          return;
        }
        const client = this.userByWs.get(ws);
        if (!client) {
          this.sendWs(ws, { type: 'error', message: 'Not authenticated' });
          return;
        }
        client.lastPong = Date.now();
        await this.handleMessage(client, msg);
      } catch (err) {
        console.error('WS message error:', err);
      }
    });

    ws.on('close', () => {
      const client = this.userByWs.get(ws);
      if (!client) return;
      this.userByWs.delete(ws);
      const set = this.clientsByUser.get(client.userId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          this.clientsByUser.delete(client.userId);
          this.onUserFullyDisconnected(client.userId);
        }
      }
    });
  }

  private async handleAuth(ws: WebSocket, token: string) {
    const user = await authenticateTokenString(token);
    if (!user) {
      this.sendWs(ws, { type: 'auth:error', message: 'Sesi tidak valid.' });
      return;
    }

    await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, user.id));

    const client: ConnectedClient = {
      ws,
      userId: user.id,
      username: user.username,
      playerId: user.playerId,
      avatar: user.avatar,
      level: user.level,
      sniperRp: user.sniperRp,
      sniperPlacementPlayed: user.sniperPlacementPlayed,
      spyRp: user.spyRp,
      spyPlacementPlayed: user.spyPlacementPlayed,
      lastPong: Date.now(),
    };

    const wasOffline = !this.clientsByUser.has(user.id);
    if (!this.clientsByUser.has(user.id)) {
      this.clientsByUser.set(user.id, new Set());
    }
    this.clientsByUser.get(user.id)!.add(client);
    this.userByWs.set(ws, client);

    this.sendWs(ws, {
      type: 'auth:ok',
      user: formatPublicUser(user),
      activeMatchId: this.userMatchId.get(user.id) || null,
      activeRoomCode: this.userRoomCode.get(user.id) || null,
      activePartyId: this.userPartyId.get(user.id) || null,
    });

    // Notify online friends when user comes online
    if (wasOffline) {
      void this.notifyFriendsPresence(user, 'ONLINE');
    }

    // Re-attach if user has an active match (Reconnect handling!)
    const matchId = this.userMatchId.get(user.id);
    if (matchId) {
      const match = this.matches.get(matchId);
      if (match) {
        match.disconnectedAt.delete(user.id);
        this.sendMatchFullState(match, user.id);
        this.broadcastToMatch(match, {
          type: 'match:opponent_reconnected',
          userId: user.id,
        }, user.id);
      }
    }

    const roomCode = this.userRoomCode.get(user.id);
    if (roomCode && this.rooms.has(roomCode)) {
      this.sendWs(ws, { type: 'room:update', room: this.serializeRoom(this.rooms.get(roomCode)!) });
    }

    const partyId = this.userPartyId.get(user.id);
    if (partyId && this.parties.has(partyId)) {
      this.sendWs(ws, { type: 'party:update', party: await this.serializeParty(this.parties.get(partyId)!) });
    }
  }

  private async notifyFriendsPresence(user: DbUser, status: PresenceStatus) {
    try {
      const rows = await db
        .select()
        .from(friendships)
        .where(
          and(
            eq(friendships.status, 'accepted'),
            or(eq(friendships.requesterId, user.id), eq(friendships.addresseeId, user.id))
          )
        );
      for (const r of rows) {
        const friendId = r.requesterId === user.id ? r.addresseeId : r.requesterId;
        if (this.clientsByUser.has(friendId)) {
          this.sendToUser(friendId, {
            type: 'presence:friend',
            friendId: user.id,
            username: user.username,
            status,
          });
          if (status === 'ONLINE') {
            this.sendToUser(friendId, {
              type: 'notification:new',
              notification: {
                id: Date.now() + friendId,
                type: 'friend_online',
                title: 'Teman Online',
                message: `${user.username} sekarang sedang ONLINE.`,
                createdAt: new Date().toISOString(),
                isRead: false,
              },
            });
          }
        }
      }
    } catch (err) {
      console.error('Presence notify error:', err);
    }
  }

  private onUserFullyDisconnected(userId: number) {
    // Remove from matchmaking queue
    this.queue = this.queue.filter((q) => q.userId !== userId);

    // Mark reconnect timer if in active match
    const matchId = this.userMatchId.get(userId);
    if (matchId) {
      const match = this.matches.get(matchId);
      if (match && match.phase !== 'finished') {
        match.disconnectedAt.set(userId, Date.now());
        this.broadcastToMatch(
          match,
          {
            type: 'match:opponent_reconnecting',
            userId,
            graceSeconds: Math.round(RECONNECT_GRACE_MS / 1000),
          },
          userId
        );
      }
    } else {
      // Leave room if not in active match
      const roomCode = this.userRoomCode.get(userId);
      if (roomCode) {
        this.leaveRoom(userId, roomCode);
      }
    }
  }

  private async handleMessage(client: ConnectedClient, msg: { type: string; [key: string]: unknown }) {
    switch (msg.type) {
      case 'ping':
        this.sendWs(client.ws, { type: 'pong', ts: msg.ts });
        break;

      // ---------- MATCHMAKING ----------
      case 'queue:join':
        await this.joinQueue(client, Boolean(msg.ranked));
        break;
      case 'queue:leave':
        this.leaveQueue(client.userId);
        break;
      case 'queue:bot_accept':
        await this.startBotMatchFromQueue(
          client,
          (msg.difficulty as BotDifficulty) || 'normal',
          (msg.preferredRole as RoleType | undefined)
        );
        break;
      case 'bot:start':
        await this.startBotMatchDirect(
          client,
          (msg.difficulty as BotDifficulty) || 'normal',
          (msg.preferredRole as RoleType | undefined)
        );
        break;

      // ---------- PRIVATE ROOM ----------
      case 'room:create':
        await this.createRoom(client, Boolean(msg.ranked));
        break;
      case 'room:join':
        await this.joinRoom(client, String(msg.code || '').toUpperCase().trim());
        break;
      case 'room:leave':
        if (this.userRoomCode.has(client.userId)) {
          this.leaveRoom(client.userId, this.userRoomCode.get(client.userId)!);
        }
        break;
      case 'room:ready':
        this.toggleRoomReady(client.userId, Boolean(msg.ready));
        break;
      case 'room:swap_roles':
        this.swapRoomRoles(client.userId);
        break;
      case 'room:start':
        await this.startRoomMatch(client.userId);
        break;

      // ---------- INVITE FRIEND ----------
      case 'invite:send':
        await this.sendGameInvite(
          client,
          Number(msg.targetUserId),
          msg.mode === 'rematch' ? 'rematch' : 'private'
        );
        break;
      case 'invite:respond':
        await this.respondGameInvite(
          client,
          String(msg.inviteId || ''),
          Boolean(msg.accept)
        );
        break;

      // ---------- PARTY SYSTEM (MAX 2 FOR 1V1) ----------
      case 'party:create':
        await this.createParty(client);
        break;
      case 'party:invite':
        await this.sendPartyInvite(client, Number(msg.targetUserId));
        break;
      case 'party:respond':
        await this.respondPartyInvite(
          client,
          String(msg.inviteId || ''),
          Boolean(msg.accept)
        );
        break;
      case 'party:leave':
        await this.leaveParty(client.userId);
        break;
      case 'party:start_duel':
        await this.startPartyDuel(client.userId);
        break;

      // ---------- IN-MATCH REALTIME INPUT ----------
      case 'match:spy_input':
        this.handleSpyInput(client.userId, msg);
        break;
      case 'match:spy_smoke':
        this.handleSpySmoke(client.userId);
        break;
      case 'match:sniper_aim':
        this.handleSniperAim(client.userId, msg);
        break;
      case 'match:sniper_shoot':
        this.handleSniperShoot(client.userId, msg);
        break;
      case 'match:forfeit':
        await this.handleForfeit(client.userId);
        break;
    }
  }

  private async getRoomMemberFromDb(userId: number, preferredRole?: RoleType): Promise<RoomMember | null> {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const u = rows[0];
    if (!u) return null;
    return {
      userId: u.id,
      username: u.username,
      playerId: u.playerId,
      avatar: u.avatar,
      level: u.level,
      sniperRank: getRankInfo(u.sniperRp, u.sniperPlacementPlayed),
      spyRank: getRankInfo(u.spyRp, u.spyPlacementPlayed),
      ready: true,
      isBot: false,
      preferredRole,
    };
  }

  // =========================================================================
  // MATCHMAKING QUEUE
  // =========================================================================

  private async joinQueue(client: ConnectedClient, ranked: boolean) {
    if (this.userMatchId.has(client.userId)) {
      this.sendWs(client.ws, { type: 'queue:error', message: 'Anda sedang dalam pertandingan.' });
      return;
    }
    if (this.userRoomCode.has(client.userId)) {
      const code = this.userRoomCode.get(client.userId)!;
      const room = this.rooms.get(code);
      if (room && !room.activeMatchId && room.members.length <= 1) {
        this.leaveRoom(client.userId, code);
      } else {
        this.sendWs(client.ws, {
          type: 'queue:error',
          message: 'Keluar dari room terlebih dahulu sebelum mencari match.',
        });
        return;
      }
    }
    const existingEntry = this.queue.find((q) => q.userId === client.userId);
    if (existingEntry) {
      this.sendWs(client.ws, {
        type: 'queue:status',
        stage: 'Searching for players',
        ranked: existingEntry.ranked,
        elapsedSec: Math.floor((Date.now() - existingEntry.joinedAt) / 1000),
      });
      return;
    }

    const dbUserRows = await db.select().from(users).where(eq(users.id, client.userId)).limit(1);
    const u = dbUserRows[0];
    const rating = u ? Math.round((u.sniperRp + u.spyRp) / 2) : 0;

    this.queue.push({
      userId: client.userId,
      ranked,
      rating,
      joinedAt: Date.now(),
      botOffered: false,
    });

    this.sendWs(client.ws, {
      type: 'queue:status',
      stage: 'Searching for players',
      ranked,
      elapsedSec: 0,
    });

    await this.tryMatchQueue();
  }

  private leaveQueue(userId: number) {
    this.queue = this.queue.filter((q) => q.userId !== userId);
    this.sendToUser(userId, { type: 'queue:cancelled' });
  }

  private async tryMatchQueue() {
    if (this.queue.length < 2) return;
    const now = Date.now();

    for (let i = 0; i < this.queue.length; i++) {
      const a = this.queue[i];
      const waitSec = (now - a.joinedAt) / 1000;
      const tolerance = a.ranked ? 250 + waitSec * 60 : 99999;

      for (let j = i + 1; j < this.queue.length; j++) {
        const b = this.queue[j];
        if (a.ranked !== b.ranked) continue;
        if (Math.abs(a.rating - b.rating) <= tolerance) {
          this.queue.splice(j, 1);
          this.queue.splice(i, 1);

          const m1 = await this.getRoomMemberFromDb(a.userId, 'sniper');
          const m2 = await this.getRoomMemberFromDb(b.userId, 'spy');
          if (!m1 || !m2) return;

          this.sendToUser(a.userId, { type: 'queue:status', stage: 'Opponent found', ranked: a.ranked });
          this.sendToUser(b.userId, { type: 'queue:status', stage: 'Opponent found', ranked: b.ranked });

          setTimeout(() => {
            this.sendToUser(a.userId, { type: 'queue:status', stage: 'Connecting', ranked: a.ranked });
            this.sendToUser(b.userId, { type: 'queue:status', stage: 'Connecting', ranked: b.ranked });
          }, 450);

          setTimeout(() => {
            this.sendToUser(a.userId, { type: 'queue:status', stage: 'Match ready', ranked: a.ranked });
            this.sendToUser(b.userId, { type: 'queue:status', stage: 'Match ready', ranked: b.ranked });
            void this.createAndStartMatch(
              [m1, m2],
              a.ranked ? 'ranked' : 'quick',
              a.ranked
            );
          }, 950);
          return;
        }
      }
    }
  }

  private async startBotMatchFromQueue(
    client: ConnectedClient,
    difficulty: BotDifficulty,
    preferredRole?: RoleType
  ) {
    this.queue = this.queue.filter((q) => q.userId !== client.userId);
    await this.startBotMatchDirect(client, difficulty, preferredRole);
  }

  private async startBotMatchDirect(
    client: ConnectedClient,
    difficulty: BotDifficulty,
    preferredRole?: RoleType
  ) {
    if (this.userMatchId.has(client.userId)) {
      this.sendWs(client.ws, { type: 'error', message: 'Anda sudah berada dalam pertandingan.' });
      return;
    }
    if (this.userRoomCode.has(client.userId)) {
      this.leaveRoom(client.userId, this.userRoomCode.get(client.userId)!);
    }
    this.queue = this.queue.filter((q) => q.userId !== client.userId);
    const human = await this.getRoomMemberFromDb(client.userId, preferredRole || 'sniper');
    if (!human) return;

    const botRole: RoleType = (preferredRole || 'sniper') === 'sniper' ? 'spy' : 'sniper';
    const botNames: Record<BotDifficulty, string> = {
      easy: 'BOT_ROOKIE',
      normal: 'BOT_SENTINEL',
      hard: 'BOT_PHANTOM',
    };
    const botRp = difficulty === 'hard' ? 2100 : difficulty === 'normal' ? 1150 : 350;
    const botMember: RoomMember = {
      userId: -1,
      username: botNames[difficulty],
      playerId: `BOT-${difficulty.toUpperCase()}`,
      avatar: difficulty === 'hard' ? 'operative_03' : 'operative_05',
      level: difficulty === 'hard' ? 24 : difficulty === 'normal' ? 12 : 4,
      sniperRank: getRankInfo(botRp, 5),
      spyRank: getRankInfo(botRp, 5),
      ready: true,
      isBot: true,
      botDifficulty: difficulty,
      preferredRole: botRole,
    };

    await this.createAndStartMatch([human, botMember], 'bot', false, undefined, difficulty);
  }

  // =========================================================================
  // PRIVATE ROOMS
  // =========================================================================

  private generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += chars[crypto.randomInt(0, chars.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${crypto.randomInt(100, 999)}`;
  }

  private async createRoom(client: ConnectedClient, ranked: boolean): Promise<PrivateRoom | null> {
    if (this.userMatchId.has(client.userId) || this.userRoomCode.has(client.userId)) {
      this.sendWs(client.ws, {
        type: 'room:error',
        message: 'Anda sudah berada di room atau pertandingan lain.',
      });
      return null;
    }
    this.queue = this.queue.filter((q) => q.userId !== client.userId);
    const member = await this.getRoomMemberFromDb(client.userId, 'sniper');
    if (!member) return null;

    const code = this.generateRoomCode();
    const room: PrivateRoom = {
      code,
      hostId: client.userId,
      mode: 'private',
      isRanked: ranked,
      members: [member],
      activeMatchId: null,
      createdAt: Date.now(),
    };
    this.rooms.set(code, room);
    this.userRoomCode.set(client.userId, code);
    this.sendWs(client.ws, { type: 'room:update', room: this.serializeRoom(room) });
    return room;
  }

  private async joinRoom(client: ConnectedClient, code: string) {
    if (this.userMatchId.has(client.userId) || this.userRoomCode.has(client.userId)) {
      this.sendWs(client.ws, {
        type: 'room:error',
        message: 'Anda sudah berada di room atau pertandingan lain.',
      });
      return;
    }
    const room = this.rooms.get(code);
    if (!room) {
      this.sendWs(client.ws, { type: 'room:error', message: `Room ${code} tidak ditemukan.` });
      return;
    }
    if (room.members.length >= 2) {
      this.sendWs(client.ws, { type: 'room:error', message: 'Room sudah penuh (maksimal 2 pemain).' });
      return;
    }
    if (room.activeMatchId) {
      this.sendWs(client.ws, { type: 'room:error', message: 'Pertandingan di room ini sudah dimulai.' });
      return;
    }

    this.queue = this.queue.filter((q) => q.userId !== client.userId);
    const hostRole = room.members[0]?.preferredRole || 'sniper';
    const member = await this.getRoomMemberFromDb(
      client.userId,
      hostRole === 'sniper' ? 'spy' : 'sniper'
    );
    if (!member) return;
    member.ready = false;

    room.members.push(member);
    this.userRoomCode.set(client.userId, code);
    this.broadcastRoom(room);
  }

  private leaveRoom(userId: number, code: string) {
    const room = this.rooms.get(code);
    this.userRoomCode.delete(userId);
    if (!room) return;

    room.members = room.members.filter((m) => m.userId !== userId);
    this.sendToUser(userId, { type: 'room:left' });

    if (room.members.length === 0) {
      this.rooms.delete(code);
      return;
    }
    if (room.hostId === userId) {
      room.hostId = room.members[0].userId;
      room.members[0].ready = true;
    }
    this.broadcastRoom(room);
  }

  private toggleRoomReady(userId: number, ready: boolean) {
    const code = this.userRoomCode.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const m = room.members.find((x) => x.userId === userId);
    if (!m) return;
    m.ready = ready;
    this.broadcastRoom(room);
  }

  private swapRoomRoles(userId: number) {
    const code = this.userRoomCode.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.hostId !== userId) return;
    for (const m of room.members) {
      m.preferredRole = m.preferredRole === 'sniper' ? 'spy' : 'sniper';
    }
    this.broadcastRoom(room);
  }

  private async startRoomMatch(userId: number) {
    const code = this.userRoomCode.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.hostId !== userId) return;
    if (room.members.length !== 2) {
      this.sendToUser(userId, { type: 'room:error', message: 'Menunggu 1 pemain lagi untuk memulai.' });
      return;
    }
    if (!room.members.every((m) => m.ready || m.userId === room.hostId)) {
      this.sendToUser(userId, { type: 'room:error', message: 'Pemain tamu belum menekan Ready.' });
      return;
    }

    const match = await this.createAndStartMatch(
      [room.members[0], room.members[1]],
      'private',
      room.isRanked,
      room.code
    );
    room.activeMatchId = match.id;
  }

  private broadcastRoom(room: PrivateRoom) {
    const serialized = this.serializeRoom(room);
    for (const m of room.members) {
      this.sendToUser(m.userId, { type: 'room:update', room: serialized });
    }
  }

  private serializeRoom(room: PrivateRoom) {
    return {
      code: room.code,
      hostId: room.hostId,
      mode: room.mode,
      isRanked: room.isRanked,
      members: room.members,
    };
  }

  // =========================================================================
  // INVITE FRIEND SYSTEM
  // =========================================================================

  private async sendGameInvite(
    client: ConnectedClient,
    targetUserId: number,
    mode: 'private' | 'rematch'
  ) {
    if (!targetUserId || targetUserId === client.userId) return;

    // Ensure sender is in a room or create one automatically
    let code = this.userRoomCode.get(client.userId);
    if (!code) {
      const created = await this.createRoom(client, false);
      if (!created) return;
      code = created.code;
    }

    const inviteId = crypto.randomUUID();
    const expiresAt = Date.now() + INVITE_TTL_MS;
    const invite: GameInvite = {
      inviteId,
      roomCode: code,
      fromUserId: client.userId,
      fromUsername: client.username,
      toUserId: targetUserId,
      mode,
      expiresAt,
    };
    this.gameInvites.set(inviteId, invite);

    const title = mode === 'rematch' ? 'Undangan Rematch' : 'Undangan Bermain';
    const message =
      mode === 'rematch'
        ? `${client.username} mengundang Anda untuk Rematch (Room ${code}).`
        : `${client.username} mengundang Anda ke Private Room ${code}.`;

    const saved = await db
      .insert(notifications)
      .values({
        userId: targetUserId,
        fromUserId: client.userId,
        type: mode === 'rematch' ? 'rematch_invite' : 'game_invite',
        title,
        message,
        payload: { inviteId, roomCode: code, expiresAt },
        expiresAt: new Date(expiresAt),
      })
      .returning();

    this.sendToUser(targetUserId, {
      type: 'invite:received',
      invite,
      notification: saved[0],
    });
    this.sendWs(client.ws, {
      type: 'invite:sent',
      toUserId: targetUserId,
      roomCode: code,
      expiresAt,
    });
  }

  private async respondGameInvite(
    client: ConnectedClient,
    inviteId: string,
    accept: boolean
  ) {
    const invite = this.gameInvites.get(inviteId);
    if (!invite || invite.toUserId !== client.userId) {
      this.sendWs(client.ws, { type: 'invite:expired', message: 'Undangan sudah tidak berlaku.' });
      return;
    }
    this.gameInvites.delete(inviteId);

    if (Date.now() > invite.expiresAt) {
      this.sendWs(client.ws, {
        type: 'invite:expired',
        message: 'Undangan sudah kedaluwarsa (batas waktu 60 detik).',
      });
      return;
    }

    if (!accept) {
      this.sendToUser(invite.fromUserId, {
        type: 'invite:declined',
        username: client.username,
      });
      return;
    }

    // Prevent joining multiple rooms/matches simultaneously
    if (this.userMatchId.has(client.userId) || this.userRoomCode.has(client.userId)) {
      this.sendWs(client.ws, {
        type: 'room:error',
        message: 'Anda sudah berada di room atau pertandingan lain. Keluar terlebih dahulu.',
      });
      return;
    }

    await this.joinRoom(client, invite.roomCode);
  }

  // =========================================================================
  // PARTY SYSTEM (MAX 2 PLAYERS FOR 1V1)
  // =========================================================================

  private async createParty(client: ConnectedClient) {
    if (this.userPartyId.has(client.userId)) {
      const existing = this.parties.get(this.userPartyId.get(client.userId)!);
      if (existing) {
        this.sendWs(client.ws, { type: 'party:update', party: await this.serializeParty(existing) });
        return;
      }
    }
    const party: Party = {
      id: `PTY-${crypto.randomInt(1000, 9999)}`,
      leaderId: client.userId,
      memberIds: [client.userId],
    };
    this.parties.set(party.id, party);
    this.userPartyId.set(client.userId, party.id);
    this.sendWs(client.ws, { type: 'party:update', party: await this.serializeParty(party) });
  }

  private async sendPartyInvite(client: ConnectedClient, targetUserId: number) {
    if (!targetUserId || targetUserId === client.userId) return;
    if (!this.userPartyId.has(client.userId)) {
      await this.createParty(client);
    }
    const partyId = this.userPartyId.get(client.userId)!;
    const party = this.parties.get(partyId);
    if (!party) return;

    if (party.memberIds.length >= 2) {
      this.sendWs(client.ws, {
        type: 'party:error',
        message: 'Party mode utama 1 VS 1 maksimal berisi 2 pemain.',
      });
      return;
    }

    const inviteId = crypto.randomUUID();
    const expiresAt = Date.now() + INVITE_TTL_MS;
    const invite: PartyInvite = {
      inviteId,
      partyId,
      fromUserId: client.userId,
      fromUsername: client.username,
      toUserId: targetUserId,
      expiresAt,
    };
    this.partyInvites.set(inviteId, invite);

    this.sendToUser(targetUserId, { type: 'party:invite_received', invite });
    this.sendWs(client.ws, { type: 'party:invite_sent', toUserId: targetUserId });
  }

  private async respondPartyInvite(
    client: ConnectedClient,
    inviteId: string,
    accept: boolean
  ) {
    const invite = this.partyInvites.get(inviteId);
    if (!invite || invite.toUserId !== client.userId) {
      this.sendWs(client.ws, { type: 'party:error', message: 'Undangan party tidak berlaku.' });
      return;
    }
    this.partyInvites.delete(inviteId);

    if (Date.now() > invite.expiresAt) {
      this.sendWs(client.ws, { type: 'party:error', message: 'Undangan party sudah kedaluwarsa.' });
      return;
    }
    if (!accept) {
      this.sendToUser(invite.fromUserId, {
        type: 'party:invite_declined',
        username: client.username,
      });
      return;
    }

    const party = this.parties.get(invite.partyId);
    if (!party || party.memberIds.length >= 2) {
      this.sendWs(client.ws, { type: 'party:error', message: 'Party sudah penuh atau bubar.' });
      return;
    }

    if (this.userPartyId.has(client.userId)) {
      await this.leaveParty(client.userId);
    }

    party.memberIds.push(client.userId);
    this.userPartyId.set(client.userId, party.id);

    const serialized = await this.serializeParty(party);
    for (const uid of party.memberIds) {
      this.sendToUser(uid, { type: 'party:update', party: serialized });
    }
  }

  private async leaveParty(userId: number) {
    const partyId = this.userPartyId.get(userId);
    if (!partyId) return;
    this.userPartyId.delete(userId);
    const party = this.parties.get(partyId);
    this.sendToUser(userId, { type: 'party:left' });
    if (!party) return;

    party.memberIds = party.memberIds.filter((id) => id !== userId);
    if (party.memberIds.length === 0) {
      this.parties.delete(partyId);
      return;
    }
    if (party.leaderId === userId) {
      party.leaderId = party.memberIds[0];
    }
    const serialized = await this.serializeParty(party);
    for (const uid of party.memberIds) {
      this.sendToUser(uid, { type: 'party:update', party: serialized });
    }
  }

  private async startPartyDuel(userId: number) {
    const partyId = this.userPartyId.get(userId);
    if (!partyId) return;
    const party = this.parties.get(partyId);
    if (!party || party.leaderId !== userId) return;
    if (party.memberIds.length !== 2) {
      this.sendToUser(userId, {
        type: 'party:error',
        message: 'Butuh 2 pemain di party untuk memulai duel 1 VS 1.',
      });
      return;
    }

    const m1 = await this.getRoomMemberFromDb(party.memberIds[0], 'sniper');
    const m2 = await this.getRoomMemberFromDb(party.memberIds[1], 'spy');
    if (!m1 || !m2) return;
    await this.createAndStartMatch([m1, m2], 'party', false);
  }

  private async serializeParty(party: Party) {
    const members = [];
    for (const uid of party.memberIds) {
      const m = await this.getRoomMemberFromDb(uid);
      if (m) {
        members.push({
          ...m,
          presence: this.getStatus(uid),
          isLeader: uid === party.leaderId,
        });
      }
    }
    return {
      id: party.id,
      leaderId: party.leaderId,
      members,
    };
  }

  // =========================================================================
  // MATCH CREATION & ROUND SETUP
  // =========================================================================

  private createInitialNpcs(): NpcEntity[] {
    const npcs: NpcEntity[] = [];
    for (let i = 0; i < 18; i++) {
      const wp = NPC_WAYPOINTS[i % NPC_WAYPOINTS.length];
      const jitterX = (Math.random() - 0.5) * 2.5;
      const jitterZ = (Math.random() - 0.5) * 2.5;
      const clamped = clampPlazaPosition(wp.x + jitterX, wp.z + jitterZ);
      const nextWp = NPC_WAYPOINTS[(i + 5) % NPC_WAYPOINTS.length];
      npcs.push({
        id: i,
        archetypeId: i % NPC_ARCHETYPES.length,
        x: clamped.x,
        z: clamped.z,
        rotY: Math.random() * Math.PI * 2,
        state: i % 5 === 0 ? 'phone' : 'walk',
        targetX: nextWp.x,
        targetZ: nextWp.z,
        timer: 2 + Math.random() * 5,
        panicUntil: 0,
      });
    }
    return npcs;
  }

  private async createAndStartMatch(
    players: [RoomMember, RoomMember],
    mode: MatchMode,
    isRanked: boolean,
    roomCode?: string,
    botDifficulty?: BotDifficulty
  ): Promise<ActiveMatch> {
    const id = `MCH-${crypto.randomUUID().slice(0, 8)}`;
    const firstSniperIdx: 0 | 1 = players[0].preferredRole === 'spy' ? 1 : 0;
    const firstSpyIdx: 0 | 1 = firstSniperIdx === 0 ? 1 : 0;

    const match: ActiveMatch = {
      id,
      mode,
      isRanked,
      roomCode,
      botDifficulty,
      players,
      round: 1,
      phase: 'playing',
      phaseEndsAt: Date.now() + ROUND_DURATION_SECONDS * 1000,
      roundTimeLeft: ROUND_DURATION_SECONDS,
      sniperPlayerIdx: firstSniperIdx,
      spyPlayerIdx: firstSpyIdx,
      scores: [0, 0],
      playerStats: [
        {
          sniperMatches: 0,
          sniperWins: 0,
          shotsFired: 0,
          shotsHit: 0,
          civilianHits: 0,
          spyMatches: 0,
          spyWins: 0,
          terminalsHacked: 0,
          extractions: 0,
          recordedRounds: new Set(),
        },
        {
          sniperMatches: 0,
          sniperWins: 0,
          shotsFired: 0,
          shotsHit: 0,
          civilianHits: 0,
          spyMatches: 0,
          spyWins: 0,
          terminalsHacked: 0,
          extractions: 0,
          recordedRounds: new Set(),
        },
      ],
      roundResults: [],
      spyArchetypeId: 0,
      spyState: {
        x: 0,
        z: 10,
        rotY: Math.PI,
        action: 'walk',
        stamina: 100,
        smokeLeft: 1,
        alive: true,
        evacProgress: 0,
        terminalsHacked: 0,
      },
      sniperState: {
        yaw: 0,
        pitch: -0.45,
        zoom: 1,
        bulletsLeft: SNIPER_MAX_BULLETS,
        holdingBreath: false,
        breathTime: 0,
        laserActive: false,
        stunUntil: 0,
        shotsFired: 0,
        shotsHit: 0,
        civilianHits: 0,
      },
      npcs: [],
      terminals: [],
      smokes: [],
      botAi: {
        spyTargetTerminal: null,
        spyPauseUntil: 0,
        spySprintUntil: 0,
        sniperSuspicion: new Map(),
        sniperTargetYaw: 0,
        sniperTargetPitch: -0.45,
        sniperNextScanAt: 0,
        sniperLockedTarget: null,
        sniperLockStartAt: 0,
        sniperLastShotAt: 0,
      },
      disconnectedAt: new Map(),
      lastTickAt: Date.now(),
    };

    this.initRoundState(match);
    this.matches.set(id, match);

    for (const p of players) {
      if (!p.isBot) {
        this.userMatchId.set(p.userId, id);
      }
    }

    // Send full initial state to human players
    for (const p of players) {
      if (!p.isBot) {
        this.sendMatchFullState(match, p.userId);
      }
    }

    return match;
  }

  private initRoundState(match: ActiveMatch) {
    match.phase = 'playing';
    match.roundTimeLeft = ROUND_DURATION_SECONDS;
    match.phaseEndsAt = Date.now() + ROUND_DURATION_SECONDS * 1000;
    match.npcs = this.createInitialNpcs();
    match.terminals = TERMINALS.map((t) => ({
      id: t.id,
      progress: 0,
      hacked: false,
      beingHacked: false,
    }));
    match.smokes = [];

    // Spy starts disguised matching one of the NPC archetypes!
    const chosenArch = crypto.randomInt(0, NPC_ARCHETYPES.length);
    const spawnWp = NPC_WAYPOINTS[crypto.randomInt(0, NPC_WAYPOINTS.length)];
    match.spyArchetypeId = chosenArch;
    match.spyState = {
      x: spawnWp.x,
      z: spawnWp.z,
      rotY: Math.random() * Math.PI * 2,
      action: 'walk',
      stamina: 100,
      smokeLeft: 1,
      alive: true,
      evacProgress: 0,
      terminalsHacked: 0,
    };

    match.sniperState = {
      yaw: 0,
      pitch: -0.42,
      zoom: 1,
      bulletsLeft: SNIPER_MAX_BULLETS,
      holdingBreath: false,
      breathTime: 0,
      laserActive: false,
      stunUntil: 0,
      shotsFired: 0,
      shotsHit: 0,
      civilianHits: 0,
    };

    match.botAi = {
      spyTargetTerminal: null,
      spyPauseUntil: 0,
      spySprintUntil: 0,
      sniperSuspicion: new Map(),
      sniperTargetYaw: 0,
      sniperTargetPitch: -0.42,
      sniperNextScanAt: 0,
      sniperLockedTarget: null,
      sniperLockStartAt: 0,
      sniperLastShotAt: 0,
    };
  }

  private sendMatchFullState(match: ActiveMatch, targetUserId: number) {
    const myIdx = match.players[0].userId === targetUserId ? 0 : 1;
    const myRole: RoleType = match.sniperPlayerIdx === myIdx ? 'sniper' : 'spy';
    this.sendToUser(targetUserId, {
      type: 'match:init',
      matchId: match.id,
      mode: match.mode,
      isRanked: match.isRanked,
      round: match.round,
      myIdx,
      myRole,
      players: match.players,
      scores: match.scores,
      roundTimeLeft: match.roundTimeLeft,
      spyArchetypeId: match.spyArchetypeId,
      spyState: match.spyState,
      sniperState: match.sniperState,
      npcs: match.npcs,
      terminals: match.terminals,
      smokes: match.smokes,
    });
  }

  private broadcastToMatch(match: ActiveMatch, payload: unknown, excludeUserId?: number) {
    for (const p of match.players) {
      if (!p.isBot && p.userId !== excludeUserId) {
        this.sendToUser(p.userId, payload);
      }
    }
  }

  // =========================================================================
  // PLAYER REALTIME INPUT HANDLERS
  // =========================================================================

  private handleSpyInput(userId: number, msg: { [key: string]: unknown }) {
    const matchId = this.userMatchId.get(userId);
    if (!matchId) return;
    const match = this.matches.get(matchId);
    if (!match || match.phase !== 'playing') return;
    const spyPlayer = match.players[match.spyPlayerIdx];
    if (spyPlayer.userId !== userId || !match.spyState.alive) return;

    const moveX = Number(msg.moveX || 0);
    const moveZ = Number(msg.moveZ || 0);
    const rotY = Number(msg.rotY ?? match.spyState.rotY);
    const sprint = Boolean(msg.sprint);
    const phone = Boolean(msg.phone);
    const hack = Boolean(msg.hack);

    const dt = 0.05;
    const len = Math.hypot(moveX, moveZ);
    const moving = len > 0.08;

    let action: 'idle' | 'walk' | 'sprint' | 'phone' | 'hack' | 'sit' = 'idle';

    if (hack) {
      // Check if near an unhacked terminal
      const near = this.findNearestUnhackedTerminal(match);
      if (near) {
        action = 'hack';
      }
    }

    if (action !== 'hack' && phone && !moving) {
      action = 'phone';
    } else if (action !== 'hack' && moving) {
      const canSprint = sprint && match.spyState.stamina > 5;
      action = canSprint ? 'sprint' : 'walk';
      const speed = canSprint ? 4.6 : 2.25;
      const nx = match.spyState.x + (moveX / len) * speed * dt;
      const nz = match.spyState.z + (moveZ / len) * speed * dt;
      const clamped = clampPlazaPosition(nx, nz);
      match.spyState.x = clamped.x;
      match.spyState.z = clamped.z;
      match.spyState.rotY = rotY;
      if (canSprint) {
        match.spyState.stamina = Math.max(0, match.spyState.stamina - 22 * dt);
      } else {
        match.spyState.stamina = Math.min(100, match.spyState.stamina + 10 * dt);
      }
    } else {
      match.spyState.stamina = Math.min(100, match.spyState.stamina + 14 * dt);
      if (action === 'idle') {
        match.spyState.rotY = rotY;
      }
    }

    match.spyState.action = action;
  }

  private handleSpySmoke(userId: number) {
    const matchId = this.userMatchId.get(userId);
    if (!matchId) return;
    const match = this.matches.get(matchId);
    if (!match || match.phase !== 'playing') return;
    const spyPlayer = match.players[match.spyPlayerIdx];
    if (spyPlayer.userId !== userId || !match.spyState.alive) return;

    if (match.spyState.smokeLeft <= 0) return;
    match.spyState.smokeLeft -= 1;
    const cloud: SmokeCloud = {
      id: crypto.randomUUID(),
      x: match.spyState.x,
      z: match.spyState.z,
      expiresAt: Date.now() + SMOKE_DURATION_SECONDS * 1000,
    };
    match.smokes.push(cloud);
    this.broadcastToMatch(match, { type: 'match:smoke_deployed', cloud });
  }

  private handleSniperAim(userId: number, msg: { [key: string]: unknown }) {
    const matchId = this.userMatchId.get(userId);
    if (!matchId) return;
    const match = this.matches.get(matchId);
    if (!match || match.phase !== 'playing') return;
    const sniperPlayer = match.players[match.sniperPlayerIdx];
    if (sniperPlayer.userId !== userId) return;

    match.sniperState.yaw = Number(msg.yaw ?? match.sniperState.yaw);
    match.sniperState.pitch = Math.max(
      -1.35,
      Math.min(-0.08, Number(msg.pitch ?? match.sniperState.pitch))
    );
    const z = Number(msg.zoom);
    if (z === 1 || z === 3 || z === 6) {
      match.sniperState.zoom = z;
    }
    match.sniperState.holdingBreath = Boolean(msg.holdingBreath);
  }

  private handleSniperShoot(userId: number, msg: { [key: string]: unknown }) {
    const matchId = this.userMatchId.get(userId);
    if (!matchId) return;
    const match = this.matches.get(matchId);
    if (!match || match.phase !== 'playing') return;
    const sniperPlayer = match.players[match.sniperPlayerIdx];
    if (sniperPlayer.userId !== userId) return;

    const dirX = Number(msg.dirX || 0);
    const dirY = Number(msg.dirY || 0);
    const dirZ = Number(msg.dirZ || -1);
    void this.executeSniperShot(match, dirX, dirY, dirZ);
  }

  private async executeSniperShot(
    match: ActiveMatch,
    rawDx: number,
    rawDy: number,
    rawDz: number
  ) {
    const now = Date.now();
    if (match.sniperState.bulletsLeft <= 0 || now < match.sniperState.stunUntil) {
      return;
    }

    const len = Math.hypot(rawDx, rawDy, rawDz) || 1;
    const dx = rawDx / len;
    const dy = rawDy / len;
    const dz = rawDz / len;

    match.sniperState.bulletsLeft -= 1;
    match.sniperState.shotsFired += 1;
    match.sniperState.holdingBreath = false;
    match.sniperState.breathTime = 0;
    match.sniperState.laserActive = false;

    const ox = SNIPER_ROOFTOP_POS.x;
    const oy = SNIPER_ROOFTOP_POS.y;
    const oz = SNIPER_ROOFTOP_POS.z;

    // Check canopy roof occlusion (at y = 3.4)
    let maxDist = 200;
    if (dy < -0.01) {
      const tCanopy = (3.4 - oy) / dy;
      if (tCanopy > 0) {
        const hx = ox + dx * tCanopy;
        const hz = oz + dz * tCanopy;
        for (const c of CANOPIES) {
          if (
            Math.abs(hx - c.position.x) <= c.width / 2 &&
            Math.abs(hz - c.position.z) <= c.depth / 2
          ) {
            maxDist = Math.min(maxDist, tCanopy);
          }
        }
      }
    }

    // Ray-vs-vertical-cylinder hit helper (y from 0 to 1.75)
    const rayHitsCharacter = (cx: number, cz: number, radius: number): number | null => {
      // Closest approach in XZ plane
      const a = dx * dx + dz * dz;
      if (a < 0.0001) return null;
      const b = 2 * ((ox - cx) * dx + (oz - cz) * dz);
      const c = (ox - cx) * (ox - cx) + (oz - cz) * (oz - cz) - radius * radius;
      const disc = b * b - 4 * a * c;
      if (disc < 0) return null;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t <= 0 || t >= maxDist) return null;
      const hitY = oy + dy * t;
      if (hitY >= 0.0 && hitY <= 1.85) return t;
      return null;
    };

    let hitType: 'spy' | 'civilian' | 'miss' = 'miss';
    let bestT = maxDist;
    let hitNpcId: number | null = null;

    if (match.spyState.alive) {
      const spyT = rayHitsCharacter(match.spyState.x, match.spyState.z, 0.46);
      if (spyT !== null && spyT < bestT) {
        bestT = spyT;
        hitType = 'spy';
      }
    }

    for (const npc of match.npcs) {
      const npcT = rayHitsCharacter(npc.x, npc.z, 0.43);
      if (npcT !== null && npcT < bestT) {
        bestT = npcT;
        hitType = 'civilian';
        hitNpcId = npc.id;
      }
    }

    // Compute world impact point
    const groundT = dy < -0.001 ? Math.min(bestT, -oy / dy) : bestT;
    const impact = {
      x: ox + dx * groundT,
      y: Math.max(0, oy + dy * groundT),
      z: oz + dz * groundT,
    };

    if (hitType === 'spy') {
      match.sniperState.shotsHit += 1;
      match.spyState.alive = false;
      this.broadcastToMatch(match, {
        type: 'match:shot_event',
        hitType: 'spy',
        impact,
        bulletsLeft: match.sniperState.bulletsLeft,
      });
      await this.finishRound(match, match.sniperPlayerIdx, 'sniper', 'Spy berhasil dieliminasi!');
      return;
    }

    if (hitType === 'civilian') {
      match.sniperState.civilianHits += 1;
      match.sniperState.stunUntil = now + 4500; // 4.5s penalty jam!
      if (hitNpcId !== null) {
        const npc = match.npcs.find((n) => n.id === hitNpcId);
        if (npc) npc.panicUntil = now + 6000;
      }
      this.broadcastToMatch(match, {
        type: 'match:shot_event',
        hitType: 'civilian',
        impact,
        bulletsLeft: match.sniperState.bulletsLeft,
        penaltySeconds: 4.5,
      });
    } else {
      // Nearby NPCs panic slightly on missed shot
      for (const npc of match.npcs) {
        if (Math.hypot(npc.x - impact.x, npc.z - impact.z) < 5) {
          npc.panicUntil = now + 4000;
        }
      }
      this.broadcastToMatch(match, {
        type: 'match:shot_event',
        hitType: 'miss',
        impact,
        bulletsLeft: match.sniperState.bulletsLeft,
      });
    }

    // Out of ammo -> Spy wins round
    if (match.sniperState.bulletsLeft <= 0 && match.spyState.alive) {
      await this.finishRound(
        match,
        match.spyPlayerIdx,
        'spy',
        'Sniper kehabisan 3 peluru!'
      );
    }
  }

  private async handleForfeit(userId: number) {
    const matchId = this.userMatchId.get(userId);
    if (!matchId) return;
    const match = this.matches.get(matchId);
    if (!match || match.phase === 'finished') return;

    // Forfeit ends match safely; if ranked & mid-match, treat winner normally unless disconnected
    const winnerIdx: 0 | 1 = match.players[0].userId === userId ? 1 : 0;
    await this.concludeMatch(match, 'completed', winnerIdx, `${match.players[winnerIdx === 0 ? 1 : 0].username} menyerah.`);
  }

  // =========================================================================
  // SIMULATION LOOP (20 HZ)
  // =========================================================================

  private tickMatches() {
    const now = Date.now();
    for (const match of this.matches.values()) {
      const dt = Math.min(0.1, (now - match.lastTickAt) / 1000);
      match.lastTickAt = now;

      if (match.phase === 'round_intermission') {
        if (now >= match.phaseEndsAt) {
          // Swap roles for Round 2!
          match.round = 2;
          const prevSniper = match.sniperPlayerIdx;
          match.sniperPlayerIdx = match.spyPlayerIdx;
          match.spyPlayerIdx = prevSniper;
          this.initRoundState(match);
          for (const p of match.players) {
            if (!p.isBot) this.sendMatchFullState(match, p.userId);
          }
        }
        continue;
      }

      if (match.phase !== 'playing') continue;

      // 1. Round timer
      match.roundTimeLeft = Math.max(0, (match.phaseEndsAt - now) / 1000);
      if (match.roundTimeLeft <= 0) {
        void this.finishRound(match, match.spyPlayerIdx, 'spy', 'Waktu 3 menit habis!');
        continue;
      }

      // 2. Smoke expiration
      match.smokes = match.smokes.filter((s) => s.expiresAt > now);

      // 3. Sniper hold-breath & laser threshold
      if (match.sniperState.holdingBreath && now >= match.sniperState.stunUntil) {
        match.sniperState.breathTime += dt;
        if (match.sniperState.breathTime >= HOLD_BREATH_LASER_THRESHOLD) {
          match.sniperState.laserActive = true;
        }
        if (match.sniperState.breathTime >= HOLD_BREATH_MAX_SECONDS) {
          match.sniperState.holdingBreath = false;
          match.sniperState.breathTime = 0;
          match.sniperState.laserActive = false;
        }
      } else {
        match.sniperState.breathTime = Math.max(0, match.sniperState.breathTime - dt * 1.8);
        if (match.sniperState.breathTime < HOLD_BREATH_LASER_THRESHOLD) {
          match.sniperState.laserActive = false;
        }
      }

      // 4. Bot AI step (if bot is in match)
      const spyPlayer = match.players[match.spyPlayerIdx];
      const sniperPlayer = match.players[match.sniperPlayerIdx];
      if (spyPlayer.isBot) {
        this.stepBotSpy(match, spyPlayer.botDifficulty || 'normal', dt, now);
      }
      if (sniperPlayer.isBot) {
        this.stepBotSniper(match, sniperPlayer.botDifficulty || 'normal', dt, now);
      }

      // 5. Terminal hacking progress
      for (const t of match.terminals) {
        t.beingHacked = false;
      }
      if (match.spyState.action === 'hack' && match.spyState.alive) {
        const targetT = this.findNearestUnhackedTerminal(match);
        if (targetT) {
          targetT.beingHacked = true;
          targetT.progress = Math.min(1, targetT.progress + dt / HACK_DURATION_SECONDS);
          if (targetT.progress >= 1) {
            targetT.hacked = true;
            targetT.beingHacked = false;
            match.spyState.terminalsHacked += 1;
            this.broadcastToMatch(match, {
              type: 'match:terminal_hacked',
              terminalId: targetT.id,
              terminalsHacked: match.spyState.terminalsHacked,
            });
          }
        }
      }

      // 6. Extraction check (>= 3 terminals hacked)
      if (match.spyState.terminalsHacked >= TERMINALS_REQUIRED && match.spyState.alive) {
        const distEvac = Math.hypot(
          match.spyState.x - EXTRACTION_POINT.x,
          match.spyState.z - EXTRACTION_POINT.z
        );
        if (distEvac <= 2.75) {
          match.spyState.evacProgress = Math.min(
            1,
            match.spyState.evacProgress + dt / EVAC_HOLD_SECONDS
          );
          if (match.spyState.evacProgress >= 1) {
            void this.finishRound(
              match,
              match.spyPlayerIdx,
              'spy',
              'Spy berhasil meretas terminal dan mengevakuasi diri!'
            );
            continue;
          }
        } else {
          match.spyState.evacProgress = Math.max(0, match.spyState.evacProgress - dt * 0.6);
        }
      }

      // 7. Simulate 18 NPCs
      this.stepNpcs(match, dt, now);

      // 8. Broadcast 20 Hz snapshot
      this.broadcastToMatch(match, {
        type: 'match:state',
        roundTimeLeft: match.roundTimeLeft,
        spyState: match.spyState,
        sniperState: match.sniperState,
        terminals: match.terminals,
        smokes: match.smokes,
        npcs: match.npcs.map((n) => ({
          id: n.id,
          x: Math.round(n.x * 100) / 100,
          z: Math.round(n.z * 100) / 100,
          rotY: Math.round(n.rotY * 100) / 100,
          state: n.state,
        })),
      });
    }
  }

  private findNearestUnhackedTerminal(match: ActiveMatch): TerminalState | null {
    let best: TerminalState | null = null;
    let bestDist = 2.6;
    for (const t of match.terminals) {
      if (t.hacked) continue;
      const def = TERMINALS[t.id];
      const d = Math.hypot(match.spyState.x - def.position.x, match.spyState.z - def.position.z);
      if (d <= bestDist) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  private stepNpcs(match: ActiveMatch, dt: number, now: number) {
    for (const npc of match.npcs) {
      npc.timer -= dt;
      const panicked = npc.panicUntil > now;
      if (npc.state === 'walk' || panicked) {
        const dx = npc.targetX - npc.x;
        const dz = npc.targetZ - npc.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.6 || npc.timer <= 0) {
          const wp = NPC_WAYPOINTS[crypto.randomInt(0, NPC_WAYPOINTS.length)];
          npc.targetX = wp.x + (Math.random() - 0.5) * 2;
          npc.targetZ = wp.z + (Math.random() - 0.5) * 2;
          if (!panicked && Math.random() < 0.45) {
            const roll = Math.random();
            npc.state = roll < 0.45 ? 'phone' : roll < 0.75 ? 'idle' : 'sit';
            npc.timer = 2.5 + Math.random() * 4.0;
          } else {
            npc.state = 'walk';
            npc.timer = 5 + Math.random() * 6;
          }
        } else {
          const speed = panicked ? 4.2 : 2.1;
          const nx = npc.x + (dx / dist) * speed * dt;
          const nz = npc.z + (dz / dist) * speed * dt;
          const clamped = clampPlazaPosition(nx, nz);
          npc.x = clamped.x;
          npc.z = clamped.z;
          npc.rotY = Math.atan2(dx, dz);
        }
      } else if (npc.timer <= 0) {
        npc.state = 'walk';
        npc.timer = 5 + Math.random() * 7;
        const wp = NPC_WAYPOINTS[crypto.randomInt(0, NPC_WAYPOINTS.length)];
        npc.targetX = wp.x;
        npc.targetZ = wp.z;
      }
    }
  }

  // =========================================================================
  // BOT AI (EASY / NORMAL / HARD)
  // =========================================================================

  private stepBotSpy(match: ActiveMatch, diff: BotDifficulty, dt: number, now: number) {
    if (!match.spyState.alive) return;

    // Pause occasionally to blend in (phone check)
    if (now < match.botAi.spyPauseUntil) {
      match.spyState.action = 'phone';
      match.spyState.stamina = Math.min(100, match.spyState.stamina + 12 * dt);
      return;
    }

    // If 3 terminals hacked -> go to Extraction!
    let destX = EXTRACTION_POINT.x;
    let destZ = EXTRACTION_POINT.z;
    let goingToHack = false;

    if (match.spyState.terminalsHacked < TERMINALS_REQUIRED) {
      if (
        match.botAi.spyTargetTerminal === null ||
        match.terminals[match.botAi.spyTargetTerminal]?.hacked
      ) {
        const unhacked = match.terminals.filter((t) => !t.hacked);
        if (unhacked.length > 0) {
          const pick = unhacked[crypto.randomInt(0, unhacked.length)];
          match.botAi.spyTargetTerminal = pick.id;
        }
      }
      if (match.botAi.spyTargetTerminal !== null) {
        const tDef = TERMINALS[match.botAi.spyTargetTerminal];
        destX = tDef.position.x + Math.sin(tDef.rotationY) * 1.1;
        destZ = tDef.position.z + Math.cos(tDef.rotationY) * 1.1;
        goingToHack = true;
      }
    }

    const dx = destX - match.spyState.x;
    const dz = destZ - match.spyState.z;
    const dist = Math.hypot(dx, dz);

    // If sniper laser is shining & difficulty >= normal, throw smoke or evade!
    if (
      match.sniperState.laserActive &&
      match.spyState.smokeLeft > 0 &&
      diff !== 'easy' &&
      Math.random() < (diff === 'hard' ? 0.12 : 0.04)
    ) {
      match.spyState.smokeLeft -= 1;
      const cloud: SmokeCloud = {
        id: crypto.randomUUID(),
        x: match.spyState.x,
        z: match.spyState.z,
        expiresAt: now + SMOKE_DURATION_SECONDS * 1000,
      };
      match.smokes.push(cloud);
      this.broadcastToMatch(match, { type: 'match:smoke_deployed', cloud });
    }

    if (goingToHack && dist < 1.6) {
      // Throw smoke when hacking on Hard
      if (diff === 'hard' && match.spyState.smokeLeft > 0) {
        match.spyState.smokeLeft -= 1;
        const cloud: SmokeCloud = {
          id: crypto.randomUUID(),
          x: match.spyState.x,
          z: match.spyState.z,
          expiresAt: now + SMOKE_DURATION_SECONDS * 1000,
        };
        match.smokes.push(cloud);
        this.broadcastToMatch(match, { type: 'match:smoke_deployed', cloud });
      }
      match.spyState.action = 'hack';
      return;
    }

    if (!goingToHack && dist < 1.8) {
      match.spyState.action = 'idle';
      return;
    }

    // Move smoothly
    const shouldSprint =
      (diff === 'hard' && !goingToHack && dist > 8) ||
      (diff === 'easy' && Math.random() < 0.015) ||
      now < match.botAi.spySprintUntil;
    if (shouldSprint && match.spyState.stamina > 15) {
      match.spyState.action = 'sprint';
      match.spyState.stamina = Math.max(0, match.spyState.stamina - 22 * dt);
    } else {
      match.spyState.action = 'walk';
      match.spyState.stamina = Math.min(100, match.spyState.stamina + 10 * dt);
    }

    const speed = match.spyState.action === 'sprint' ? 4.5 : 2.2;
    const clamped = clampPlazaPosition(
      match.spyState.x + (dx / dist) * speed * dt,
      match.spyState.z + (dz / dist) * speed * dt
    );
    match.spyState.x = clamped.x;
    match.spyState.z = clamped.z;
    match.spyState.rotY = Math.atan2(dx, dz);

    // Random blend-in phone check on normal/hard
    if (diff !== 'easy' && Math.random() < 0.008) {
      match.botAi.spyPauseUntil = now + 2200;
    }
  }

  private stepBotSniper(match: ActiveMatch, diff: BotDifficulty, dt: number, now: number) {
    if (now < match.sniperState.stunUntil || match.sniperState.bulletsLeft <= 0) return;

    // Evaluate observable suspicion without cheating!
    const sus = match.botAi.sniperSuspicion;
    const spyHiddenInSmoke = match.smokes.some(
      (s) => Math.hypot(match.spyState.x - s.x, match.spyState.z - s.z) < SMOKE_RADIUS
    );

    if (!spyHiddenInSmoke && match.spyState.alive) {
      let cur = sus.get(-1) || 0;
      if (match.spyState.action === 'sprint') cur += (diff === 'hard' ? 42 : diff === 'normal' ? 28 : 14) * dt;
      if (match.spyState.action === 'hack') cur += (diff === 'hard' ? 55 : diff === 'normal' ? 36 : 20) * dt;
      if (match.spyState.evacProgress > 0.05) cur += 50 * dt;
      if (match.spyState.action === 'walk' || match.spyState.action === 'phone') {
        cur = Math.max(0, cur - 6 * dt);
      }
      sus.set(-1, cur);
    }

    // Also add slight noise suspicion to random running/panicking NPCs so Bot Sniper is realistic
    for (const npc of match.npcs) {
      let cur = sus.get(npc.id) || 0;
      if (npc.panicUntil > now) cur += 12 * dt;
      else cur = Math.max(0, cur - 8 * dt);
      sus.set(npc.id, cur);
    }

    const threshold = diff === 'hard' ? 35 : diff === 'normal' ? 50 : 72;
    let targetPos: { x: number; z: number } | null = null;
    let bestScore = threshold;

    const spyScore = sus.get(-1) || 0;
    if (spyScore >= bestScore && !spyHiddenInSmoke) {
      bestScore = spyScore;
      targetPos = { x: match.spyState.x, z: match.spyState.z };
    }
    for (const npc of match.npcs) {
      const s = sus.get(npc.id) || 0;
      if (s > bestScore) {
        bestScore = s;
        targetPos = { x: npc.x, z: npc.z };
      }
    }

    if (targetPos) {
      const dx = targetPos.x - SNIPER_ROOFTOP_POS.x;
      const dy = 1.15 - SNIPER_ROOFTOP_POS.y;
      const dz = targetPos.z - SNIPER_ROOFTOP_POS.z;
      const horiz = Math.hypot(dx, dz);
      match.botAi.sniperTargetYaw = Math.atan2(-dx, -dz);
      match.botAi.sniperTargetPitch = Math.atan2(dy, horiz);
      match.sniperState.zoom = diff === 'hard' ? 6 : 3;
      match.sniperState.holdingBreath = true;

      const aimSpeed = diff === 'hard' ? 4.5 : diff === 'normal' ? 2.8 : 1.6;
      match.sniperState.yaw += (match.botAi.sniperTargetYaw - match.sniperState.yaw) * Math.min(1, aimSpeed * dt);
      match.sniperState.pitch += (match.botAi.sniperTargetPitch - match.sniperState.pitch) * Math.min(1, aimSpeed * dt);

      const aimErr =
        Math.abs(match.botAi.sniperTargetYaw - match.sniperState.yaw) +
        Math.abs(match.botAi.sniperTargetPitch - match.sniperState.pitch);
      const fireCooldown = diff === 'hard' ? 2200 : diff === 'normal' ? 3400 : 4800;

      if (aimErr < 0.035 && now - match.botAi.sniperLastShotAt > fireCooldown) {
        match.botAi.sniperLastShotAt = now;
        const spread = diff === 'hard' ? 0.008 : diff === 'normal' ? 0.02 : 0.042;
        const syaw = match.sniperState.yaw + (Math.random() - 0.5) * spread;
        const spitch = match.sniperState.pitch + (Math.random() - 0.5) * spread;
        const dirX = -Math.sin(syaw) * Math.cos(spitch);
        const dirY = Math.sin(spitch);
        const dirZ = -Math.cos(syaw) * Math.cos(spitch);
        void this.executeSniperShot(match, dirX, dirY, dirZ);
      }
    } else {
      match.sniperState.holdingBreath = false;
      match.sniperState.zoom = 1;
      if (now > match.botAi.sniperNextScanAt) {
        match.botAi.sniperTargetYaw = (Math.random() - 0.5) * 0.9;
        match.botAi.sniperTargetPitch = -0.32 - Math.random() * 0.25;
        match.botAi.sniperNextScanAt = now + 2200 + Math.random() * 2000;
      }
      match.sniperState.yaw += (match.botAi.sniperTargetYaw - match.sniperState.yaw) * 1.4 * dt;
      match.sniperState.pitch += (match.botAi.sniperTargetPitch - match.sniperState.pitch) * 1.4 * dt;
    }
  }

  // =========================================================================
  // ROUND & MATCH CONCLUSION + SERVER-VALIDATED RANKED RP
  // =========================================================================

  private recordRoundPlayerStats(
    match: ActiveMatch,
    winnerIdx: 0 | 1 | null,
    winnerRole: RoleType | null,
    extracted: boolean
  ) {
    const sniperIdx = match.sniperPlayerIdx;
    const spyIdx = match.spyPlayerIdx;
    const sniperSt = match.playerStats[sniperIdx];
    const spySt = match.playerStats[spyIdx];

    if (!sniperSt.recordedRounds.has(match.round)) {
      sniperSt.recordedRounds.add(match.round);
      sniperSt.sniperMatches += 1;
      if (winnerIdx === sniperIdx && winnerRole === 'sniper') {
        sniperSt.sniperWins += 1;
      }
      sniperSt.shotsFired += match.sniperState.shotsFired;
      sniperSt.shotsHit += match.sniperState.shotsHit;
      sniperSt.civilianHits += match.sniperState.civilianHits;
    }

    if (!spySt.recordedRounds.has(match.round)) {
      spySt.recordedRounds.add(match.round);
      spySt.spyMatches += 1;
      if (winnerIdx === spyIdx && winnerRole === 'spy') {
        spySt.spyWins += 1;
      }
      spySt.terminalsHacked += match.spyState.terminalsHacked;
      if (extracted) {
        spySt.extractions += 1;
      }
    }
  }

  private async finishRound(
    match: ActiveMatch,
    winnerIdx: 0 | 1,
    winnerRole: RoleType,
    reason: string
  ) {
    if (match.phase !== 'playing') return;
    match.scores[winnerIdx] += 1;
    const timeUsed = Math.round(ROUND_DURATION_SECONDS - match.roundTimeLeft);

    const extracted = winnerRole === 'spy' && match.spyState.evacProgress >= 1;
    this.recordRoundPlayerStats(match, winnerIdx, winnerRole, extracted);

    match.roundResults.push({
      round: match.round,
      winnerIdx,
      winnerRole,
      reason,
      timeUsed,
    });

    if (match.round === 1) {
      match.phase = 'round_intermission';
      match.phaseEndsAt = Date.now() + 5000;
      this.broadcastToMatch(match, {
        type: 'match:round_end',
        round: 1,
        winnerIdx,
        winnerUsername: match.players[winnerIdx].username,
        winnerRole,
        reason,
        scores: match.scores,
        nextRoundInSec: 5,
      });
      return;
    }

    // Match finished after Round 2!
    let finalWinnerIdx: 0 | 1 | null = null;
    if (match.scores[0] > match.scores[1]) finalWinnerIdx = 0;
    else if (match.scores[1] > match.scores[0]) finalWinnerIdx = 1;
    else {
      // Tiebreak: faster winning round
      const r0 = match.roundResults.find((r) => r.winnerIdx === 0);
      const r1 = match.roundResults.find((r) => r.winnerIdx === 1);
      if (r0 && r1 && r0.timeUsed !== r1.timeUsed) {
        finalWinnerIdx = r0.timeUsed < r1.timeUsed ? 0 : 1;
      }
    }

    await this.concludeMatch(match, 'completed', finalWinnerIdx, reason);
  }

  private async concludeMatch(
    match: ActiveMatch,
    status: 'completed' | 'protected' | 'cancelled',
    winnerIdx: 0 | 1 | null,
    reason: string
  ) {
    if (match.phase === 'finished') return;
    const wasPlaying = match.phase === 'playing';
    match.phase = 'finished';

    // Capture any active-round partial stats if match ended early (forfeit / disconnect)
    if (wasPlaying) {
      this.recordRoundPlayerStats(match, null, null, false);
    }

    // Persist stats & server-validated Dual Ranked RP inside DB
    const rankSummaries: Array<{
      userId: number;
      sniperRpDelta: number;
      spyRpDelta: number;
      oldSniperRank: RankInfo;
      newSniperRank: RankInfo;
      oldSpyRank: RankInfo;
      newSpyRank: RankInfo;
      xpGained: number;
    }> = [];

    try {
      await db.transaction(async (tx) => {
        for (let idx = 0; idx < 2; idx++) {
          const member = match.players[idx];
          if (member.isBot) continue;

          const uRows = await tx.select().from(users).where(eq(users.id, member.userId)).limit(1);
          const u = uRows[0];
          if (!u) continue;

          const oldSniperRank = getRankInfo(u.sniperRp, u.sniperPlacementPlayed);
          const oldSpyRank = getRankInfo(u.spyRp, u.spyPlacementPlayed);
          const pStats = match.playerStats[idx];

          let sniperRpDelta = 0;
          let spyRpDelta = 0;
          let sniperPlacementInc = 0;
          let spyPlacementInc = 0;

          // Rank Protection: only adjust RP if status === 'completed' and match is ranked!
          if (match.isRanked && status === 'completed') {
            for (const rr of match.roundResults) {
              const myRoleInRound: RoleType =
                rr.winnerIdx === idx
                  ? rr.winnerRole
                  : rr.winnerRole === 'sniper'
                  ? 'spy'
                  : 'sniper';
              const wonRound = rr.winnerIdx === idx;
              if (myRoleInRound === 'sniper') {
                sniperPlacementInc += 1;
                sniperRpDelta += wonRound ? RP_WIN : RP_LOSS;
              } else {
                spyPlacementInc += 1;
                spyRpDelta += wonRound ? RP_WIN : RP_LOSS;
              }
            }
            if (winnerIdx === null && match.roundResults.length === 0) {
              sniperRpDelta = RP_DRAW;
              spyRpDelta = RP_DRAW;
            }
          }

          const newSniperRp = Math.max(0, u.sniperRp + sniperRpDelta);
          const newSpyRp = Math.max(0, u.spyRp + spyRpDelta);
          const newSniperPlacement = u.sniperPlacementPlayed + (sniperPlacementInc > 0 ? 1 : 0);
          const newSpyPlacement = u.spyPlacementPlayed + (spyPlacementInc > 0 ? 1 : 0);

          const isMatchWin = winnerIdx === idx;
          const isMatchLoss = winnerIdx !== null && winnerIdx !== idx && status === 'completed';
          const xpGained = status === 'completed' ? (isMatchWin ? 85 : 35) : 15;
          let newXp = u.xp + xpGained;
          let newLevel = u.level;
          while (newXp >= getXpForNextLevel(newLevel)) {
            newXp -= getXpForNextLevel(newLevel);
            newLevel += 1;
          }

          await tx
            .update(users)
            .set({
              level: newLevel,
              xp: newXp,
              totalMatches: u.totalMatches + (status === 'completed' ? 1 : 0),
              totalWins: u.totalWins + (isMatchWin ? 1 : 0),
              totalLosses: u.totalLosses + (isMatchLoss ? 1 : 0),
              sniperMatches: u.sniperMatches + pStats.sniperMatches,
              sniperWins: u.sniperWins + pStats.sniperWins,
              sniperShotsFired: u.sniperShotsFired + pStats.shotsFired,
              sniperShotsHit: u.sniperShotsHit + pStats.shotsHit,
              sniperCivilianHits: u.sniperCivilianHits + pStats.civilianHits,
              sniperRp: newSniperRp,
              sniperPlacementPlayed: newSniperPlacement,
              spyMatches: u.spyMatches + pStats.spyMatches,
              spyWins: u.spyWins + pStats.spyWins,
              spyTerminalsHacked: u.spyTerminalsHacked + pStats.terminalsHacked,
              spyExtractions: u.spyExtractions + pStats.extractions,
              spyRp: newSpyRp,
              spyPlacementPlayed: newSpyPlacement,
              lastSeenAt: new Date(),
            })
            .where(eq(users.id, u.id));

          rankSummaries.push({
            userId: u.id,
            sniperRpDelta: newSniperRp - u.sniperRp,
            spyRpDelta: newSpyRp - u.spyRp,
            oldSniperRank,
            newSniperRank: getRankInfo(newSniperRp, newSniperPlacement),
            oldSpyRank,
            newSpyRank: getRankInfo(newSpyRp, newSpyPlacement),
            xpGained,
          });
        }

        // Insert immutable match record
        const p1 = match.players[0];
        const p2 = match.players[1];
        const r1Sum = rankSummaries.find((r) => r.userId === p1.userId);
        const r2Sum = rankSummaries.find((r) => r.userId === p2.userId);

        await tx
          .insert(matchHistory)
          .values({
            matchUuid: match.id,
            mode: match.mode,
            isRanked: match.isRanked,
            status,
            player1Id: p1.userId,
            player2Id: p2.isBot ? null : p2.userId,
            botDifficulty: match.botDifficulty || null,
            winnerId:
              winnerIdx !== null && !match.players[winnerIdx].isBot
                ? match.players[winnerIdx].userId
                : null,
            player1SniperRpDelta: r1Sum?.sniperRpDelta || 0,
            player1SpyRpDelta: r1Sum?.spyRpDelta || 0,
            player2SniperRpDelta: r2Sum?.sniperRpDelta || 0,
            player2SpyRpDelta: r2Sum?.spyRpDelta || 0,
            summary: {
              scores: match.scores,
              rounds: match.roundResults,
              reason,
            },
          })
          .onConflictDoNothing();
      });
    } catch (err) {
      console.error('Failed to commit match results:', err);
    }

    // Broadcast final match result with rank animation metadata
    for (let idx = 0; idx < 2; idx++) {
      const member = match.players[idx];
      if (member.isBot) continue;

      const summary = rankSummaries.find((r) => r.userId === member.userId);
      const sniperPromoted =
        summary &&
        !summary.oldSniperRank.isPlacement &&
        !summary.newSniperRank.isPlacement &&
        (getTierOrder(summary.newSniperRank.tier) > getTierOrder(summary.oldSniperRank.tier) ||
          (summary.newSniperRank.tier === summary.oldSniperRank.tier &&
            summary.newSniperRank.division !== summary.oldSniperRank.division &&
            summary.sniperRpDelta > 0));
      const spyPromoted =
        summary &&
        !summary.oldSpyRank.isPlacement &&
        !summary.newSpyRank.isPlacement &&
        (getTierOrder(summary.newSpyRank.tier) > getTierOrder(summary.oldSpyRank.tier) ||
          (summary.newSpyRank.tier === summary.oldSpyRank.tier &&
            summary.newSpyRank.division !== summary.oldSpyRank.division &&
            summary.spyRpDelta > 0));

      const sniperDemoted =
        summary &&
        !summary.oldSniperRank.isPlacement &&
        !summary.newSniperRank.isPlacement &&
        (getTierOrder(summary.newSniperRank.tier) < getTierOrder(summary.oldSniperRank.tier) ||
          (summary.newSniperRank.tier === summary.oldSniperRank.tier &&
            summary.newSniperRank.division !== summary.oldSniperRank.division &&
            summary.sniperRpDelta < 0));
      const spyDemoted =
        summary &&
        !summary.oldSpyRank.isPlacement &&
        !summary.newSpyRank.isPlacement &&
        (getTierOrder(summary.newSpyRank.tier) < getTierOrder(summary.oldSpyRank.tier) ||
          (summary.newSpyRank.tier === summary.oldSpyRank.tier &&
            summary.newSpyRank.division !== summary.oldSpyRank.division &&
            summary.spyRpDelta < 0));

      this.sendToUser(member.userId, {
        type: 'match:end',
        matchId: match.id,
        status,
        reason,
        isRanked: match.isRanked,
        winnerIdx,
        myIdx: idx,
        scores: match.scores,
        players: match.players,
        roundResults: match.roundResults,
        opponentUserId: match.players[idx === 0 ? 1 : 0].isBot
          ? null
          : match.players[idx === 0 ? 1 : 0].userId,
        rankUpdate: summary
          ? {
              ...summary,
              sniperPromoted: Boolean(sniperPromoted),
              spyPromoted: Boolean(spyPromoted),
              sniperDemoted: Boolean(sniperDemoted),
              spyDemoted: Boolean(spyDemoted),
            }
          : null,
      });

      this.userMatchId.delete(member.userId);
    }

    if (match.roomCode && this.rooms.has(match.roomCode)) {
      const room = this.rooms.get(match.roomCode)!;
      room.activeMatchId = null;
      for (const m of room.members) {
        m.ready = m.userId === room.hostId;
      }
      this.broadcastRoom(room);
    }

    this.matches.delete(match.id);
  }

  // =========================================================================
  // 1 HZ SLOW TICK: QUEUE 15S BOT OFFER, INVITE EXPIRY, DISCONNECT TIMEOUTS
  // =========================================================================

  private tickSlow() {
    const now = Date.now();

    // 1. Matchmaking queue updates & 15s bot fallback offer
    for (const q of this.queue) {
      const elapsedSec = Math.floor((now - q.joinedAt) / 1000);
      this.sendToUser(q.userId, {
        type: 'queue:status',
        stage: elapsedSec < 3 ? 'Searching for players' : 'Searching...',
        ranked: q.ranked,
        elapsedSec,
      });
      if (elapsedSec >= 15 && !q.botOffered) {
        q.botOffered = true;
        this.sendToUser(q.userId, { type: 'queue:bot_offer', elapsedSec });
      }
    }
    void this.tryMatchQueue();

    // 2. Expire game & party invites
    for (const [id, inv] of this.gameInvites.entries()) {
      if (now > inv.expiresAt) {
        this.gameInvites.delete(id);
      }
    }
    for (const [id, inv] of this.partyInvites.entries()) {
      if (now > inv.expiresAt) {
        this.partyInvites.delete(id);
      }
    }

    // 3. Disconnect grace timeout -> Rank Protection
    for (const match of this.matches.values()) {
      if (match.phase === 'finished') continue;
      for (const [uid, droppedAt] of match.disconnectedAt.entries()) {
        if (now - droppedAt >= RECONNECT_GRACE_MS) {
          const remainingIdx: 0 | 1 = match.players[0].userId === uid ? 1 : 0;
          void this.concludeMatch(
            match,
            'protected',
            remainingIdx,
            'Lawan terputus koneksi. Rank Protection aktif (0 RP penalti).'
          );
          break;
        }
      }
    }
  }
}
