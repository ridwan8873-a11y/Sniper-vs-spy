import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  Bell,
  Bot,
  Crosshair,
  DoorOpen,
  ExternalLink,
  Maximize2,
  Play,
  Settings,
  Trophy,
  User,
  Users,
  Zap,
} from 'lucide-react';
import { auth } from './lib/firebase.ts';
import { apiFetch, getAuthToken, getWsBaseUrl, setAuthToken } from './lib/api.ts';
import {
  RooftopArenaEngine,
  type GraphicsSettings,
  type MatchSnapshot,
} from './game/RooftopArenaEngine.ts';
import { soundEngine } from './game/soundEngine.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AvatarBadge } from './components/AvatarBadge.tsx';
import { GameHud } from './components/GameHud.tsx';
import { LoadingOverlay, type LoadingStage } from './components/LoadingOverlay.tsx';
import {
  BotSetupPage,
  MatchmakingPage,
  MatchResultPage,
  PrivateRoomPage,
  ProfileAndLeaderboardPage,
  SettingsPage,
} from './components/MatchPages.tsx';
import { RankBadge } from './components/RankBadge.tsx';
import { SocialPages, type SocialTab } from './components/SocialPages.tsx';
import type { BotDifficulty, RoleType } from './server/matchEngine.ts';
import type {
  GameInviteItem,
  MatchResultPayload,
  NotificationItem,
  PartyInviteItem,
  PartyView,
  PublicUser,
  RoomMemberView,
  RoomView,
} from './types/game.ts';

