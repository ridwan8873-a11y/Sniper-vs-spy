import React, { useEffect, useState } from 'react';
import {
  Award,
  Bot,
  CheckCircle2,
  Copy,
  Crosshair,
  EyeOff,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Trophy,
  Users,
  Volume2,
  Maximize2,
  Download,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { usePWAInstall } from '../lib/usePWAInstall.ts';
import { AVATAR_OPTIONS } from '../shared/arenaConfig.ts';
import type { GraphicsSettings } from '../game/RooftopArenaEngine.ts';
import { soundEngine } from '../game/soundEngine.ts';
import type { BotDifficulty, RoleType } from '../server/matchEngine.ts';
import type {
  LeaderboardEntry,
  MatchResultPayload,
  PublicUser,
  RoomView,
} from '../types/game.ts';
import { AvatarBadge } from './AvatarBadge.tsx';
import { RankBadge } from './RankBadge.tsx';

// =========================================================================
// MATCHMAKING SCREEN (WITH 15S BOT FALLBACK OFFER)
// =========================================================================
export const MatchmakingPage: React.FC<{
  stage: string;
  ranked: boolean;
  elapsedSec: number;
  botOffered: boolean;
  onCancel: () => void;
  onContinueSearching: () => void;
  onAcceptBot: (diff: BotDifficulty, role: RoleType) => void;
}> = ({ stage, ranked, elapsedSec, botOffered, onCancel, onContinueSearching, onAcceptBot }) => {
  const [botDiff, setBotDiff] = useState<BotDifficulty>('normal');
  const [botRole, setBotRole] = useState<RoleType>('sniper');

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/90 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#111319] border border-white/15 rounded-xl p-6 text-center space-y-4">
        <div className="text-xs font-display font-bold tracking-widest text-[#EAB308]">
          {ranked ? 'RANKED COMPETITIVE 1 VS 1' : 'QUICK MATCH 1 VS 1'}
        </div>
        <h2 className="font-display font-bold text-2xl text-white">{stage}</h2>
        <div className="font-mono-num text-3xl font-bold text-[#EAB308]">
          00:{elapsedSec.toString().padStart(2, '0')}
        </div>
        <p className="text-xs text-slate-400">
          Mencocokkan lawan dengan koneksi terbaik{ranked ? ' dan peringkat RP yang seimbang' : ''}.
        </p>

        {botOffered && (
          <div className="bg-[#161922] border border-[#EAB308]/40 rounded-xl p-4 text-left space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#EAB308]">
              <Bot className="w-4 h-4" />
              Belum menemukan lawan manusia (15s). Pilih tindakan Anda:
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Kesulitan Bot</div>
                <div className="flex gap-1">
                  {(['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => (
                    <button
                      key={d}
                      onClick={() => setBotDiff(d)}
                      className={`flex-1 py-1 rounded uppercase font-bold cursor-pointer ${
                        botDiff === d ? 'bg-[#EAB308] text-black' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Peran Awal</div>
                <div className="flex gap-1">
                  {(['sniper', 'spy'] as RoleType[]).map((r) => (
                    <button
                      key={r}
                      onClick={() => setBotRole(r)}
                      className={`flex-1 py-1 rounded uppercase font-bold cursor-pointer ${
                        botRole === r ? 'bg-[#EAB308] text-black' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => onAcceptBot(botDiff, botRole)}
                className="flex-1 py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs cursor-pointer"
              >
                PLAY AGAINST BOT
              </button>
              <button
                onClick={onContinueSearching}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer"
              >
                CONTINUE SEARCHING
              </button>
            </div>
          </div>
        )}

        <button
          onClick={onCancel}
          className="px-6 py-2 rounded-lg bg-red-950/80 border border-red-500/40 text-red-200 font-display font-bold text-xs cursor-pointer"
        >
          CANCEL SEARCH
        </button>
      </div>
    </div>
  );
};

// =========================================================================
// PRIVATE ROOM PAGE
// =========================================================================
export const PrivateRoomPage: React.FC<{
  me: PublicUser;
  room: RoomView | null;
  onSendWs: (msg: Record<string, unknown>) => void;
  onBack: () => void;
  onToast: (m: string) => void;
}> = ({ me, room, onSendWs, onBack, onToast }) => {
  const [joinCode, setJoinCode] = useState('');
  const [rankedRoom, setRankedRoom] = useState(false);

  const isHost = room ? room.hostId === me.id : false;
  const myMember = room?.members.find((m) => m.userId === me.id);

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/92 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111319] border border-white/12 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <h2 className="font-display font-bold text-lg text-white">PRIVATE ROOM 1 VS 1</h2>
          <button
            onClick={() => {
              if (room) onSendWs({ type: 'room:leave' });
              onBack();
            }}
            className="px-4 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white cursor-pointer"
          >
            KEMBALI
          </button>
        </div>

        {!room ? (
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-3">
              <div className="font-display font-bold text-sm text-[#EAB308]">CREATE ROOM</div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rankedRoom}
                  onChange={(e) => setRankedRoom(e.target.checked)}
                />
                Ranked Competitive Mode
              </label>
              <button
                onClick={() => onSendWs({ type: 'room:create', ranked: rankedRoom })}
                className="w-full py-2.5 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs cursor-pointer"
              >
                BUAT ROOM BARU
              </button>
            </div>

            <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-3">
              <div className="font-display font-bold text-sm text-white">JOIN ROOM</div>
              <input
                type="text"
                maxLength={4}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="KODE 4 HURUF"
                className="w-full bg-[#0C0D12] border border-white/15 rounded-lg px-3 py-2 font-mono-num text-center text-base tracking-widest text-[#EAB308] uppercase focus:outline-none focus:border-[#EAB308]"
              />
              <button
                onClick={() => onSendWs({ type: 'room:join', code: joinCode })}
                disabled={joinCode.length < 4}
                className="w-full py-2.5 rounded-lg bg-white text-black font-display font-bold text-xs disabled:opacity-40 cursor-pointer"
              >
                GABUNG ROOM
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-[#161922] border border-white/10 rounded-xl p-3">
              <div>
                <div className="text-[11px] text-slate-400">KODE ROOM (MAKS 2 PEMAIN)</div>
                <div className="font-mono-num font-bold text-2xl tracking-widest text-[#EAB308]">
                  {room.code}
                </div>
              </div>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(room.code);
                  onToast(`Kode room ${room.code} disalin.`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                SALIN KODE
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[0, 1].map((slot) => {
                const m = room.members[slot];
                if (!m) {
                  return (
                    <div
                      key={slot}
                      className="border border-dashed border-white/15 rounded-xl p-4 flex items-center justify-center text-xs text-slate-500"
                    >
                      Menunggu Pemain Bergabung...
                    </div>
                  );
                }
                return (
                  <div
                    key={m.userId}
                    className="bg-[#161922] border border-white/10 rounded-xl p-3 flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AvatarBadge avatarId={m.avatar} size="md" />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {m.username} {m.userId === room.hostId ? '(Host)' : ''}
                        </div>
                        <div className="text-[11px] text-[#EAB308] uppercase font-bold">
                          Ronde 1: {m.preferredRole || (slot === 0 ? 'sniper' : 'spy')}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold ${
                        m.ready ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {m.ready ? 'READY' : 'WAIT'}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {isHost ? (
                <>
                  <button
                    onClick={() => onSendWs({ type: 'room:swap_roles' })}
                    className="px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-display font-bold text-white cursor-pointer"
                  >
                    TUKAR PERAN AWAL
                  </button>
                  <button
                    onClick={() => onSendWs({ type: 'room:start' })}
                    className="flex-1 py-2.5 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm cursor-pointer"
                  >
                    START MATCH
                  </button>
                </>
              ) : (
                <button
                  onClick={() =>
                    onSendWs({ type: 'room:ready', ready: !(myMember?.ready ?? false) })
                  }
                  className="flex-1 py-2.5 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm cursor-pointer"
                >
                  {myMember?.ready ? 'BATAL READY' : 'SIAP BERMAIN (READY)'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// BOT ARENA SETUP PAGE
// =========================================================================
export const BotSetupPage: React.FC<{
  onStartBot: (diff: BotDifficulty, role: RoleType) => void;
  onBack: () => void;
}> = ({ onStartBot, onBack }) => {
  const [diff, setDiff] = useState<BotDifficulty>('normal');
  const [role, setRole] = useState<RoleType>('sniper');

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/92 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#111319] border border-white/12 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#EAB308]" />
            <h2 className="font-display font-bold text-lg text-white">LATIHAN MELAWAN BOT AI</h2>
          </div>
          <button
            onClick={onBack}
            className="px-4 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white cursor-pointer"
          >
            KEMBALI
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <div className="text-xs font-bold text-slate-300 mb-2">PILIH KESULITAN AI</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['easy', 'EASY', 'Reaksi lambat, pengamatan terbatas'],
                  ['normal', 'NORMAL', 'Pengamatan & strategi seimbang'],
                  ['hard', 'HARD', 'Taktis, deteksi cepat, smoke cerdas'],
                ] as Array<[BotDifficulty, string, string]>
              ).map(([d, title, desc]) => (
                <button
                  key={d}
                  onClick={() => setDiff(d)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    diff === d
                      ? 'bg-[#EAB308]/15 border-[#EAB308] text-white'
                      : 'bg-[#161922] border-white/10 text-slate-300'
                  }`}
                >
                  <div className="font-display font-bold text-sm text-[#EAB308]">{title}</div>
                  <div className="text-[11px] text-slate-400 mt-1">{desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-bold text-slate-300 mb-2">PERAN ANDA DI RONDE 1</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setRole('sniper')}
                className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer ${
                  role === 'sniper'
                    ? 'bg-[#EAB308]/15 border-[#EAB308] text-white'
                    : 'bg-[#161922] border-white/10 text-slate-300'
                }`}
              >
                <Crosshair className="w-5 h-5 text-[#EAB308]" />
                <div className="text-left">
                  <div className="font-display font-bold text-sm">SNIPER</div>
                  <div className="text-[11px] text-slate-400">Bot menyamar sebagai Spy</div>
                </div>
              </button>
              <button
                onClick={() => setRole('spy')}
                className={`p-3 rounded-xl border flex items-center gap-2.5 cursor-pointer ${
                  role === 'spy'
                    ? 'bg-[#EAB308]/15 border-[#EAB308] text-white'
                    : 'bg-[#161922] border-white/10 text-slate-300'
                }`}
              >
                <EyeOff className="w-5 h-5 text-[#EAB308]" />
                <div className="text-left">
                  <div className="font-display font-bold text-sm">SPY</div>
                  <div className="text-[11px] text-slate-400">Bot mengawasi sebagai Sniper</div>
                </div>
              </button>
            </div>
          </div>
        </div>

        <button
          onClick={() => onStartBot(diff, role)}
          className="w-full py-3 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm tracking-wide cursor-pointer"
        >
          MULAI PERTANDINGAN BOT
        </button>
      </div>
    </div>
  );
};

// =========================================================================
// PROFILE & RANKED LEADERBOARD PAGE
// =========================================================================
export const ProfileAndLeaderboardPage: React.FC<{
  me: PublicUser;
  initialTab: 'profile' | 'leaderboard';
  onUserUpdated: (u: PublicUser) => void;
  onLogout: () => void;
  onBack: () => void;
  onToast: (m: string) => void;
}> = ({ me, initialTab, onUserUpdated, onLogout, onBack, onToast }) => {
  const [tab, setTab] = useState<'profile' | 'leaderboard'>(initialTab);
  const [lbType, setLbType] = useState<'overall' | 'sniper' | 'spy'>('overall');
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState(me.username);
  const [avatar, setAvatar] = useState(me.avatar);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab === 'leaderboard') {
      apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/social/leaderboard?type=${lbType}`)
        .then((res) => setLeaderboard(res.leaderboard))
        .catch(() => {});
    }
  }, [tab, lbType]);

  const handleSaveProfile = async () => {
    try {
      const res = await apiFetch<{ user: PublicUser }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ username, avatar }),
      });
      onUserUpdated(res.user);
      setEditing(false);
      onToast('Profil berhasil diperbarui.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan profil.');
    }
  };

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/92 flex flex-col p-4 lg:p-6">
      <div className="flex items-center justify-between border-b border-white/10 pb-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 bg-[#12141B] p-1 rounded-lg border border-white/10">
            <button
              onClick={() => setTab('profile')}
              className={`px-4 py-1.5 rounded-md text-xs font-display font-bold cursor-pointer ${
                tab === 'profile' ? 'bg-[#EAB308] text-black' : 'text-slate-300'
              }`}
            >
              PROFIL PEMAIN
            </button>
            <button
              onClick={() => setTab('leaderboard')}
              className={`px-4 py-1.5 rounded-md text-xs font-display font-bold cursor-pointer ${
                tab === 'leaderboard' ? 'bg-[#EAB308] text-black' : 'text-slate-300'
              }`}
            >
              RANKED LEADERBOARD
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-950/70 border border-red-500/40 text-red-200 text-xs font-bold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            LOGOUT
          </button>
          <button
            onClick={onBack}
            className="px-4 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white cursor-pointer"
          >
            KEMBALI
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pt-4">
        {tab === 'profile' ? (
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-5 bg-[#111319] border border-white/10 rounded-xl p-4 space-y-4">
              <div className="flex items-center gap-3">
                <AvatarBadge avatarId={me.avatar} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="font-display font-bold text-xl text-white truncate">
                    {me.username}
                  </div>
                  <div className="text-xs text-[#EAB308] font-mono-num">{me.playerId}</div>
                  <div className="text-xs text-slate-400 mt-1">
                    Level <span className="font-bold text-white">{me.level}</span> · XP{' '}
                    <span className="font-mono-num">{me.xp}/{me.nextLevelXp}</span>
                  </div>
                </div>
              </div>

              {editing ? (
                <div className="bg-[#161922] border border-white/10 rounded-lg p-3 space-y-2.5">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full bg-[#0C0D12] border border-white/15 rounded px-3 py-1.5 text-xs text-white"
                  />
                  <div className="flex gap-1.5">
                    {AVATAR_OPTIONS.map((a) => (
                      <button
                        key={a.id}
                        onClick={() => setAvatar(a.id)}
                        className={`p-0.5 rounded border cursor-pointer ${
                          avatar === a.id ? 'border-[#EAB308]' : 'border-transparent opacity-60'
                        }`}
                      >
                        <AvatarBadge avatarId={a.id} size="sm" />
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleSaveProfile}
                      className="flex-1 py-1.5 rounded bg-[#EAB308] text-black text-xs font-bold cursor-pointer"
                    >
                      SIMPAN
                    </button>
                    <button
                      onClick={() => setEditing(false)}
                      className="px-3 py-1.5 rounded bg-white/10 text-white text-xs cursor-pointer"
                    >
                      BATAL
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setEditing(true)}
                  className="w-full py-2 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  Edit Username &amp; Avatar
                </button>
              )}

              <div className="space-y-2">
                <RankBadge role="sniper" rank={me.sniperStats.rank} />
                <RankBadge role="spy" rank={me.spyStats.rank} />
              </div>
            </div>

            <div className="col-span-7 bg-[#111319] border border-white/10 rounded-xl p-4 space-y-4">
              <div className="font-display font-bold text-sm text-[#EAB308]">STATISTIK OPERATIF</div>
              <div className="grid grid-cols-4 gap-3">
                {[
                  ['Total Match', me.totalMatches],
                  ['Kemenangan', me.totalWins],
                  ['Kekalahan', me.totalLosses],
                  ['Win Rate', `${me.winRate}%`],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="bg-[#161922] border border-white/8 rounded-lg p-3 text-center"
                  >
                    <div className="text-[11px] text-slate-400">{label}</div>
                    <div className="font-mono-num font-bold text-lg text-white mt-0.5">{val}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-2">
                  <div className="font-display font-bold text-xs text-[#EAB308]">
                    STATISTIK SNIPER
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Pertandingan / Menang</span>
                    <span className="font-mono-num text-white">
                      {me.sniperStats.matches} / {me.sniperStats.wins}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Akurasi Tembakan</span>
                    <span className="font-mono-num text-[#EAB308] font-bold">
                      {me.sniperStats.accuracy}%
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Penalti Sipil</span>
                    <span className="font-mono-num text-red-400">
                      {me.sniperStats.civilianHits}
                    </span>
                  </div>
                </div>

                <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-2">
                  <div className="font-display font-bold text-xs text-[#EAB308]">
                    STATISTIK SPY
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Pertandingan / Menang</span>
                    <span className="font-mono-num text-white">
                      {me.spyStats.matches} / {me.spyStats.wins}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Terminal Diretas</span>
                    <span className="font-mono-num text-emerald-400 font-bold">
                      {me.spyStats.terminalsHacked}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">Evakuasi Sukses</span>
                    <span className="font-mono-num text-white">{me.spyStats.extractions}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#111319] border border-white/10 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy className="w-5 h-5 text-[#EAB308]" />
                <h3 className="font-display font-bold text-sm text-white">GLOBAL LEADERBOARD</h3>
              </div>
              <div className="flex gap-1.5 bg-[#161922] p-1 rounded-lg">
                {(
                  [
                    ['overall', 'Overall Ranking'],
                    ['sniper', 'Global Sniper'],
                    ['spy', 'Global Spy'],
                  ] as Array<['overall' | 'sniper' | 'spy', string]>
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setLbType(k)}
                    className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                      lbType === k ? 'bg-[#EAB308] text-black' : 'text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              {leaderboard.map((row, idx) => (
                <div
                  key={row.id}
                  className="bg-[#161922] border border-white/8 rounded-lg px-3 py-2 flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono-num font-bold text-[#EAB308] w-6">#{idx + 1}</span>
                    <AvatarBadge avatarId={row.avatar} size="sm" />
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{row.username}</div>
                      <div className="text-[11px] text-slate-400 font-mono-num">
                        {row.playerId} · {row.totalWins} Menang
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    {lbType === 'sniper' && <RankBadge role="sniper" rank={row.sniperRank} compact />}
                    {lbType === 'spy' && <RankBadge role="spy" rank={row.spyRank} compact />}
                    {lbType === 'overall' && (
                      <div className="flex items-center gap-3">
                        <RankBadge role="sniper" rank={row.sniperRank} compact />
                        <span className="text-slate-600">/</span>
                        <RankBadge role="spy" rank={row.spyRank} compact />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// SETTINGS PAGE (GRAPHICS, AUDIO, FULLSCREEN, APK)
// =========================================================================
export const SettingsPage: React.FC<{
  graphics: GraphicsSettings;
  onChangeGraphics: (g: GraphicsSettings) => void;
  onToggleFullscreen: () => void;
  onBack: () => void;
}> = ({ graphics, onChangeGraphics, onToggleFullscreen, onBack }) => {
  const [volume, setVolume] = useState(Math.round(soundEngine.getVolume() * 100));
  const [muted, setMuted] = useState(soundEngine.isMuted());
  const { isInstallable, isInstalled, install } = usePWAInstall();

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/92 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111319] border border-white/12 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-[#EAB308]" />
            <h2 className="font-display font-bold text-lg text-white">PENGATURAN &amp; OPTIMASI</h2>
          </div>
          <button
            onClick={onBack}
            className="px-4 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white cursor-pointer"
          >
            KEMBALI
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 text-xs">
          <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-3">
            <div className="font-display font-bold text-sm text-[#EAB308]">GRAFIS &amp; ANDROID</div>
            <div>
              <div className="text-slate-400 mb-1.5">Kualitas Grafis</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['low', 'medium', 'high'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => onChangeGraphics({ ...graphics, preset: p })}
                    className={`py-1.5 rounded uppercase font-bold cursor-pointer ${
                      graphics.preset === p
                        ? 'bg-[#EAB308] text-black'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between cursor-pointer pt-1">
              <span className="text-slate-300">Shadow Quality (Bayangan)</span>
              <input
                type="checkbox"
                checked={graphics.shadows}
                onChange={(e) => onChangeGraphics({ ...graphics, shadows: e.target.checked })}
              />
            </label>

            <div>
              <div className="flex justify-between text-slate-400 mb-1">
                <span>Resolution Scale</span>
                <span className="font-mono-num text-white">
                  {Math.round(graphics.resolutionScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={100}
                value={Math.round(graphics.resolutionScale * 100)}
                onChange={(e) =>
                  onChangeGraphics({
                    ...graphics,
                    resolutionScale: Number(e.target.value) / 100,
                  })
                }
                className="w-full accent-[#EAB308]"
              />
            </div>
          </div>

          <div className="bg-[#161922] border border-white/10 rounded-xl p-4 space-y-3">
            <div className="font-display font-bold text-sm text-[#EAB308]">AUDIO &amp; LAYAR</div>
            <div>
              <div className="flex justify-between text-slate-400 mb-1">
                <span className="flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5" /> Sound Volume
                </span>
                <span className="font-mono-num text-white">{volume}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  soundEngine.setVolume(v / 100);
                }}
                className="w-full accent-[#EAB308]"
              />
            </div>

            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-300">Mute Semua Audio</span>
              <input
                type="checkbox"
                checked={muted}
                onChange={(e) => {
                  setMuted(e.target.checked);
                  soundEngine.setMuted(e.target.checked);
                }}
              />
            </label>

            <button
              onClick={onToggleFullscreen}
              className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-display font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4 text-[#EAB308]" />
              FULLSCREEN &amp; LOCK LANDSCAPE
            </button>

            {isInstallable && !isInstalled && (
              <button
                onClick={install}
                className="w-full py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                INSTALL WEB APP (ANDROID)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// MATCH RESULT PAGE WITH RANK PROMOTION / DEMOTION ANIMATION
// =========================================================================
export const MatchResultPage: React.FC<{
  result: MatchResultPayload;
  onRematch: (targetUserId: number) => void;
  onBackToMenu: () => void;
}> = ({ result, onRematch, onBackToMenu }) => {
  const won = result.winnerIdx === result.myIdx;
  const draw = result.winnerIdx === null;
  const ru = result.rankUpdate;

  return (
    <div className="fixed inset-0 z-40 bg-[#070709]/94 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111319] border border-white/15 rounded-xl p-6 space-y-4">
        <div className="text-center">
          <div className="text-xs font-display font-bold tracking-widest text-[#EAB308]">
            {result.status === 'protected'
              ? 'RANK PROTECTION ACTIVE'
              : result.isRanked
              ? 'RANKED MATCH RESULT'
              : 'MATCH RESULT'}
          </div>
          <h2
            className={`font-display font-bold text-3xl mt-1 ${
              won ? 'text-[#EAB308]' : draw ? 'text-white' : 'text-red-400'
            }`}
          >
            {won ? 'VICTORY' : draw ? 'DRAW' : 'DEFEAT'}
          </h2>
          <p className="text-xs text-slate-300 mt-1">{result.reason}</p>
        </div>

        {/* Promotion / Demotion Banner Animation */}
        {ru && (ru.sniperPromoted || ru.spyPromoted) && (
          <div className="animate-rank-promote bg-[#EAB308]/15 border border-[#EAB308] rounded-xl p-3 text-center">
            <div className="flex items-center justify-center gap-2 font-display font-bold text-base text-[#EAB308]">
              <Award className="w-5 h-5" />
              RANK PROMOTION!
            </div>
            <div className="text-xs text-white mt-1">
              {ru.sniperPromoted && `SNIPER RANK: ${ru.newSniperRank.label} (${ru.newSniperRank.rp} RP) `}
              {ru.spyPromoted && `SPY RANK: ${ru.newSpyRank.label} (${ru.newSpyRank.rp} RP)`}
            </div>
          </div>
        )}

        {ru && (ru.sniperDemoted || ru.spyDemoted) && (
          <div className="bg-red-950/60 border border-red-500/50 rounded-xl p-3 text-center">
            <div className="flex items-center justify-center gap-2 font-display font-bold text-sm text-red-300">
              <ShieldAlert className="w-4 h-4" />
              RANK DEMOTION
            </div>
            <div className="text-xs text-red-200 mt-1">
              {ru.sniperDemoted && `SNIPER RANK turun ke ${ru.newSniperRank.label} `}
              {ru.spyDemoted && `SPY RANK turun ke ${ru.newSpyRank.label}`}
            </div>
          </div>
        )}

        {/* Round Breakdown */}
        <div className="grid grid-cols-2 gap-3">
          {result.roundResults.map((rr) => (
            <div
              key={rr.round}
              className="bg-[#161922] border border-white/10 rounded-lg p-3 text-xs"
            >
              <div className="flex justify-between font-bold text-white">
                <span>Ronde {rr.round}</span>
                <span className="text-[#EAB308] uppercase">{rr.winnerRole} WIN</span>
              </div>
              <div className="text-slate-400 mt-1">{rr.reason}</div>
            </div>
          ))}
        </div>

        {/* Rank Point Changes */}
        {ru && (
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-[#161922] border border-white/10 rounded-lg p-3">
              <RankBadge role="sniper" rank={ru.newSniperRank} compact />
              <div className="text-xs text-slate-400 mt-1 font-mono-num">
                Perubahan RP:{' '}
                <span
                  className={
                    ru.sniperRpDelta > 0
                      ? 'text-emerald-400 font-bold'
                      : ru.sniperRpDelta < 0
                      ? 'text-red-400 font-bold'
                      : 'text-slate-300'
                  }
                >
                  {ru.sniperRpDelta > 0 ? `+${ru.sniperRpDelta}` : ru.sniperRpDelta} RP
                </span>
              </div>
            </div>
            <div className="bg-[#161922] border border-white/10 rounded-lg p-3">
              <RankBadge role="spy" rank={ru.newSpyRank} compact />
              <div className="text-xs text-slate-400 mt-1 font-mono-num">
                Perubahan RP:{' '}
                <span
                  className={
                    ru.spyRpDelta > 0
                      ? 'text-emerald-400 font-bold'
                      : ru.spyRpDelta < 0
                      ? 'text-red-400 font-bold'
                      : 'text-slate-300'
                  }
                >
                  {ru.spyRpDelta > 0 ? `+${ru.spyRpDelta}` : ru.spyRpDelta} RP
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 pt-1">
          {result.opponentUserId && (
            <button
              onClick={() => onRematch(result.opponentUserId!)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-display font-bold text-xs cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 text-[#EAB308]" />
              KIRIM REMATCH
            </button>
          )}
          <button
            onClick={onBackToMenu}
            className="flex-1 py-2.5 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            KEMBALI KE MENU UTAMA
          </button>
        </div>
      </div>
    </div>
  );
};
