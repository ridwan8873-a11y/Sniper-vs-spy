import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  Flag,
  Maximize2,
  Smartphone,
  Terminal,
  Volume2,
  VolumeX,
  Wind,
  Zap,
  CloudFog,
  ExternalLink,
} from 'lucide-react';
import type { MatchSnapshot, RooftopArenaEngine } from '../game/RooftopArenaEngine.ts';
import { soundEngine } from '../game/soundEngine.ts';
import {
  EXTRACTION_POINT,
  HOLD_BREATH_LASER_THRESHOLD,
  HOLD_BREATH_MAX_SECONDS,
  TERMINALS,
  TERMINALS_REQUIRED,
} from '../shared/arenaConfig.ts';
import type { RoleType } from '../server/matchEngine.ts';

interface GameHudProps {
  engine: RooftopArenaEngine | null;
  myRole: RoleType;
  round: 1 | 2;
  scores: [number, number];
  myIdx: 0 | 1;
  roundTimeLeft: number;
  snapshot: MatchSnapshot | null;
  opponentName: string;
  reconnectingMsg: string | null;
  shotFeedback: { text: string; tone: 'gold' | 'red' | 'slate' } | null;
  pingMs: number;
  rotatedPortrait?: boolean;
  onSendWs: (msg: Record<string, unknown>) => void;
  onToggleFullscreen: () => void;
  onForfeit: () => void;
}

