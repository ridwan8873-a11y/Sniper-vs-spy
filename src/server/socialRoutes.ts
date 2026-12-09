import type { Router } from 'express';
import express from 'express';
import { and, desc, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { friendships, matchHistory, notifications, users } from '../db/schema.ts';
import { formatPublicUser, requireAuth, type AuthRequest } from './auth.ts';
import { getRankInfo } from '../shared/ranks.ts';

export type PresenceStatus = 'ONLINE' | 'OFFLINE' | 'IN MATCH' | 'IN LOBBY';

export interface PresenceProvider {
  getStatus(userId: number): PresenceStatus;
  pushNotification(userId: number, notification: Record<string, unknown>): void;
}

export function createSocialRouter(presence: PresenceProvider): Router {
  const router = express.Router();

  // Search players by username or Player ID
  router.get('/search', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const q = String(req.query.q || '').trim();
      if (q.length < 2) {
        return res.json({ players: [] });
      }

      const rows = await db
        .select()
        .from(users)
        .where(
          and(
            ne(users.id, me.id),
            or(ilike(users.username, `%${q}%`), ilike(users.playerId, `%${q}%`))
          )
        )
        .limit(20);

      const myFriendships = await db
        .select()
        .from(friendships)
        .where(or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id)));

      const relationMap = new Map<number, { status: string; direction: string }>();
      for (const f of myFriendships) {
        const otherId = f.requesterId === me.id ? f.addresseeId : f.requesterId;
        relationMap.set(otherId, {
          status: f.status,
          direction: f.requesterId === me.id ? 'outgoing' : 'incoming',
        });
      }

      const players = rows.map((u) => {
        const rel = relationMap.get(u.id);
        return {
          ...formatPublicUser(u),
          presence: presence.getStatus(u.id),
          relation: rel ? rel.status : 'none',
          relationDirection: rel ? rel.direction : null,
        };
      });

      res.json({ players });
    } catch (error) {
      console.error('Search players error:', error);
      res.status(500).json({ error: 'Gagal mencari pemain.' });
    }
  });

  // Get friend list with live presence
  router.get('/friends', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const rows = await db
        .select()
        .from(friendships)
        .where(
          and(
            eq(friendships.status, 'accepted'),
            or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id))
          )
        );

      const friendIds = rows.map((r) =>
        r.requesterId === me.id ? r.addresseeId : r.requesterId
      );

      if (friendIds.length === 0) {
        return res.json({ friends: [] });
      }

      const friendUsers = await db
        .select()
        .from(users)
        .where(inArray(users.id, friendIds));
      const friends = friendUsers
        .map((u) => ({
          ...formatPublicUser(u),
          presence: presence.getStatus(u.id),
        }))
        .sort((a, b) => {
          const order = { 'IN LOBBY': 0, ONLINE: 1, 'IN MATCH': 2, OFFLINE: 3 };
          return order[a.presence] - order[b.presence];
        });

      res.json({ friends });
    } catch (error) {
      console.error('Get friends error:', error);
      res.status(500).json({ error: 'Gagal memuat daftar teman.' });
    }
  });

  // Get incoming and outgoing friend requests
  router.get('/requests', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const pending = await db
        .select()
        .from(friendships)
        .where(
          and(
            eq(friendships.status, 'pending'),
            or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id))
          )
        )
        .orderBy(desc(friendships.createdAt));

      const relatedIds = Array.from(
        new Set(pending.flatMap((p) => [p.requesterId, p.addresseeId]))
      );
      const relatedUsers =
        relatedIds.length > 0
          ? await db.select().from(users).where(inArray(users.id, relatedIds))
          : [];
      const userMap = new Map(relatedUsers.map((u) => [u.id, u]));

      const incoming = pending
        .filter((p) => p.addresseeId === me.id)
        .map((p) => {
          const sender = userMap.get(p.requesterId);
          return sender
            ? {
                requestId: p.id,
                createdAt: p.createdAt,
                player: {
                  ...formatPublicUser(sender),
                  presence: presence.getStatus(sender.id),
                },
              }
            : null;
        })
        .filter(Boolean);

      const outgoing = pending
        .filter((p) => p.requesterId === me.id)
        .map((p) => {
          const target = userMap.get(p.addresseeId);
          return target
            ? {
                requestId: p.id,
                createdAt: p.createdAt,
                player: {
                  ...formatPublicUser(target),
                  presence: presence.getStatus(target.id),
                },
              }
            : null;
        })
        .filter(Boolean);

      res.json({ incoming, outgoing });
    } catch (error) {
      console.error('Get friend requests error:', error);
      res.status(500).json({ error: 'Gagal memuat permintaan pertemanan.' });
    }
  });

  // Send friend request
  router.post('/request', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const targetUserId = Number(req.body?.targetUserId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === me.id) {
        return res.status(400).json({ error: 'Target pemain tidak valid.' });
      }

      const targetRows = await db
        .select()
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);
      const target = targetRows[0];
      if (!target) {
        return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
      }

      const existing = await db
        .select()
        .from(friendships)
        .where(
          or(
            and(
              eq(friendships.requesterId, me.id),
              eq(friendships.addresseeId, targetUserId)
            ),
            and(
              eq(friendships.requesterId, targetUserId),
              eq(friendships.addresseeId, me.id)
            )
          )
        )
        .limit(1);

      if (existing[0]) {
        if (existing[0].status === 'accepted') {
          return res.status(409).json({ error: 'Sudah berteman dengan pemain ini.' });
        }
        // If target already sent us a request, accept it automatically
        if (existing[0].requesterId === targetUserId) {
          await db
            .update(friendships)
            .set({ status: 'accepted', updatedAt: new Date() })
            .where(eq(friendships.id, existing[0].id));
          return res.json({ status: 'accepted' });
        }
        return res.status(409).json({ error: 'Permintaan pertemanan sudah terkirim.' });
      }

      const created = await db
        .insert(friendships)
        .values({
          requesterId: me.id,
          addresseeId: targetUserId,
          status: 'pending',
        })
        .returning();

      const notif = await db
        .insert(notifications)
        .values({
          userId: targetUserId,
          fromUserId: me.id,
          type: 'friend_request',
          title: 'Permintaan Pertemanan',
          message: `${me.username} (${me.playerId}) mengirim permintaan pertemanan.`,
          payload: {
            requestId: created[0].id,
            fromUserId: me.id,
            fromUsername: me.username,
          },
        })
        .returning();

      presence.pushNotification(targetUserId, notif[0]);
      res.status(201).json({ status: 'pending', requestId: created[0].id });
    } catch (error) {
      console.error('Send friend request error:', error);
      res.status(500).json({ error: 'Gagal mengirim permintaan pertemanan.' });
    }
  });

  // Accept or decline friend request
  router.post('/respond', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const requestId = Number(req.body?.requestId);
      const action = String(req.body?.action || '');
      if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ error: 'ID permintaan tidak valid.' });
      }

      const rows = await db
        .select()
        .from(friendships)
        .where(eq(friendships.id, requestId))
        .limit(1);

      const reqRow = rows[0];
      if (!reqRow) {
        return res.status(404).json({ error: 'Permintaan tidak ditemukan.' });
      }

      if (action === 'cancel' && reqRow.requesterId === me.id && reqRow.status === 'pending') {
        await db.delete(friendships).where(eq(friendships.id, requestId));
        return res.json({ ok: true, status: 'cancelled' });
      }

      if (reqRow.addresseeId !== me.id) {
        return res.status(403).json({ error: 'Tidak memiliki izin.' });
      }

      if (action === 'accept') {
        await db
          .update(friendships)
          .set({ status: 'accepted', updatedAt: new Date() })
          .where(eq(friendships.id, requestId));

        const notif = await db
          .insert(notifications)
          .values({
            userId: reqRow.requesterId,
            fromUserId: me.id,
            type: 'friend_accepted',
            title: 'Permintaan Diterima',
            message: `${me.username} menerima permintaan pertemanan Anda.`,
            payload: { friendId: me.id, username: me.username },
          })
          .returning();

        presence.pushNotification(reqRow.requesterId, notif[0]);
        return res.json({ ok: true, status: 'accepted' });
      }

      if (action === 'decline') {
        await db.delete(friendships).where(eq(friendships.id, requestId));
        return res.json({ ok: true, status: 'declined' });
      }

      res.status(400).json({ error: 'Aksi tidak valid.' });
    } catch (error) {
      console.error('Respond friend request error:', error);
      res.status(500).json({ error: 'Gagal memproses permintaan.' });
    }
  });

  // Remove friend
  router.delete('/friends/:friendId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const friendId = Number(req.params.friendId);
      if (!Number.isInteger(friendId) || friendId <= 0) {
        return res.status(400).json({ error: 'ID teman tidak valid.' });
      }
      await db
        .delete(friendships)
        .where(
          or(
            and(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, friendId)),
            and(eq(friendships.requesterId, friendId), eq(friendships.addresseeId, me.id))
          )
        );
      res.json({ ok: true });
    } catch (error) {
      console.error('Remove friend error:', error);
      res.status(500).json({ error: 'Gagal menghapus teman.' });
    }
  });

  // Get friend/player public profile
  router.get('/profile/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'ID pemain tidak valid.' });
      }
      const rows = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
      if (!rows[0]) {
        return res.status(404).json({ error: 'Profil pemain tidak ditemukan.' });
      }
      res.json({
        player: {
          ...formatPublicUser(rows[0]),
          presence: presence.getStatus(rows[0].id),
        },
      });
    } catch (error) {
      console.error('Get profile error:', error);
      res.status(500).json({ error: 'Gagal memuat profil.' });
    }
  });

  // Suggested Friends ("SARAN TEMAN ANDA")
  router.get('/suggestions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const relations = await db
        .select()
        .from(friendships)
        .where(or(eq(friendships.requesterId, me.id), eq(friendships.addresseeId, me.id)));

      const excludedIds = new Set<number>([me.id]);
      for (const r of relations) {
        excludedIds.add(r.requesterId);
        excludedIds.add(r.addresseeId);
      }

      // Check co-players from recent match history
      const myMatches = await db
        .select()
        .from(matchHistory)
        .where(or(eq(matchHistory.player1Id, me.id), eq(matchHistory.player2Id, me.id)))
        .orderBy(desc(matchHistory.createdAt))
        .limit(20);

      const coPlayerSet = new Set<number>();
      for (const m of myMatches) {
        if (m.player1Id !== me.id) coPlayerSet.add(m.player1Id);
        if (m.player2Id && m.player2Id !== me.id) coPlayerSet.add(m.player2Id);
      }

      const candidates = await db.select().from(users).limit(60);
      const now = Date.now();

      const scored = candidates
        .filter((u) => !excludedIds.has(u.id))
        .map((u) => {
          let score = 0;
          const reasons: string[] = [];

          if (coPlayerSet.has(u.id)) {
            score += 50;
            reasons.push('Pernah satu pertandingan');
          }

          const userPresence = presence.getStatus(u.id);
          const recentActive =
            userPresence !== 'OFFLINE' ||
            now - new Date(u.lastSeenAt).getTime() < 1000 * 60 * 45;
          if (recentActive) {
            score += 30;
            reasons.push('Aktif di waktu bersamaan');
          }

          const levelDiff = Math.abs(u.level - me.level);
          if (levelDiff <= 3) {
            score += 20 - levelDiff * 3;
            reasons.push('Level setara');
          }

          if (reasons.length === 0) {
            reasons.push('Pemain aktif Rooftop Arena');
          }

          return {
            score,
            reason: reasons[0],
            player: {
              ...formatPublicUser(u),
              presence: userPresence,
            },
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);

      res.json({ suggestions: scored });
    } catch (error) {
      console.error('Suggested friends error:', error);
      res.status(500).json({ error: 'Gagal memuat saran teman.' });
    }
  });

  // Notifications list & mark read
  router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, me.id))
        .orderBy(desc(notifications.createdAt))
        .limit(40);
      res.json({ notifications: rows });
    } catch (error) {
      console.error('Notifications error:', error);
      res.status(500).json({ error: 'Gagal memuat notifikasi.' });
    }
  });

  router.post('/notifications/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const id = req.body?.id ? Number(req.body.id) : null;
      if (id) {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(and(eq(notifications.id, id), eq(notifications.userId, me.id)));
      } else {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(eq(notifications.userId, me.id));
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Mark notification read error:', error);
      res.status(500).json({ error: 'Gagal memperbarui notifikasi.' });
    }
  });

  // Match History for current player
  router.get('/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const me = req.dbUser!;
      const rows = await db
        .select()
        .from(matchHistory)
        .where(or(eq(matchHistory.player1Id, me.id), eq(matchHistory.player2Id, me.id)))
        .orderBy(desc(matchHistory.createdAt))
        .limit(15);
      res.json({ history: rows });
    } catch (error) {
      console.error('Match history error:', error);
      res.status(500).json({ error: 'Gagal memuat riwayat pertandingan.' });
    }
  });

  // Global Ranked Leaderboards (Sniper, Spy, Overall)
  router.get('/leaderboard', async (req, res) => {
    try {
      const type = String(req.query.type || 'overall');
      const all = await db.select().from(users).limit(100);

      const mapped = all.map((u) => {
        const sniperRank = getRankInfo(u.sniperRp, u.sniperPlacementPlayed);
        const spyRank = getRankInfo(u.spyRp, u.spyPlacementPlayed);
        const combinedRp = u.sniperRp + u.spyRp;
        return {
          id: u.id,
          playerId: u.playerId,
          username: u.username,
          avatar: u.avatar,
          level: u.level,
          totalWins: u.totalWins,
          totalMatches: u.totalMatches,
          sniperWins: u.sniperWins,
          sniperRp: u.sniperRp,
          sniperRank,
          spyWins: u.spyWins,
          spyRp: u.spyRp,
          spyRank,
          combinedRp,
        };
      });

      if (type === 'sniper') {
        mapped.sort((a, b) => b.sniperRp - a.sniperRp || b.sniperWins - a.sniperWins);
      } else if (type === 'spy') {
        mapped.sort((a, b) => b.spyRp - a.spyRp || b.spyWins - a.spyWins);
      } else {
        mapped.sort((a, b) => b.combinedRp - a.combinedRp || b.totalWins - a.totalWins);
      }

      res.json({ leaderboard: mapped.slice(0, 50) });
    } catch (error) {
      console.error('Leaderboard error:', error);
      res.status(500).json({ error: 'Gagal memuat leaderboard.' });
    }
  });

  return router;
}
