import crypto from 'crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { eq, or } from 'drizzle-orm';
import { db, withDbRetry } from '../db/index.ts';
import { passwordResets, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { AVATAR_OPTIONS } from '../shared/arenaConfig.ts';
import { getRankInfo, getXpForNextLevel } from '../shared/ranks.ts';

const ALLOWED_AVATARS: Set<string> = new Set(AVATAR_OPTIONS.map((a) => a.id));

const DETERMINISTIC_FALLBACK_SECRET = crypto
  .createHash('sha256')
  .update(
    `${process.env.SQL_PASSWORD || ''}:${process.env.APPLET_ID || 'rafka-studios-rooftop-arena'}`
  )
  .digest('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || DETERMINISTIC_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SessionPayload {
  userId: number;
  uid: string;
  exp: number;
}

export function signSessionToken(userId: number, uid: string): string {
  const payload: SessionPayload = {
    userId,
    uid,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function generatePlayerId(): string {
  const num = crypto.randomInt(100000, 999999);
  return `RFK-${num}`;
}

export type DbUser = typeof users.$inferSelect;

export function formatPublicUser(u: DbUser) {
  const winRate =
    u.totalMatches > 0 ? Math.round((u.totalWins / u.totalMatches) * 100) : 0;
  const accuracy =
    u.sniperShotsFired > 0
      ? Math.round((u.sniperShotsHit / u.sniperShotsFired) * 100)
      : 0;
  return {
    id: u.id,
    playerId: u.playerId,
    username: u.username,
    avatar: u.avatar,
    level: u.level,
    xp: u.xp,
    nextLevelXp: getXpForNextLevel(u.level),
    totalMatches: u.totalMatches,
    totalWins: u.totalWins,
    totalLosses: u.totalLosses,
    winRate,
    sniperStats: {
      matches: u.sniperMatches,
      wins: u.sniperWins,
      shotsFired: u.sniperShotsFired,
      shotsHit: u.sniperShotsHit,
      civilianHits: u.sniperCivilianHits,
      accuracy,
      rank: getRankInfo(u.sniperRp, u.sniperPlacementPlayed),
    },
    spyStats: {
      matches: u.spyMatches,
      wins: u.spyWins,
      terminalsHacked: u.spyTerminalsHacked,
      extractions: u.spyExtractions,
      rank: getRankInfo(u.spyRp, u.spyPlacementPlayed),
    },
    lastSeenAt: u.lastSeenAt,
    createdAt: u.createdAt,
  };
}

export interface AuthRequest extends Request {
  dbUser?: DbUser;
}

function extractCookieToken(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const pairs = raw.split(';');
  for (const p of pairs) {
    const idx = p.indexOf('=');
    if (idx === -1) continue;
    const key = p.slice(0, idx).trim();
    if (key === 'rfk_session') {
      return decodeURIComponent(p.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function authenticateTokenString(token: string): Promise<DbUser | null> {
  if (!token) return null;

  // 1. Check custom signed session token first
  const localPayload = verifySessionToken(token);
  if (localPayload) {
    try {
      const found = await withDbRetry(() =>
        db
          .select()
          .from(users)
          .where(eq(users.id, localPayload.userId))
          .limit(1)
      );
      if (found[0]) return found[0];
    } catch (err) {
      console.error('Session DB lookup failed:', err);
      return null;
    }
  }

  // 2. Otherwise verify Firebase ID Token
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const existing = await withDbRetry(() =>
      db
        .select()
        .from(users)
        .where(eq(users.uid, decoded.uid))
        .limit(1)
    );
    if (existing[0]) return existing[0];
  } catch {
    return null;
  }

  return null;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
  const cookieToken = extractCookieToken(req);
  const token = bearerToken || cookieToken;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = await authenticateTokenString(token);
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }

  req.dbUser = user;
  next();
};

function setSessionCookie(res: Response, token: string) {
  res.cookie('rfk_session', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/',
  });
}

function clearSessionCookie(res: Response) {
  res.clearCookie('rfk_session', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

async function createUniquePlayerId(): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const candidate = generatePlayerId();
    const exists = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.playerId, candidate))
      .limit(1);
    if (!exists[0]) return candidate;
  }
  return `RFK-${Date.now().toString().slice(-6)}`;
}

export function createAuthRouter(): Router {
  const router = express.Router();

  // Register with Email, Username, Password
  router.post('/register', async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const rawAvatar = String(req.body?.avatar || 'operative_01').trim();
      const avatar = ALLOWED_AVATARS.has(rawAvatar) ? rawAvatar : 'operative_01';
      const recoveryQuestion = String(
        req.body?.recoveryQuestion || 'Nama agen favorit?'
      )
        .trim()
        .slice(0, 120);
      const recoveryAnswer = String(req.body?.recoveryAnswer || 'rafka').trim().toLowerCase();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Email tidak valid.' });
      }
      if (!/^[a-zA-Z0-9_]{3,18}$/.test(username)) {
        return res.status(400).json({
          error: 'Username harus 3-18 karakter (huruf, angka, underscore).',
        });
      }
      if (password.length < 6 || password.length > 128) {
        return res.status(400).json({ error: 'Password minimal 6 karakter.' });
      }

      const created = await withDbRetry(async () => {
        const existing = await db
          .select({ id: users.id, email: users.email, username: users.username })
          .from(users)
          .where(or(eq(users.email, email), eq(users.username, username)))
          .limit(1);

        if (existing[0]) {
          if (existing[0].email === email) {
            throw Object.assign(new Error('Email sudah terdaftar.'), { statusCode: 409 });
          }
          throw Object.assign(new Error('Username sudah digunakan.'), { statusCode: 409 });
        }

        const uid = `local_${crypto.randomUUID()}`;
        const playerId = await createUniquePlayerId();
        const passwordHash = hashPassword(password);
        const recoveryAnswerHash = hashPassword(recoveryAnswer);

        const inserted = await db
          .insert(users)
          .values({
            uid,
            playerId,
            email,
            username,
            passwordHash,
            recoveryQuestion,
            recoveryAnswerHash,
            avatar,
          })
          .returning();
        return inserted[0];
      });

      const token = signSessionToken(created.id, created.uid);
      setSessionCookie(res, token);
      res.status(201).json({
        token,
        user: formatPublicUser(created),
      });
    } catch (error) {
      const statusCode = (error as { statusCode?: number })?.statusCode;
      if (statusCode === 409) {
        return res.status(409).json({ error: (error as Error).message });
      }
      console.error('Register error:', error);
      res.status(500).json({ error: 'Gagal mendaftarkan akun.' });
    }
  });

  // Login with Username or Email + Password
  router.post('/login', async (req, res) => {
    try {
      const identifier = String(req.body?.identifier || '').trim();
      const password = String(req.body?.password || '');

      if (!identifier || !password) {
        return res.status(400).json({ error: 'Username/email dan password wajib diisi.' });
      }

      const normalizedEmail = identifier.toLowerCase();
      const found = await withDbRetry(() =>
        db
          .select()
          .from(users)
          .where(or(eq(users.email, normalizedEmail), eq(users.username, identifier)))
          .limit(1)
      );

      const user = found[0];
      if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({
          error:
            'Akun belum terdaftar atau password salah. Gunakan REGISTER atau MAIN LANGSUNG.',
        });
      }

      await withDbRetry(() =>
        db
          .update(users)
          .set({ lastSeenAt: new Date() })
          .where(eq(users.id, user.id))
      );

      const token = signSessionToken(user.id, user.uid);
      setSessionCookie(res, token);
      res.json({
        token,
        user: formatPublicUser(user),
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Gagal login.' });
    }
  });

  // Google Sign-In (Firebase ID Token verification + upsert)
  router.post('/google', async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      const idToken =
        authHeader && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : String(req.body?.idToken || '');

      if (!idToken) {
        return res.status(401).json({ error: 'Missing Firebase ID token.' });
      }

      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = (decoded.email || `${decoded.uid}@google.user`).toLowerCase();

      const existing = await db
        .select()
        .from(users)
        .where(eq(users.uid, decoded.uid))
        .limit(1);

      let user = existing[0];
      if (!user) {
        // Generate a clean unique username from displayName/email
        const baseRaw = (decoded.name || email.split('@')[0] || 'Agent')
          .replace(/[^a-zA-Z0-9_]/g, '')
          .slice(0, 12);
        const base = baseRaw.length >= 3 ? baseRaw : `Agent${crypto.randomInt(100, 999)}`;
        let candidateUsername = base;
        const clash = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, candidateUsername))
          .limit(1);
        if (clash[0]) {
          candidateUsername = `${base.slice(0, 11)}_${crypto.randomInt(100, 999)}`;
        }
        const playerId = await createUniquePlayerId();

        const inserted = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            playerId,
            email,
            username: candidateUsername,
            avatar: 'operative_01',
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: { lastSeenAt: new Date() },
          })
          .returning();
        user = inserted[0];
      } else {
        await db
          .update(users)
          .set({ lastSeenAt: new Date() })
          .where(eq(users.id, user.id));
      }

      const sessionToken = signSessionToken(user.id, user.uid);
      setSessionCookie(res, sessionToken);
      res.json({
        token: sessionToken,
        user: formatPublicUser(user),
      });
    } catch (error) {
      console.error('Google auth sync error:', error);
      res.status(401).json({ error: 'Verifikasi Google Sign-In gagal.' });
    }
  });

  // 1-Tap Instant Guest Operative Login (persistent DB user)
  router.post('/guest', async (_req, res) => {
    try {
      const created = await withDbRetry(async () => {
        const uid = `guest_${crypto.randomUUID()}`;
        const playerId = await createUniquePlayerId();
        let username = `Agent_${crypto.randomInt(1000, 9999)}`;
        const clash = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, username))
          .limit(1);
        if (clash[0]) {
          username = `Agent_${Date.now().toString().slice(-6)}`;
        }
        const email = `${uid.slice(0, 18)}@guest.rafka.local`;
        const inserted = await db
          .insert(users)
          .values({
            uid,
            playerId,
            email,
            username,
            avatar: AVATAR_OPTIONS[crypto.randomInt(0, AVATAR_OPTIONS.length)].id,
          })
          .returning();
        return inserted[0];
      });

      const token = signSessionToken(created.id, created.uid);
      setSessionCookie(res, token);
      res.status(201).json({
        token,
        user: formatPublicUser(created),
      });
    } catch (error) {
      console.error('Guest login error:', error);
      res.status(500).json({ error: 'Gagal membuat akun instan.' });
    }
  });

  // Forgot Password Step 1: Lookup recovery question or generate reset code
  router.post('/forgot-password/init', async (req, res) => {
    try {
      const identifier = String(req.body?.identifier || '').trim();
      if (!identifier) {
        return res.status(400).json({ error: 'Masukkan email atau username.' });
      }
      const found = await db
        .select()
        .from(users)
        .where(
          or(
            eq(users.email, identifier.toLowerCase()),
            eq(users.username, identifier)
          )
        )
        .limit(1);

      const user = found[0];
      if (!user || !user.passwordHash) {
        return res.status(404).json({
          error: 'Akun lokal tidak ditemukan (jika login Google, gunakan tombol Google Sign-In).',
        });
      }

      const resetCode = String(crypto.randomInt(100000, 999999));
      await db.insert(passwordResets).values({
        userId: user.id,
        resetCode,
        expiresAt: new Date(Date.now() + 1000 * 60 * 15),
      });

      res.json({
        recoveryQuestion: user.recoveryQuestion || 'Nama agen favorit?',
        username: user.username,
      });
    } catch (error) {
      console.error('Forgot password init error:', error);
      res.status(500).json({ error: 'Gagal memproses permintaan reset.' });
    }
  });

  // Forgot Password Step 2: Verify security answer & set new password
  router.post('/forgot-password/reset', async (req, res) => {
    try {
      const identifier = String(req.body?.identifier || '').trim();
      const recoveryAnswer = String(req.body?.recoveryAnswer || '').trim().toLowerCase();
      const newPassword = String(req.body?.newPassword || '');

      if (!identifier || !recoveryAnswer || newPassword.length < 6) {
        return res.status(400).json({
          error: 'Data tidak lengkap atau password baru minimal 6 karakter.',
        });
      }

      const found = await db
        .select()
        .from(users)
        .where(
          or(
            eq(users.email, identifier.toLowerCase()),
            eq(users.username, identifier)
          )
        )
        .limit(1);

      const user = found[0];
      if (!user || !user.recoveryAnswerHash) {
        return res.status(404).json({ error: 'Akun tidak ditemukan.' });
      }

      if (!verifyPassword(recoveryAnswer, user.recoveryAnswerHash)) {
        return res.status(403).json({ error: 'Jawaban keamanan tidak cocok.' });
      }

      const newHash = hashPassword(newPassword);
      await db
        .update(users)
        .set({ passwordHash: newHash })
        .where(eq(users.id, user.id));

      res.json({ ok: true, message: 'Password berhasil diperbarui. Silakan login.' });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ error: 'Gagal memperbarui password.' });
    }
  });

  // Get current authenticated session
  router.get('/me', requireAuth, async (req: AuthRequest, res) => {
    const user = req.dbUser!;
    const freshToken = signSessionToken(user.id, user.uid);
    res.json({
      token: freshToken,
      user: formatPublicUser(user),
    });
  });

  // Update profile (username & avatar)
  router.patch('/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const newUsername = req.body?.username
        ? String(req.body.username).trim()
        : user.username;
      const requestedAvatar = req.body?.avatar
        ? String(req.body.avatar).trim()
        : user.avatar;
      const newAvatar = ALLOWED_AVATARS.has(requestedAvatar) ? requestedAvatar : user.avatar;

      if (!/^[a-zA-Z0-9_]{3,18}$/.test(newUsername)) {
        return res.status(400).json({
          error: 'Username harus 3-18 karakter (huruf, angka, underscore).',
        });
      }

      if (newUsername !== user.username) {
        const clash = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, newUsername))
          .limit(1);
        if (clash[0]) {
          return res.status(409).json({ error: 'Username sudah digunakan pemain lain.' });
        }
      }

      const updated = await db
        .update(users)
        .set({ username: newUsername, avatar: newAvatar })
        .where(eq(users.id, user.id))
        .returning();

      res.json({ user: formatPublicUser(updated[0]) });
    } catch (error) {
      console.error('Update profile error:', error);
      res.status(500).json({ error: 'Gagal memperbarui profil.' });
    }
  });

  // Logout
  router.post('/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  return router;
}