export const GameHud: React.FC<GameHudProps> = ({
  engine,
  myRole,
  round,
  scores,
  myIdx,
  roundTimeLeft,
  snapshot,
  opponentName,
  reconnectingMsg,
  shotFeedback,
  pingMs,
  rotatedPortrait = false,
  onSendWs,
  onToggleFullscreen,
  onForfeit,
}) => {
  const [muted, setMuted] = useState(soundEngine.isMuted());
  const [zoom, setZoom] = useState<1 | 3 | 6>(1);
  const [holdingBreath, setHoldingBreath] = useState(false);

  // Spy control refs for 20Hz input stream
  const keysRef = useRef<Record<string, boolean>>({});
  const joyVecRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0 });
  const [phoneDisguise, setPhoneDisguise] = useState(false);
  const [hackingHeld, setHackingHeld] = useState(false);
  const [sprinting, setSprinting] = useState(false);

  const aimDragRef = useRef<{ active: boolean; lastX: number; lastY: number; pointerId: number | null }>({
    active: false,
    lastX: 0,
    lastY: 0,
    pointerId: null,
  });

  // Keyboard bindings (PC)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
      if (myRole === 'sniper') {
        if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
          setHoldingBreath(true);
          if (engine) engine.holdingBreath = true;
        }
        if (e.code === 'KeyQ' || e.code === 'KeyZ') {
          cycleZoom();
        }
      } else {
        if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') setSprinting(true);
        if (e.code === 'KeyE') setHackingHeld(true);
        if (e.code === 'KeyF') setPhoneDisguise((prev) => !prev);
        if (e.code === 'KeyG') onSendWs({ type: 'match:spy_smoke' });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
      if (myRole === 'sniper') {
        if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
          setHoldingBreath(false);
          if (engine) engine.holdingBreath = false;
        }
      } else {
        if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') setSprinting(false);
        if (e.code === 'KeyE') setHackingHeld(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [myRole, engine]);

  const cycleZoom = () => {
    setZoom((prev) => {
      const next: 1 | 3 | 6 = prev === 1 ? 3 : prev === 3 ? 6 : 1;
      if (engine) engine.sniperZoom = next;
      soundEngine.playUiClick();
      return next;
    });
  };

  // Continuous 20Hz input transmission to authoritative server
  useEffect(() => {
    const timer = setInterval(() => {
      if (!engine) return;
      if (myRole === 'sniper') {
        onSendWs({
          type: 'match:sniper_aim',
          yaw: engine.sniperYaw,
          pitch: engine.sniperPitch,
          zoom: engine.sniperZoom,
          holdingBreath: engine.holdingBreath,
        });
      } else {
        const k = keysRef.current;
        let ix = joyVecRef.current.x;
        let iz = joyVecRef.current.y;
        if (k['KeyA'] || k['ArrowLeft']) ix -= 1;
        if (k['KeyD'] || k['ArrowRight']) ix += 1;
        if (k['KeyW'] || k['ArrowUp']) iz -= 1;
        if (k['KeyS'] || k['ArrowDown']) iz += 1;

        // Rotate input vector relative to Spy camera yaw
        const len = Math.hypot(ix, iz);
        let worldX = 0;
        let worldZ = 0;
        let rotY = engine.spyCameraYaw + Math.PI;
        if (len > 0.05) {
          const nx = ix / Math.max(1, len);
          const nz = iz / Math.max(1, len);
          const sin = Math.sin(engine.spyCameraYaw);
          const cos = Math.cos(engine.spyCameraYaw);
          worldX = nx * cos + nz * sin;
          worldZ = -nx * sin + nz * cos;
          rotY = Math.atan2(worldX, worldZ);
          soundEngine.playFootstep(sprinting);
        }

        onSendWs({
          type: 'match:spy_input',
          moveX: worldX,
          moveZ: worldZ,
          rotY,
          sprint: sprinting,
          phone: phoneDisguise,
          hack: hackingHeld,
        });
      }
    }, 50);
    return () => clearInterval(timer);
  }, [engine, myRole, sprinting, phoneDisguise, hackingHeld]);

  const handleFireShot = () => {
    if (!engine || myRole !== 'sniper') return;
    soundEngine.unlock();
    const dir = engine.getSniperAimDirection();
    onSendWs({
      type: 'match:sniper_shoot',
      dirX: dir.x,
      dirY: dir.y,
      dirZ: dir.z,
    });
  };

  // Aim Drag Area (works with Mouse drag & Touch swipe on right side)
  const onAimPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    soundEngine.unlock();
    if (e.button === 2 && myRole === 'sniper') {
      cycleZoom();
      return;
    }
    aimDragRef.current = {
      active: true,
      lastX: e.clientX,
      lastY: e.clientY,
      pointerId: e.pointerId,
    };
  };

  const onAimPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = aimDragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId || !engine) return;
    const rawDx = e.clientX - drag.lastX;
    const rawDy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    const dx = rotatedPortrait ? rawDy : rawDx;
    const dy = rotatedPortrait ? -rawDx : rawDy;

    if (myRole === 'sniper') {
      const sens = engine.sniperZoom === 6 ? 0.0007 : engine.sniperZoom === 3 ? 0.0014 : 0.0028;
      engine.sniperYaw = Math.max(-1.0, Math.min(1.0, engine.sniperYaw - dx * sens));
      engine.sniperPitch = Math.max(-1.15, Math.min(-0.1, engine.sniperPitch - dy * sens));
    } else {
      engine.spyCameraYaw -= dx * 0.0055;
      engine.spyCameraPitch = Math.max(0.12, Math.min(0.85, engine.spyCameraPitch + dy * 0.004));
    }
  };

  const onAimPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (aimDragRef.current.pointerId === e.pointerId) {
      aimDragRef.current.active = false;
      aimDragRef.current.pointerId = null;
    }
  };

  // Virtual Joystick Touch Handlers
  const joyOriginRef = useRef<{ x: number; y: number } | null>(null);
  const onJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    soundEngine.unlock();
    const rect = e.currentTarget.getBoundingClientRect();
    joyOriginRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!joyOriginRef.current) return;
    const rawDx = e.clientX - joyOriginRef.current.x;
    const rawDy = e.clientY - joyOriginRef.current.y;
    const dx = rotatedPortrait ? rawDy : rawDx;
    const dy = rotatedPortrait ? -rawDx : rawDy;
    const maxR = 40;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxR, dist);
    const ang = Math.atan2(dy, dx);
    const kx = Math.cos(ang) * clamped;
    const ky = Math.sin(ang) * clamped;
    setJoyKnob({ x: kx, y: ky });
    joyVecRef.current = { x: kx / maxR, y: ky / maxR };
  };
  const onJoyUp = () => {
    joyOriginRef.current = null;
    setJoyKnob({ x: 0, y: 0 });
    joyVecRef.current = { x: 0, y: 0 };
  };

  const formatClock = (sec: number) => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem.toString().padStart(2, '0')}`;
  };

  const oppIdx = myIdx === 0 ? 1 : 0;
  const bulletsLeft = snapshot?.sniperState.bulletsLeft ?? 3;
  const breathPct = snapshot
    ? Math.round((snapshot.sniperState.breathTime / HOLD_BREATH_MAX_SECONDS) * 100)
    : 0;
  const sniperStunned = snapshot ? Date.now() < snapshot.sniperState.stunUntil : false;
  const terminalsHacked = snapshot?.spyState.terminalsHacked ?? 0;

  // Check if Spy is near an unhacked terminal or extraction
  const nearTerminal =
    myRole === 'spy' && snapshot
      ? snapshot.terminals.find((t) => {
          if (t.hacked) return false;
          const def = TERMINALS[t.id];
          return Math.hypot(snapshot.spyState.x - def.position.x, snapshot.spyState.z - def.position.z) <= 2.6;
        })
      : null;

  const inExtraction =
    myRole === 'spy' &&
    snapshot &&
    terminalsHacked >= TERMINALS_REQUIRED &&
    Math.hypot(snapshot.spyState.x - EXTRACTION_POINT.x, snapshot.spyState.z - EXTRACTION_POINT.z) <= 2.8;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none overflow-hidden">
      {/* Interactive Aim / Camera Drag Layer */}
      <div
        className="absolute inset-0 pointer-events-auto"
        onPointerDown={onAimPointerDown}
        onPointerMove={onAimPointerMove}
        onPointerUp={onAimPointerUp}
        onPointerCancel={onAimPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* Sniper Tactical Scope Overlay when Zoomed 3x or 6x */}
      {myRole === 'sniper' && zoom > 1 && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div
            className="w-[72vmin] h-[72vmin] rounded-full border-2 border-[#EAB308]/80 relative"
            style={{ boxShadow: '0 0 0 100vmax rgba(5, 6, 9, 0.88)' }}
          >
            <div className="absolute inset-x-0 top-1/2 h-px bg-[#EAB308]/60" />
            <div className="absolute inset-y-0 left-1/2 w-px bg-[#EAB308]/60" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-red-500" />
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 text-[11px] font-mono-num text-[#EAB308] bg-black/80 px-2 py-0.5 rounded">
              OPTIC {zoom}X
            </div>
          </div>
        </div>
      )}

      {/* Unzoomed Sniper Center Crosshair */}
      {myRole === 'sniper' && zoom === 1 && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-6 h-6 border border-[#EAB308]/70 rounded-full flex items-center justify-center">
            <div className="w-1 h-1 bg-[#EAB308] rounded-full" />
          </div>
        </div>
      )}

      {/* Top Match Score & Timer Bar */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-3 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-3 bg-[#0C0D12]/90 border border-white/12 rounded-lg px-3 py-1.5">
          <span className="font-display font-bold text-xs tracking-wider px-2 py-0.5 rounded bg-[#EAB308] text-black">
            {myRole === 'sniper' ? 'SNIPER' : 'SPY'}
          </span>
          <div className="text-xs text-slate-300">
            Ronde <span className="font-mono-num font-bold text-white">{round}/2</span>
            <span className="mx-2 text-slate-600">·</span>
            Skor <span className="font-mono-num font-bold text-[#EAB308]">{scores[myIdx]}</span> -{' '}
            <span className="font-mono-num font-bold text-white">{scores[oppIdx]}</span>
            <span className="hidden sm:inline text-slate-400 ml-2">vs {opponentName}</span>
          </div>
        </div>

        {/* Center Clock */}
        <div className="bg-[#0C0D12]/90 border border-white/15 rounded-lg px-4 py-1 text-center">
          <div className="font-mono-num font-bold text-lg text-white leading-tight">
            {formatClock(roundTimeLeft)}
          </div>
        </div>

        {/* Right Objective + Quick Controls */}
        <div className="pointer-events-auto flex items-center gap-2 bg-[#0C0D12]/90 border border-white/12 rounded-lg px-3 py-1.5">
          <span className="font-mono-num text-[11px] text-slate-400 hidden sm:inline">
            {pingMs}ms
          </span>
          <button
            onClick={() => {
              const next = !muted;
              setMuted(next);
              soundEngine.setMuted(next);
            }}
            className="p-1.5 rounded bg-white/5 hover:bg-white/15 text-slate-200 cursor-pointer"
            title="Mute / Unmute"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          {typeof window !== 'undefined' && window.self !== window.top ? (
            <a
              href={`${window.location.origin}/?fs=1`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 rounded bg-[#EAB308] text-black hover:bg-yellow-400 cursor-pointer"
              title="Buka Fullscreen tanpa bar Google"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          ) : (
            <button
              onClick={onToggleFullscreen}
              className="p-1.5 rounded bg-white/5 hover:bg-white/15 text-slate-200 cursor-pointer"
              title="Fullscreen"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={onForfeit}
            className="p-1.5 rounded bg-red-950/70 hover:bg-red-900 text-red-200 cursor-pointer"
            title="Menyerah / Keluar"
          >
            <Flag className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Terminal Status Strip (Top Left Below Bar) */}
      <div className="absolute top-16 left-3 flex items-center gap-1.5 bg-[#0C0D12]/90 border border-white/10 rounded-lg px-2.5 py-1.5">
        <Terminal className="w-3.5 h-3.5 text-[#EAB308]" />
        <span className="text-[11px] text-slate-300 mr-1">
          Terminal ({terminalsHacked}/{TERMINALS_REQUIRED})
        </span>
        {(snapshot?.terminals || [0, 1, 2, 3].map((id) => ({ id, hacked: false, beingHacked: false, progress: 0 }))).map(
          (t) => (
            <div
              key={t.id}
              className={`w-3.5 h-3.5 rounded-sm border ${
                t.hacked
                  ? 'bg-emerald-500 border-emerald-300'
                  : t.beingHacked
                  ? 'bg-amber-400 border-amber-200'
                  : 'bg-red-500/70 border-red-400'
              }`}
              title={`Terminal ${t.id + 1}`}
            />
          )
        )}
      </div>

      {/* Center Banners: Laser Warning / Civilian Penalty / Reconnecting / Hacking Progress */}
      <div className="absolute top-20 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
        {reconnectingMsg && (
          <div className="bg-amber-950/90 border border-amber-400/50 text-amber-200 px-4 py-1.5 rounded-lg text-xs font-semibold">
            {reconnectingMsg}
          </div>
        )}
        {shotFeedback && (
          <div
            className={`px-4 py-1.5 rounded-lg text-xs font-display font-bold tracking-wide border ${
              shotFeedback.tone === 'red'
                ? 'bg-red-950/90 border-red-500 text-red-200'
                : shotFeedback.tone === 'gold'
                ? 'bg-[#EAB308] border-yellow-300 text-black'
                : 'bg-[#12141B]/95 border-white/20 text-white'
            }`}
          >
            {shotFeedback.text}
          </div>
        )}
        {sniperStunned && myRole === 'sniper' && (
          <div className="bg-red-950/95 border border-red-500 text-red-200 px-4 py-1.5 rounded-lg text-xs font-bold">
            PENALTI WARGA SIPIL! Senjata terkunci sementara
          </div>
        )}
        {snapshot?.sniperState.laserActive && myRole === 'spy' && (
          <div className="bg-red-950/90 border border-red-400 text-red-200 px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" /> WASPADA: LASER SNIPER TERDETEKSI!
          </div>
        )}
        {myRole === 'spy' && nearTerminal && (
          <div className="bg-[#0C0D12]/95 border border-[#EAB308]/60 px-4 py-2 rounded-lg text-center min-w-48">
            <div className="text-[11px] font-semibold text-[#EAB308] mb-1">
              {nearTerminal.beingHacked ? 'MERETAS TERMINAL...' : 'DEKAT TERMINAL (TAHAN E / TOMBOL HACK)'}
            </div>
            <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#EAB308] transition-all"
                style={{ width: `${Math.round(nearTerminal.progress * 100)}%` }}
              />
            </div>
          </div>
        )}
        {myRole === 'spy' && inExtraction && snapshot && (
          <div className="bg-emerald-950/95 border border-emerald-400 px-4 py-2 rounded-lg text-center min-w-48">
            <div className="text-[11px] font-bold text-emerald-300 mb-1">
              EVAKUASI BERLANGSUNG...
            </div>
            <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all"
                style={{ width: `${Math.round(snapshot.spyState.evacProgress * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM CONTROLS: SNIPER */}
      {myRole === 'sniper' && (
        <>
          <div className="absolute bottom-4 left-4 bg-[#0C0D12]/90 border border-white/12 rounded-xl px-4 py-3 space-y-2">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">PELURU</span>
              <div className="flex items-center gap-1.5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className={`w-2.5 h-6 rounded-sm ${
                      i < bulletsLeft ? 'bg-[#EAB308]' : 'bg-white/15'
                    }`}
                  />
                ))}
              </div>
              <span className="font-mono-num text-sm font-bold text-white">{bulletsLeft}/3</span>
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Tahan Napas (Shift)</span>
                {snapshot && snapshot.sniperState.breathTime >= HOLD_BREATH_LASER_THRESHOLD && (
                  <span className="text-red-400 font-bold">LASER AKTIF</span>
                )}
              </div>
              <div className="w-36 h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    breathPct > 55 ? 'bg-red-500' : 'bg-[#EAB308]'
                  }`}
                  style={{ width: `${breathPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right Thumb Controls for Sniper (Mobile + Clickable on Desktop) */}
          <div className="absolute bottom-4 right-4 pointer-events-auto flex items-end gap-3">
            <button
              onPointerDown={() => {
                setHoldingBreath(true);
                if (engine) engine.holdingBreath = true;
              }}
              onPointerUp={() => {
                setHoldingBreath(false);
                if (engine) engine.holdingBreath = false;
              }}
              onPointerLeave={() => {
                setHoldingBreath(false);
                if (engine) engine.holdingBreath = false;
              }}
              className={`w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[10px] font-bold transition-colors cursor-pointer ${
                holdingBreath
                  ? 'bg-[#EAB308] border-yellow-200 text-black'
                  : 'bg-[#12141B]/90 border-white/25 text-white'
              }`}
            >
              <Wind className="w-5 h-5 mb-0.5" />
              NAPAS
            </button>
            <button
              onClick={cycleZoom}
              className="w-16 h-16 rounded-full bg-[#12141B]/90 border-2 border-white/25 text-white flex flex-col items-center justify-center text-[11px] font-bold cursor-pointer hover:border-[#EAB308]"
            >
              <Eye className="w-5 h-5 mb-0.5 text-[#EAB308]" />
              {zoom}X
            </button>
            <button
              onClick={handleFireShot}
              disabled={sniperStunned || bulletsLeft <= 0}
              className="w-20 h-20 rounded-full bg-[#EAB308] border-2 border-yellow-200 text-black flex flex-col items-center justify-center font-display font-bold text-xs shadow-xl active:scale-95 disabled:opacity-40 cursor-pointer"
            >
              <Crosshair className="w-7 h-7 mb-0.5" />
              TEMBAK
            </button>
          </div>
        </>
      )}

      {/* BOTTOM CONTROLS: SPY */}
      {myRole === 'spy' && (
        <>
          {/* Left Virtual Joystick + Stamina */}
          <div className="absolute bottom-4 left-4 pointer-events-auto flex items-end gap-4">
            <div
              onPointerDown={onJoyDown}
              onPointerMove={onJoyMove}
              onPointerUp={onJoyUp}
              onPointerCancel={onJoyUp}
              className="w-28 h-28 rounded-full bg-[#0C0D12]/80 border-2 border-white/20 relative flex items-center justify-center touch-none"
            >
              <div
                className="w-12 h-12 rounded-full bg-[#EAB308]/90 border border-yellow-200 shadow-lg pointer-events-none"
                style={{
                  transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)`,
                }}
              />
            </div>

            <div className="bg-[#0C0D12]/90 border border-white/12 rounded-lg px-3 py-2 text-xs space-y-1">
              <div className="text-[11px] text-slate-400">
                Status:{' '}
                <span className="text-[#EAB308] font-bold uppercase">
                  {snapshot?.spyState.action || 'walk'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">Stamina Lari</div>
              <div className="w-28 h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#EAB308]"
                  style={{ width: `${Math.round(snapshot?.spyState.stamina ?? 100)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right Thumb Buttons for Spy */}
          <div className="absolute bottom-4 right-4 pointer-events-auto grid grid-cols-2 gap-2.5">
            <button
              onClick={() => setPhoneDisguise((p) => !p)}
              className={`w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[10px] font-bold cursor-pointer ${
                phoneDisguise
                  ? 'bg-sky-500 border-sky-200 text-black'
                  : 'bg-[#12141B]/90 border-white/25 text-white'
              }`}
            >
              <Smartphone className="w-5 h-5 mb-0.5" />
              PONSEL
            </button>
            <button
              onClick={() => {
                soundEngine.playSmokePop();
                onSendWs({ type: 'match:spy_smoke' });
              }}
              disabled={(snapshot?.spyState.smokeLeft ?? 0) <= 0}
              className="w-16 h-16 rounded-full bg-[#12141B]/90 border-2 border-white/25 text-white flex flex-col items-center justify-center text-[10px] font-bold disabled:opacity-35 cursor-pointer"
            >
              <CloudFog className="w-5 h-5 mb-0.5 text-slate-300" />
              ASAP ({snapshot?.spyState.smokeLeft ?? 0})
            </button>
            <button
              onPointerDown={() => setSprinting(true)}
              onPointerUp={() => setSprinting(false)}
              onPointerLeave={() => setSprinting(false)}
              className={`w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[10px] font-bold cursor-pointer ${
                sprinting
                  ? 'bg-[#EAB308] border-yellow-200 text-black'
                  : 'bg-[#12141B]/90 border-white/25 text-white'
              }`}
            >
              <Zap className="w-5 h-5 mb-0.5" />
              LARI
            </button>
            <button
              onPointerDown={() => setHackingHeld(true)}
              onPointerUp={() => setHackingHeld(false)}
              onPointerLeave={() => setHackingHeld(false)}
              className={`w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[10px] font-bold cursor-pointer ${
                hackingHeld
                  ? 'bg-emerald-500 border-emerald-200 text-black'
                  : 'bg-[#EAB308] border-yellow-200 text-black'
              }`}
            >
              <Terminal className="w-5 h-5 mb-0.5" />
              HACK
            </button>
          </div>
        </>
      )}
    </div>
  );
};