type ActivePage =
  | 'menu'
  | 'matchmaking'
  | 'private_room'
  | 'bot_setup'
  | 'social'
  | 'profile'
  | 'leaderboard'
  | 'settings'
  | 'in_match'
  | 'match_result';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<RooftopArenaEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const wsAuthedRef = useRef(false);
  const pendingWsQueueRef = useRef<Array<Record<string, unknown>>>([]);
  const reconnectTimerRef = useRef<number | null>(null);

  const [loadingStage, setLoadingStage] = useState<LoadingStage>('Initializing game');
  const [loadingVisible, setLoadingVisible] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [user, setUser] = useState<PublicUser | null>(null);
  const [page, setPage] = useState<ActivePage>('menu');
  const [socialTab, setSocialTab] = useState<SocialTab>('friends');
  const [isPortrait, setIsPortrait] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const manualExitFullscreenRef = useRef(false);

  const [graphics, setGraphics] = useState<GraphicsSettings>({
    preset: 'medium',
    shadows: true,
    resolutionScale: 1.0,
  });

  // Realtime state
  const [wsConnected, setWsConnected] = useState(false);
  const [pingMs, setPingMs] = useState(24);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [party, setParty] = useState<PartyView | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<GameInviteItem | null>(null);
  const [incomingPartyInvite, setIncomingPartyInvite] = useState<PartyInviteItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Matchmaking state
  const [queueState, setQueueState] = useState({
    stage: 'Searching for players',
    ranked: true,
    elapsedSec: 0,
    botOffered: false,
  });

  // Active Match state
  const [matchMeta, setMatchMeta] = useState<{
    matchId: string;
    round: 1 | 2;
    myIdx: 0 | 1;
    myRole: RoleType;
    players: [RoomMemberView, RoomMemberView];
    scores: [number, number];
  } | null>(null);
  const [roundTimeLeft, setRoundTimeLeft] = useState(180);
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [intermissionText, setIntermissionText] = useState<string | null>(null);
  const [reconnectingMsg, setReconnectingMsg] = useState<string | null>(null);
  const [shotFeedback, setShotFeedback] = useState<{
    text: string;
    tone: 'gold' | 'red' | 'slate';
  } | null>(null);
  const [matchResult, setMatchResult] = useState<MatchResultPayload | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  // Orientation check: auto-rotate game container 90deg into landscape if device is portrait
  useEffect(() => {
    const check = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortrait(portrait);
      window.requestAnimationFrame(() => {
        engineRef.current?.handleResize();
      });
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const enterFullscreenAndLandscape = useCallback(async () => {
    soundEngine.unlock();
    try {
      const docEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (!document.fullscreenElement) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => docEl.requestFullscreen());
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen();
        }
      }
      const orientation = screen.orientation as unknown as {
        lock?: (o: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape').catch(() => {});
      }
    } catch {
      // Ignore if browser/iframe restricts fullscreen API
    }
  }, []);

  const toggleFullscreenAndLandscape = useCallback(async () => {
    soundEngine.unlock();
    try {
      if (!document.fullscreenElement) {
        manualExitFullscreenRef.current = false;
        await enterFullscreenAndLandscape();
      } else {
        manualExitFullscreenRef.current = true;
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if browser/iframe restricts fullscreen API
    }
  }, [enterFullscreenAndLandscape]);

  // Auto-trigger fullscreen landscape on first user interaction (standalone/PWA) & unlock iframe storage access
  useEffect(() => {
    const inIframe = window.self !== window.top;
    const syncFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onFirstGesture = () => {
      soundEngine.unlock();
      if (inIframe) {
        const doc = document as Document & {
          hasStorageAccess?: () => Promise<boolean>;
          requestStorageAccess?: () => Promise<void>;
        };
        if (doc.hasStorageAccess && doc.requestStorageAccess) {
          void doc.hasStorageAccess().then((has) => {
            if (!has) return doc.requestStorageAccess?.();
          }).catch(() => {});
        }
      }
      if (!inIframe && !document.fullscreenElement && !manualExitFullscreenRef.current) {
        void enterFullscreenAndLandscape();
      }
    };
    syncFs();
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      window.removeEventListener('pointerdown', onFirstGesture, { capture: true });
    };
  }, [enterFullscreenAndLandscape]);

  // Mount Three.js 3D Engine ONCE
  useEffect(() => {
    if (!canvasMountRef.current) return;
    try {
      const engine = new RooftopArenaEngine(canvasMountRef.current, graphics);
      engineRef.current = engine;
      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch (err) {
      console.error('3D Engine initialization error:', err);
      setBootError('Browser atau perangkat Anda tidak mendukung WebGL 3D.');
    }
  }, []);

  useEffect(() => {
    engineRef.current?.applyGraphicsSettings(graphics);
  }, [graphics]);

  // Refresh notifications helper
  const refreshNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>(
        '/api/social/notifications'
      );
      setNotifications(res.notifications);
    } catch {
      // Ignore when unauthenticated
    }
  }, []);

  // Boot & Session Restoration without hard-blocking the game UI
  const runBootSequence = useCallback(async () => {
    setBootError(null);
    setLoadingVisible(true);
    setLoadingStage('Initializing game');

    const safetyCloseTimer = window.setTimeout(() => {
      setLoadingVisible(false);
    }, 6500);

    try {
      await new Promise((r) => setTimeout(r, 140));
      setLoadingStage('Loading assets');
      await new Promise((r) => setTimeout(r, 140));
      setLoadingStage('Connecting to backend');

      let healthOk = false;
      let lastHealthErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const health = await apiFetch<{ status: string }>('/api/health');
          if (health.status === 'ok') {
            healthOk = true;
            break;
          }
        } catch (err) {
          lastHealthErr = err;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }

      if (!healthOk) {
        const msg = lastHealthErr instanceof Error ? lastHealthErr.message : '';
        // If AI Studio nginx auth bridge returned HTML to fetch(), trigger one top-level reload
        // so the browser executes the cookie check & mints the session cookie natively.
        if (msg.includes('HTML')) {
          const lastReload = Number(sessionStorage.getItem('rfk_bridge_reload') || '0');
          if (Date.now() - lastReload > 20_000) {
            sessionStorage.setItem('rfk_bridge_reload', String(Date.now()));
            window.location.reload();
            return;
          }
        }
      } else {
        setLoadingStage('Checking connection');
        try {
          const meRes = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/me');
          setAuthToken(meRes.token);
          setUser(meRes.user);
        } catch {
          // No active session yet; AuthScreen will handle login
        }
      }

      setLoadingStage('Loading arena');
      await new Promise((r) => setTimeout(r, 140));
      clearTimeout(safetyCloseTimer);
      setLoadingVisible(false);
    } catch {
      clearTimeout(safetyCloseTimer);
      setLoadingVisible(false);
    }
  }, []);

  useEffect(() => {
    void runBootSequence();
  }, [runBootSequence]);

  // Sync Firebase Auth changes if signed in with Google
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && !getAuthToken()) {
        try {
          const idToken = await fbUser.getIdToken();
          const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/google', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
          setAuthToken(res.token);
          setUser(res.user);
        } catch {
          // Ignore silent sync errors
        }
      }
    });
    return () => unsub();
  }, []);

  // WebSocket Connection & Auto-Reconnect
  const connectWebSocket = useCallback((forceReconnect = false) => {
    const token = getAuthToken();
    if (!token) return;

    if (
      !forceReconnect &&
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore close error
      }
    }

    wsAuthedRef.current = false;
    const ws = new WebSocket(getWsBaseUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token }));
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as { type: string; [key: string]: unknown };
        switch (msg.type) {
          case 'auth:ok': {
            wsAuthedRef.current = true;
            setWsConnected(true);
            setUser(msg.user as PublicUser);
            void refreshNotifications();
            const queued = pendingWsQueueRef.current.splice(0);
            for (const q of queued) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(q));
              }
            }
            break;
          }

          case 'auth:error':
            wsAuthedRef.current = false;
            setWsConnected(false);
            showToast(String(msg.message || 'Sesi berakhir. Silakan login ulang.'));
            setAuthToken(null);
            setUser(null);
            break;

          case 'pong':
            setPingMs(Math.max(1, Date.now() - Number(msg.ts || Date.now())));
            break;

          case 'error':
          case 'queue:error':
          case 'room:error':
          case 'party:error':
            showToast(String(msg.message || 'Terjadi kesalahan.'));
            break;

          case 'notification:new':
            setNotifications((prev) => [msg.notification as NotificationItem, ...prev].slice(0, 40));
            break;

          case 'presence:friend':
            showToast(`${String(msg.username)} sekarang ${String(msg.status)}`);
            break;

          case 'invite:received':
            setIncomingInvite(msg.invite as GameInviteItem);
            if (msg.notification) {
              setNotifications((prev) => [msg.notification as NotificationItem, ...prev]);
            }
            break;

          case 'invite:expired':
          case 'invite:declined':
            showToast(String(msg.message || `${String(msg.username)} menolak undangan.`));
            break;

          case 'party:invite_received':
            setIncomingPartyInvite(msg.invite as PartyInviteItem);
            break;

          case 'party:update':
            setParty(msg.party as PartyView);
            break;

          case 'party:left':
            setParty(null);
            break;

          case 'room:update':
            setRoom(msg.room as RoomView);
            setPage('private_room');
            break;

          case 'room:left':
            setRoom(null);
            break;

          case 'queue:status':
            setPage('matchmaking');
            setQueueState((prev) => ({
              ...prev,
              stage: String(msg.stage || 'Searching...'),
              ranked: Boolean(msg.ranked),
              elapsedSec: Number(msg.elapsedSec ?? prev.elapsedSec),
            }));
            break;

          case 'queue:bot_offer':
            setQueueState((prev) => ({ ...prev, botOffered: true }));
            break;

          case 'queue:cancelled':
            setPage('menu');
            setQueueState({
              stage: 'Searching for players',
              ranked: true,
              elapsedSec: 0,
              botOffered: false,
            });
            break;

          case 'match:init': {
            const myRole = msg.myRole as RoleType;
            const myIdx = msg.myIdx as 0 | 1;
            const players = msg.players as [RoomMemberView, RoomMemberView];
            const scores = msg.scores as [number, number];
            const round = msg.round as 1 | 2;
            setIntermissionText(null);
            setReconnectingMsg(null);
            setMatchResult(null);
            setMatchMeta({
              matchId: String(msg.matchId),
              round,
              myIdx,
              myRole,
              players,
              scores,
            });
            setRoundTimeLeft(Number(msg.roundTimeLeft || 180));
            const snap: MatchSnapshot = {
              spyArchetypeId: Number(msg.spyArchetypeId || 0),
              spyState: msg.spyState as MatchSnapshot['spyState'],
              sniperState: msg.sniperState as MatchSnapshot['sniperState'],
              terminals: msg.terminals as MatchSnapshot['terminals'],
              smokes: msg.smokes as MatchSnapshot['smokes'],
              npcs: msg.npcs as MatchSnapshot['npcs'],
            };
            setSnapshot(snap);
            engineRef.current?.setMode(myRole);
            engineRef.current?.applySnapshot(snap);
            setPage('in_match');
            break;
          }

          case 'match:state': {
            setRoundTimeLeft(Number(msg.roundTimeLeft || 0));
            setSnapshot((prev) => {
              const next: MatchSnapshot = {
                spyArchetypeId: prev?.spyArchetypeId ?? 0,
                spyState: msg.spyState as MatchSnapshot['spyState'],
                sniperState: msg.sniperState as MatchSnapshot['sniperState'],
                terminals: msg.terminals as MatchSnapshot['terminals'],
                smokes: msg.smokes as MatchSnapshot['smokes'],
                npcs: msg.npcs as MatchSnapshot['npcs'],
              };
              engineRef.current?.applySnapshot(next);
              return next;
            });
            break;
          }

          case 'match:shot_event': {
            const impact = msg.impact as { x: number; y: number; z: number };
            engineRef.current?.triggerSniperShotFx(impact);
            const hitType = String(msg.hitType);
            if (hitType === 'spy') {
              setShotFeedback({ text: 'TARGET ELIMINATED! SPY TERTEMBAK!', tone: 'gold' });
            } else if (hitType === 'civilian') {
              setShotFeedback({
                text: 'PENALTI! WARGA SIPIL TERTEMBAK (4.5s STUN)',
                tone: 'red',
              });
            } else {
              setShotFeedback({
                text: `TEMBAKAN MELESET · SISA PELURU: ${String(msg.bulletsLeft)}`,
                tone: 'slate',
              });
            }
            setTimeout(() => setShotFeedback(null), 2600);
            break;
          }

          case 'match:terminal_hacked':
            soundEngine.playTerminalHacked();
            showToast(`Terminal diretas (${String(msg.terminalsHacked)}/3)!`);
            break;

          case 'match:smoke_deployed':
            soundEngine.playSmokePop();
            break;

          case 'match:round_end':
            setIntermissionText(
              `Ronde 1 Selesai: ${String(msg.reason)} · Pergantian Peran dalam 5 detik...`
            );
            break;

          case 'match:opponent_reconnecting':
            setReconnectingMsg(
              `Koneksi lawan terputus. Menunggu reconnect (${String(msg.graceSeconds)}s)...`
            );
            break;

          case 'match:opponent_reconnected':
            setReconnectingMsg(null);
            showToast('Lawan berhasil tersambung kembali.');
            break;

          case 'match:end': {
            setIntermissionText(null);
            setReconnectingMsg(null);
            const res = msg as unknown as MatchResultPayload;
            setMatchResult(res);
            setPage('match_result');
            engineRef.current?.setMode('menu');
            // Refresh user profile & ranks from DB
            apiFetch<{ user: PublicUser }>('/api/auth/me')
              .then((d) => setUser(d.user))
              .catch(() => {});
            break;
          }
        }
      } catch {
        // Ignore malformed packet
      }
    };

    ws.onclose = () => {
      wsAuthedRef.current = false;
      setWsConnected(false);
      if (getAuthToken()) {
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(() => {
          connectWebSocket(true);
        }, 1500);
      }
    };
  }, [refreshNotifications, showToast]);

  const sendWs = useCallback(
    (msg: Record<string, unknown>) => {
      if (
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN &&
        wsAuthedRef.current
      ) {
        wsRef.current.send(JSON.stringify(msg));
        return;
      }

      const msgType = String(msg.type || '');
      if (msgType !== 'match:spy_input' && msgType !== 'match:sniper_aim' && msgType !== 'ping') {
        if (pendingWsQueueRef.current.length < 20) {
          pendingWsQueueRef.current.push(msg);
        }
        if (
          msgType === 'queue:join' ||
          msgType === 'bot:start' ||
          msgType === 'room:create' ||
          msgType === 'room:join'
        ) {
          showToast('Menghubungkan ke server matchmaking...');
        }
      }

      if (!wsRef.current || wsRef.current.readyState >= WebSocket.CLOSING) {
        connectWebSocket(true);
      }
    },
    [connectWebSocket, showToast]
  );

  useEffect(() => {
    if (user) {
      connectWebSocket(true);
    }
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, [user?.id, connectWebSocket]);

  // Periodic WebSocket Ping every 5s
  useEffect(() => {
    if (!wsConnected) return;
    const t = setInterval(() => {
      sendWs({ type: 'ping', ts: Date.now() });
    }, 5000);
    return () => clearInterval(t);
  }, [wsConnected, sendWs]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      await signOut(auth).catch(() => {});
    } finally {
      setAuthToken(null);
      wsAuthedRef.current = false;
      pendingWsQueueRef.current = [];
      wsRef.current?.close();
      wsRef.current = null;
      setUser(null);
      setRoom(null);
      setParty(null);
      setPage('menu');
    }
  };

  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div
      className={
        isPortrait
          ? 'overflow-hidden bg-[#070709] text-white'
          : 'relative w-screen h-dvh overflow-hidden bg-[#070709] text-white'
      }
      style={
        isPortrait
          ? {
              width: '100dvh',
              height: '100vw',
              position: 'fixed',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%) rotate(90deg)',
              transformOrigin: 'center center',
            }
          : undefined
      }
    >
      {/* Persistent Isolated Three.js Canvas Mount */}
      <div ref={canvasMountRef} className="fixed inset-0 z-0 w-full h-full" />

      {/* Brief Startup Loading Overlay (never locks user out unless WebGL fails) */}
      <LoadingOverlay
        visible={loadingVisible}
        stage={loadingStage}
        error={bootError}
      />

      {/* Toast Notification Banner */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#12141C] border border-[#EAB308] text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}

      {/* Incoming Game Invite Modal */}
      {incomingInvite && (
        <div className="fixed top-14 right-4 z-50 w-80 bg-[#12141C] border border-[#EAB308] rounded-xl p-4 shadow-2xl space-y-2.5">
          <div className="text-xs font-display font-bold text-[#EAB308]">
            {incomingInvite.mode === 'rematch' ? 'UNDANGAN REMATCH' : 'UNDANGAN BERMAIN'}
          </div>
          <p className="text-xs text-slate-200">
            <strong>{incomingInvite.fromUsername}</strong> mengundang Anda ke Room{' '}
            <span className="font-mono-num text-[#EAB308]">{incomingInvite.roomCode}</span>.
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => {
                sendWs({ type: 'invite:respond', inviteId: incomingInvite.inviteId, accept: true });
                setIncomingInvite(null);
              }}
              className="flex-1 py-1.5 rounded bg-[#EAB308] text-black font-bold text-xs cursor-pointer"
            >
              ACCEPT
            </button>
            <button
              onClick={() => {
                sendWs({ type: 'invite:respond', inviteId: incomingInvite.inviteId, accept: false });
                setIncomingInvite(null);
              }}
              className="flex-1 py-1.5 rounded bg-white/10 text-white text-xs cursor-pointer"
            >
              DECLINE
            </button>
          </div>
        </div>
      )}

      {/* Incoming Party Invite Modal */}
      {incomingPartyInvite && (
        <div className="fixed top-14 left-4 z-50 w-80 bg-[#12141C] border border-sky-400 rounded-xl p-4 shadow-2xl space-y-2.5">
          <div className="text-xs font-display font-bold text-sky-400">UNDANGAN PARTY 1 VS 1</div>
          <p className="text-xs text-slate-200">
            <strong>{incomingPartyInvite.fromUsername}</strong> mengundang Anda bergabung ke Party.
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => {
                sendWs({
                  type: 'party:respond',
                  inviteId: incomingPartyInvite.inviteId,
                  accept: true,
                });
                setIncomingPartyInvite(null);
              }}
              className="flex-1 py-1.5 rounded bg-sky-400 text-black font-bold text-xs cursor-pointer"
            >
              ACCEPT
            </button>
            <button
              onClick={() => {
                sendWs({
                  type: 'party:respond',
                  inviteId: incomingPartyInvite.inviteId,
                  accept: false,
                });
                setIncomingPartyInvite(null);
              }}
              className="flex-1 py-1.5 rounded bg-white/10 text-white text-xs cursor-pointer"
            >
              DECLINE
            </button>
          </div>
        </div>
      )}

      {/* Auth Gate */}
      {!loadingVisible && !user && (
        <AuthScreen
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreenAndLandscape}
          onAuthenticated={(u, token) => {
            setAuthToken(token);
            setUser(u);
          }}
        />
      )}

      {/* MAIN MENU (RAFKA STUDIOS) */}
      {user && page === 'menu' && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-5 lg:p-6 overflow-y-auto bg-gradient-to-r from-[#070709]/92 via-[#070709]/55 to-[#070709]/35">
          {/* Top Bar */}
          <header className="flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-[#EAB308] text-black flex items-center justify-center shrink-0">
                <Crosshair className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm sm:text-base lg:text-lg tracking-wider text-white leading-none truncate">
                  SNIPER VS SPY: ROOFTOP ARENA
                </div>
                <div className="text-[10px] sm:text-[11px] font-display font-bold tracking-widest text-[#EAB308] mt-1">
                  DEVELOPED BY RAFKA STUDIOS
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                onClick={() => {
                  setSocialTab('notifications');
                  setPage('social');
                }}
                className="relative px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-4 h-4 text-[#EAB308]" />
                <span className="hidden md:inline">Notifikasi</span>
                {unreadNotifCount > 0 && (
                  <span className="font-mono-num text-[11px] text-[#EAB308] font-bold">
                    ({unreadNotifCount})
                  </span>
                )}
              </button>

              <button
                onClick={() => {
                  setSocialTab('party');
                  setPage('social');
                }}
                className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Users className="w-4 h-4 text-[#EAB308]" />
                <span>Party {party ? `(${party.members.length}/2)` : ''}</span>
              </button>

              <button
                onClick={() => setPage('leaderboard')}
                className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Trophy className="w-4 h-4 text-[#EAB308]" />
                <span className="hidden lg:inline">Leaderboard</span>
              </button>

              {typeof window !== 'undefined' && window.self !== window.top ? (
                <a
                  href={`${window.location.origin}/?fs=1`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-[#EAB308] hover:bg-yellow-400 text-xs font-display font-bold text-black flex items-center gap-1.5 cursor-pointer"
                  title="Buka Fullscreen tanpa bar Google"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>FULLSCREEN</span>
                </a>
              ) : (
                <button
                  onClick={toggleFullscreenAndLandscape}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border text-xs font-display font-bold flex items-center gap-1.5 cursor-pointer ${
                    isFullscreen
                      ? 'bg-[#12141B]/95 border-white/12 hover:border-[#EAB308] text-white'
                      : 'bg-[#EAB308] border-[#EAB308] text-black'
                  }`}
                  title="Fullscreen Landscape"
                >
                  <Maximize2 className={`w-4 h-4 ${isFullscreen ? 'text-[#EAB308]' : 'text-black'}`} />
                  <span>{isFullscreen ? 'FULL' : 'FULLSCREEN'}</span>
                </button>
              )}
            </div>
          </header>

          {/* Main Grid: Left Navigation Menu + Right Player Card */}
          <div className="grid grid-cols-12 gap-4 sm:gap-6 items-end my-auto py-2">
            {/* Left Primary Actions */}
            <nav className="col-span-6 lg:col-span-5 space-y-1.5 sm:space-y-2">
              <button
                onClick={() => {
                  soundEngine.playUiClick();
                  if (window.self === window.top && !manualExitFullscreenRef.current) {
                    void enterFullscreenAndLandscape();
                  }
                  sendWs({ type: 'queue:join', ranked: true });
                }}
                className="w-full py-2.5 sm:py-3.5 px-4 sm:px-5 rounded-xl bg-[#EAB308] hover:bg-yellow-400 text-black font-display font-bold text-sm sm:text-base tracking-wider flex items-center justify-between transition-colors shadow-lg cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Play className="w-5 h-5 fill-current" />
                  PLAY (RANKED 1V1)
                </span>
                <span className="text-xs font-semibold">COMPETITIVE</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    sendWs({ type: 'queue:join', ranked: false });
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-[#EAB308]" />
                  QUICK MATCH
                </button>
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    setPage('bot_setup');
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <Bot className="w-4 h-4 text-[#EAB308]" />
                  PLAY WITH BOT
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    setSocialTab('friends');
                    setPage('social');
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <Users className="w-4 h-4 text-[#EAB308]" />
                  FRIENDS
                </button>
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    setPage('private_room');
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <DoorOpen className="w-4 h-4 text-[#EAB308]" />
                  PRIVATE ROOM
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    setPage('profile');
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <User className="w-4 h-4 text-[#EAB308]" />
                  PROFILE
                </button>
                <button
                  onClick={() => {
                    soundEngine.playUiClick();
                    setPage('settings');
                  }}
                  className="py-3 px-4 rounded-xl bg-[#12141B]/95 border border-white/12 hover:border-[#EAB308] text-white font-display font-bold text-xs tracking-wide flex items-center gap-2.5 cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#EAB308]" />
                  SETTINGS
                </button>
              </div>
            </nav>

            {/* Right Operative Rank Summary Card */}
            <div className="col-span-6 lg:col-span-5 lg:col-start-8 bg-[#0E1016]/94 border border-white/12 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <AvatarBadge avatarId={user.avatar} size="md" />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-base text-white truncate">
                      {user.username}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-num">
                      {user.playerId} · Level {user.level}
                    </div>
                  </div>
                </div>
                <div className="text-right text-xs">
                  <div className="text-slate-400">Win Rate</div>
                  <div className="font-mono-num font-bold text-[#EAB308]">{user.winRate}%</div>
                </div>
              </div>

              <div className="space-y-2">
                <RankBadge role="sniper" rank={user.sniperStats.rank} />
                <RankBadge role="spy" rank={user.spyStats.rank} />
              </div>
            </div>
          </div>

          {/* Quiet Footer */}
          <footer className="flex items-center justify-between text-[11px] text-slate-400">
            <span>RAFKA STUDIOS · SNIPER VS SPY: ROOFTOP ARENA</span>
            <span>PC Mouse/Keyboard · Android Landscape Touch · Dual Ranked System</span>
          </footer>
        </div>
      )}

      {/* SUB-PAGES */}
      {user && page === 'matchmaking' && (
        <MatchmakingPage
          stage={queueState.stage}
          ranked={queueState.ranked}
          elapsedSec={queueState.elapsedSec}
          botOffered={queueState.botOffered}
          onCancel={() => sendWs({ type: 'queue:leave' })}
          onContinueSearching={() => {
            setQueueState((prev) => ({ ...prev, botOffered: false }));
            showToast('Melanjutkan pencarian lawan manusia...');
          }}
          onAcceptBot={(difficulty, preferredRole) =>
            sendWs({ type: 'queue:bot_accept', difficulty, preferredRole })
          }
        />
      )}

      {user && page === 'private_room' && (
        <PrivateRoomPage
          me={user}
          room={room}
          onSendWs={sendWs}
          onBack={() => setPage('menu')}
          onToast={showToast}
        />
      )}

      {user && page === 'bot_setup' && (
        <BotSetupPage
          onStartBot={(difficulty, preferredRole) => {
            soundEngine.unlock();
            sendWs({ type: 'bot:start', difficulty, preferredRole });
          }}
          onBack={() => setPage('menu')}
        />
      )}

      {user && page === 'social' && (
        <SocialPages
          myUserId={user.id}
          initialTab={socialTab}
          party={party}
          notifications={notifications}
          onRefreshNotifications={refreshNotifications}
          onSendWs={sendWs}
          onBack={() => setPage('menu')}
          onToast={showToast}
        />
      )}

      {user && (page === 'profile' || page === 'leaderboard') && (
        <ProfileAndLeaderboardPage
          me={user}
          initialTab={page === 'leaderboard' ? 'leaderboard' : 'profile'}
          onUserUpdated={setUser}
          onLogout={handleLogout}
          onBack={() => setPage('menu')}
          onToast={showToast}
        />
      )}

      {user && page === 'settings' && (
        <SettingsPage
          graphics={graphics}
          onChangeGraphics={setGraphics}
          onToggleFullscreen={toggleFullscreenAndLandscape}
          onBack={() => setPage('menu')}
        />
      )}

      {/* IN-MATCH 3D GAMEPLAY HUD */}
      {user && page === 'in_match' && matchMeta && (
        <>
          <GameHud
            engine={engineRef.current}
            myRole={matchMeta.myRole}
            round={matchMeta.round}
            scores={matchMeta.scores}
            myIdx={matchMeta.myIdx}
            roundTimeLeft={roundTimeLeft}
            snapshot={snapshot}
            opponentName={matchMeta.players[matchMeta.myIdx === 0 ? 1 : 0].username}
            reconnectingMsg={reconnectingMsg}
            shotFeedback={shotFeedback}
            pingMs={pingMs}
            rotatedPortrait={isPortrait}
            onSendWs={sendWs}
            onToggleFullscreen={toggleFullscreenAndLandscape}
            onForfeit={() => sendWs({ type: 'match:forfeit' })}
          />

          {intermissionText && (
            <div className="fixed inset-0 z-40 bg-black/75 flex items-center justify-center p-6">
              <div className="bg-[#111319] border border-[#EAB308] rounded-xl px-8 py-6 text-center max-w-md">
                <div className="font-display font-bold text-xl text-[#EAB308]">
                  PERGANTIAN PERAN
                </div>
                <p className="text-sm text-white mt-2">{intermissionText}</p>
              </div>
            </div>
          )}
        </>
      )}

      {/* MATCH RESULT PAGE */}
      {user && page === 'match_result' && matchResult && (
        <MatchResultPage
          result={matchResult}
          onRematch={(targetUserId) => {
            sendWs({ type: 'invite:send', targetUserId, mode: 'rematch' });
            showToast('Undangan Rematch dikirim.');
          }}
          onBackToMenu={() => {
            setMatchResult(null);
            setPage('menu');
          }}
        />
      )}
    </div>
  );
}
