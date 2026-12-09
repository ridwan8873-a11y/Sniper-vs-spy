import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase UID or custom local-auth UID
  playerId: text('player_id').notNull().unique(), // e.g. RFK-492018
  email: text('email').notNull().unique(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash'), // scrypt hash for email/username login (null for Google-only)
  recoveryQuestion: text('recovery_question'),
  recoveryAnswerHash: text('recovery_answer_hash'),
  avatar: text('avatar').notNull().default('operative_01'),
  level: integer('level').notNull().default(1),
  xp: integer('xp').notNull().default(0),

  // Overall stats
  totalMatches: integer('total_matches').notNull().default(0),
  totalWins: integer('total_wins').notNull().default(0),
  totalLosses: integer('total_losses').notNull().default(0),

  // Sniper stats & rank
  sniperMatches: integer('sniper_matches').notNull().default(0),
  sniperWins: integer('sniper_wins').notNull().default(0),
  sniperShotsFired: integer('sniper_shots_fired').notNull().default(0),
  sniperShotsHit: integer('sniper_shots_hit').notNull().default(0),
  sniperCivilianHits: integer('sniper_civilian_hits').notNull().default(0),
  sniperRp: integer('sniper_rp').notNull().default(0),
  sniperPlacementPlayed: integer('sniper_placement_played').notNull().default(0),

  // Spy stats & rank
  spyMatches: integer('spy_matches').notNull().default(0),
  spyWins: integer('spy_wins').notNull().default(0),
  spyTerminalsHacked: integer('spy_terminals_hacked').notNull().default(0),
  spyExtractions: integer('spy_extractions').notNull().default(0),
  spyRp: integer('spy_rp').notNull().default(0),
  spyPlacementPlayed: integer('spy_placement_played').notNull().default(0),

  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const friendships = pgTable(
  'friendships',
  {
    id: serial('id').primaryKey(),
    requesterId: integer('requester_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    addresseeId: integer('addressee_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('friendships_pair_idx').on(table.requesterId, table.addresseeId),
  ]
);

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(), // 'friend_request' | 'friend_accepted' | 'game_invite' | 'friend_online' | 'rematch_invite'
  fromUserId: integer('from_user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  message: text('message').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>(),
  isRead: boolean('is_read').notNull().default(false),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const matchHistory = pgTable('match_history', {
  id: serial('id').primaryKey(),
  matchUuid: text('match_uuid').notNull().unique(),
  mode: text('mode').notNull(), // 'ranked' | 'quick' | 'private' | 'party' | 'bot'
  isRanked: boolean('is_ranked').notNull().default(false),
  status: text('status').notNull(), // 'completed' | 'cancelled' | 'protected'
  player1Id: integer('player1_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  player2Id: integer('player2_id').references(() => users.id, { onDelete: 'set null' }), // null when bot
  botDifficulty: text('bot_difficulty'),
  winnerId: integer('winner_id').references(() => users.id, { onDelete: 'set null' }),
  player1SniperRpDelta: integer('player1_sniper_rp_delta').notNull().default(0),
  player1SpyRpDelta: integer('player1_spy_rp_delta').notNull().default(0),
  player2SniperRpDelta: integer('player2_sniper_rp_delta').notNull().default(0),
  player2SpyRpDelta: integer('player2_spy_rp_delta').notNull().default(0),
  summary: jsonb('summary').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const passwordResets = pgTable('password_resets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  resetCode: text('reset_code').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  used: boolean('used').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
