import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Search,
  Send,
  UserMinus,
  UserPlus,
  Users,
  X,
  Swords,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type {
  FriendRequestItem,
  NotificationItem,
  PartyView,
  PresenceStatus,
  PublicUser,
  SuggestedFriendItem,
} from '../types/game.ts';
import { AvatarBadge } from './AvatarBadge.tsx';
import { RankBadge } from './RankBadge.tsx';

export type SocialTab = 'friends' | 'suggested' | 'requests' | 'notifications' | 'party';

interface SocialPagesProps {
  myUserId: number;
  initialTab: SocialTab;
  party: PartyView | null;
  notifications: NotificationItem[];
  onRefreshNotifications: () => void;
  onSendWs: (msg: Record<string, unknown>) => void;
  onBack: () => void;
  onToast: (msg: string) => void;
}

const presenceColor: Record<PresenceStatus, string> = {
  ONLINE: 'text-emerald-400',
  'IN LOBBY': 'text-[#EAB308]',
  'IN MATCH': 'text-sky-400',
  OFFLINE: 'text-slate-500',
};

export const SocialPages: React.FC<SocialPagesProps> = ({
  myUserId,
  initialTab,
  party,
  notifications,
  onRefreshNotifications,
  onSendWs,
  onBack,
  onToast,
}) => {
  const [tab, setTab] = useState<SocialTab>(initialTab);
  const [friends, setFriends] = useState<PublicUser[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestedFriendItem[]>([]);
  const [incoming, setIncoming] = useState<FriendRequestItem[]>([]);
  const [outgoing, setOutgoing] = useState<FriendRequestItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [selectedProfile, setSelectedProfile] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadSocialData = async () => {
    setLoading(true);
    try {
      const [fRes, rRes, sRes] = await Promise.all([
        apiFetch<{ friends: PublicUser[] }>('/api/social/friends'),
        apiFetch<{ incoming: FriendRequestItem[]; outgoing: FriendRequestItem[] }>(
          '/api/social/requests'
        ),
        apiFetch<{ suggestions: SuggestedFriendItem[] }>('/api/social/suggestions'),
      ]);
      setFriends(fRes.friends);
      setIncoming(rRes.incoming);
      setOutgoing(rRes.outgoing);
      setSuggestions(sRes.suggestions);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat data sosial.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSocialData();
  }, [tab]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    try {
      const res = await apiFetch<{ players: PublicUser[] }>(
        `/api/social/search?q=${encodeURIComponent(searchQuery.trim())}`
      );
      setSearchResults(res.players);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Pencarian gagal.');
    }
  };

  const handleAddFriend = async (targetUserId: number) => {
    try {
      await apiFetch('/api/social/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      onToast('Permintaan pertemanan terkirim.');
      await loadSocialData();
      if (searchQuery.trim().length >= 2) {
        const res = await apiFetch<{ players: PublicUser[] }>(
          `/api/social/search?q=${encodeURIComponent(searchQuery.trim())}`
        );
        setSearchResults(res.players);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah teman.');
    }
  };

  const handleRespondRequest = async (
    requestId: number,
    action: 'accept' | 'decline' | 'cancel'
  ) => {
    try {
      await apiFetch('/api/social/respond', {
        method: 'POST',
        body: JSON.stringify({ requestId, action }),
      });
      await loadSocialData();
      onToast(
        action === 'accept'
          ? 'Permintaan pertemanan diterima.'
          : 'Permintaan pertemanan diperbarui.'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses permintaan.');
    }
  };

  const handleRemoveFriend = async (friendId: number) => {
    try {
      await apiFetch(`/api/social/friends/${friendId}`, { method: 'DELETE' });
      setSelectedProfile(null);
      await loadSocialData();
      onToast('Teman dihapus dari daftar.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus teman.');
    }
  };

  const markAllRead = async () => {
    await apiFetch('/api/social/notifications/read', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    onRefreshNotifications();
  };

  const openProfile = async (id: number) => {
    try {
      const res = await apiFetch<{ player: PublicUser }>(`/api/social/profile/${id}`);
      setSelectedProfile(res.player);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuka profil.');
    }
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="fixed inset-0 z-30 bg-[#070709]/92 flex flex-col p-4 lg:p-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3 shrink-0">
        <div className="flex items-center gap-3 overflow-x-auto">
          <h2 className="font-display font-bold text-lg text-white whitespace-nowrap">
            SOCIAL HUB
          </h2>
          <div className="flex items-center gap-1.5 bg-[#12141B] p-1 rounded-lg border border-white/10">
            {(
              [
                ['friends', `Teman (${friends.length})`],
                ['suggested', 'Saran Teman'],
                ['requests', `Permintaan (${incoming.length})`],
                ['notifications', `Notifikasi (${unreadCount})`],
                ['party', 'Party 1v1'],
              ] as Array<[SocialTab, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 rounded-md text-xs font-display font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  tab === k ? 'bg-[#EAB308] text-black' : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <button
          onClick={onBack}
          className="px-4 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-display font-bold text-white cursor-pointer shrink-0"
        >
          KEMBALI
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto pt-4">
        {tab === 'friends' && (
          <div className="grid grid-cols-12 gap-4 h-full">
            {/* Search Players Column */}
            <div className="col-span-5 bg-[#111319] border border-white/10 rounded-xl p-4 flex flex-col">
              <div className="font-display font-bold text-sm text-[#EAB308] mb-2">
                CARI PEMAIN (USERNAME / PLAYER ID)
              </div>
              <form onSubmit={handleSearch} className="flex gap-2 mb-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Contoh: RFK-482910 atau nama"
                    className="w-full bg-[#181B24] border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-[#EAB308]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs cursor-pointer"
                >
                  CARI
                </button>
              </form>

              <div className="flex-1 overflow-y-auto space-y-2">
                {searchResults.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    Masukkan minimal 2 karakter untuk mencari pemain lain.
                  </p>
                ) : (
                  searchResults.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 bg-[#161922] border border-white/8 rounded-lg p-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarBadge avatarId={p.avatar} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{p.username}</div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {p.playerId} · Lv.{p.level}
                          </div>
                        </div>
                      </div>
                      {p.relation === 'accepted' ? (
                        <span className="text-[11px] text-emerald-400 font-semibold">Teman</span>
                      ) : p.relation === 'pending' ? (
                        <span className="text-[11px] text-amber-400 font-semibold">Pending</span>
                      ) : (
                        <button
                          onClick={() => handleAddFriend(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#EAB308] text-black text-[11px] font-bold cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          ADD
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Friend List Column */}
            <div className="col-span-7 bg-[#111319] border border-white/10 rounded-xl p-4 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <div className="font-display font-bold text-sm text-white">
                  DAFTAR TEMAN ({friends.length})
                </div>
                {loading && <span className="text-xs text-slate-400">Memuat...</span>}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2">
                {friends.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-500">
                    Belum ada teman. Cari pemain di sebelah kiri atau cek tab Saran Teman.
                  </div>
                ) : (
                  friends.map((f) => {
                    const status = f.presence || 'OFFLINE';
                    return (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-3 bg-[#161922] border border-white/8 rounded-lg p-3"
                      >
                        <button
                          onClick={() => openProfile(f.id)}
                          className="flex items-center gap-3 min-w-0 text-left cursor-pointer hover:opacity-90"
                        >
                          <AvatarBadge avatarId={f.avatar} size="md" />
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">
                              {f.username}
                            </div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-2">
                              <span className="font-mono-num">{f.playerId}</span>
                              <span>·</span>
                              <span className={`font-semibold ${presenceColor[status]}`}>
                                {status}
                              </span>
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => {
                              onSendWs({ type: 'invite:send', targetUserId: f.id, mode: 'private' });
                              onToast(`Undangan bermain dikirim ke ${f.username}.`);
                            }}
                            disabled={status === 'OFFLINE'}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EAB308] text-black text-xs font-display font-bold disabled:opacity-35 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            INVITE
                          </button>
                          <button
                            onClick={() => openProfile(f.id)}
                            className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-white cursor-pointer"
                          >
                            Profil
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'suggested' && (
          <div className="bg-[#111319] border border-white/10 rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-4 h-4 text-[#EAB308]" />
              <h3 className="font-display font-bold text-sm text-white">
                SARAN TEMAN ANDA
              </h3>
            </div>
            {suggestions.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Belum ada rekomendasi pemain baru saat ini.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {suggestions.map((s) => (
                  <div
                    key={s.player.id}
                    className="bg-[#161922] border border-white/10 rounded-xl p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarBadge avatarId={s.player.avatar} size="md" />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {s.player.username}
                        </div>
                        <div className="text-[11px] text-[#EAB308] truncate">{s.reason}</div>
                        <div className="text-[11px] text-slate-400 font-mono-num">
                          Lv.{s.player.level} · {s.player.presence || 'OFFLINE'}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleAddFriend(s.player.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#EAB308] text-black text-xs font-display font-bold shrink-0 cursor-pointer"
                    >
                      ADD FRIEND
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'requests' && (
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-[#111319] border border-white/10 rounded-xl p-4">
              <h3 className="font-display font-bold text-sm text-[#EAB308] mb-3">
                PERMINTAAN MASUK ({incoming.length})
              </h3>
              <div className="space-y-2">
                {incoming.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">Tidak ada permintaan masuk.</p>
                ) : (
                  incoming.map((req) => (
                    <div
                      key={req.requestId}
                      className="bg-[#161922] border border-white/8 rounded-lg p-3 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarBadge avatarId={req.player.avatar} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            {req.player.username}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {req.player.playerId} · Lv.{req.player.level}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleRespondRequest(req.requestId, 'accept')}
                          className="p-1.5 rounded bg-emerald-500 text-black cursor-pointer"
                          title="Accept"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleRespondRequest(req.requestId, 'decline')}
                          className="p-1.5 rounded bg-red-600 text-white cursor-pointer"
                          title="Decline"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-[#111319] border border-white/10 rounded-xl p-4">
              <h3 className="font-display font-bold text-sm text-white mb-3">
                PERMINTAAN TERKIRIM ({outgoing.length})
              </h3>
              <div className="space-y-2">
                {outgoing.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    Tidak ada permintaan terkirim.
                  </p>
                ) : (
                  outgoing.map((req) => (
                    <div
                      key={req.requestId}
                      className="bg-[#161922] border border-white/8 rounded-lg p-3 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarBadge avatarId={req.player.avatar} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            {req.player.username}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {req.player.playerId}
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={() => handleRespondRequest(req.requestId, 'cancel')}
                        className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] text-slate-200 cursor-pointer"
                      >
                        Batalkan
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'notifications' && (
          <div className="bg-[#111319] border border-white/10 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#EAB308]" />
                <h3 className="font-display font-bold text-sm text-white">NOTIFIKASI</h3>
              </div>
              <button
                onClick={markAllRead}
                className="text-xs text-[#EAB308] hover:underline cursor-pointer"
              >
                Tandai semua terbaca
              </button>
            </div>
            <div className="space-y-2">
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">Belum ada notifikasi.</p>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3 rounded-lg border flex items-center justify-between gap-3 ${
                      n.isRead
                        ? 'bg-[#151720] border-white/5 text-slate-300'
                        : 'bg-[#1B1D28] border-[#EAB308]/40 text-white'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#EAB308]">{n.title}</div>
                      <div className="text-xs mt-0.5">{n.message}</div>
                    </div>
                    {typeof n.payload?.inviteId === 'string' && (
                      <div className="flex gap-1.5 shrink-0">
                        <button
                          onClick={() =>
                            onSendWs({
                              type: 'invite:respond',
                              inviteId: n.payload?.inviteId,
                              accept: true,
                            })
                          }
                          className="px-3 py-1 rounded bg-[#EAB308] text-black text-xs font-bold cursor-pointer"
                        >
                          ACCEPT
                        </button>
                        <button
                          onClick={() =>
                            onSendWs({
                              type: 'invite:respond',
                              inviteId: n.payload?.inviteId,
                              accept: false,
                            })
                          }
                          className="px-3 py-1 rounded bg-white/10 text-white text-xs cursor-pointer"
                        >
                          DECLINE
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'party' && (
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-7 bg-[#111319] border border-white/10 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#EAB308]" />
                  <h3 className="font-display font-bold text-sm text-white">
                    PARTY LOBBY (1 VS 1 · MAKS 2 PEMAIN)
                  </h3>
                </div>
                {party ? (
                  <button
                    onClick={() => onSendWs({ type: 'party:leave' })}
                    className="px-3 py-1 rounded bg-red-950/70 text-red-200 text-xs font-bold cursor-pointer"
                  >
                    KELUAR PARTY
                  </button>
                ) : (
                  <button
                    onClick={() => onSendWs({ type: 'party:create' })}
                    className="px-4 py-1.5 rounded bg-[#EAB308] text-black text-xs font-display font-bold cursor-pointer"
                  >
                    BUAT PARTY
                  </button>
                )}
              </div>

              {!party ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Buat Party untuk mengundang 1 teman dan langsung bertanding duel 1 VS 1!
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs text-slate-400">
                    Party ID: <span className="font-mono-num text-[#EAB308]">{party.id}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {party.members.map((m) => (
                      <div
                        key={m.userId}
                        className="bg-[#161922] border border-white/10 rounded-lg p-3 flex items-center gap-3"
                      >
                        <AvatarBadge avatarId={m.avatar} size="md" />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {m.username} {m.isLeader ? '(Host)' : ''}
                          </div>
                          <div className="text-[11px] text-emerald-400">
                            {m.presence || 'ONLINE'} · Lv.{m.level}
                          </div>
                        </div>
                      </div>
                    ))}
                    {party.members.length < 2 && (
                      <div className="bg-[#14161E] border border-dashed border-white/15 rounded-lg p-3 flex items-center justify-center text-xs text-slate-500">
                        Slot Kosong (Undang 1 Teman)
                      </div>
                    )}
                  </div>

                  {party.members.length === 2 &&
                    (party.leaderId === myUserId ? (
                      <button
                        onClick={() => onSendWs({ type: 'party:start_duel' })}
                        className="w-full py-2.5 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Swords className="w-4 h-4" />
                        MULAI PERTANDINGAN 1 VS 1
                      </button>
                    ) : (
                      <div className="w-full py-2.5 rounded-lg bg-white/5 border border-white/10 text-center text-xs text-slate-300">
                        Menunggu Host (Leader) memulai duel 1 VS 1...
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Invite friends to party */}
            <div className="col-span-5 bg-[#111319] border border-white/10 rounded-xl p-4 flex flex-col">
              <div className="font-display font-bold text-sm text-[#EAB308] mb-2">
                UNDANG TEMAN KE PARTY
              </div>
              <div className="flex-1 overflow-y-auto space-y-2">
                {friends.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between bg-[#161922] border border-white/8 rounded-lg p-2.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AvatarBadge avatarId={f.avatar} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{f.username}</div>
                        <div className={`text-[10px] ${presenceColor[f.presence || 'OFFLINE']}`}>
                          {f.presence || 'OFFLINE'}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        onSendWs({ type: 'party:invite', targetUserId: f.id });
                        onToast(`Undangan party dikirim ke ${f.username}.`);
                      }}
                      disabled={f.presence === 'OFFLINE'}
                      className="px-2.5 py-1 rounded bg-[#EAB308] text-black text-[11px] font-bold disabled:opacity-35 cursor-pointer"
                    >
                      INVITE
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Friend Profile Modal */}
      {selectedProfile && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#12141C] border border-white/15 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <AvatarBadge avatarId={selectedProfile.avatar} size="lg" />
                <div>
                  <div className="font-display font-bold text-lg text-white">
                    {selectedProfile.username}
                  </div>
                  <div className="text-xs text-slate-400 font-mono-num">
                    {selectedProfile.playerId} · Level {selectedProfile.level}
                  </div>
                  <div className={`text-xs font-bold mt-0.5 ${presenceColor[selectedProfile.presence || 'OFFLINE']}`}>
                    {selectedProfile.presence || 'OFFLINE'}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelectedProfile(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <RankBadge role="sniper" rank={selectedProfile.sniperStats.rank} />
              <RankBadge role="spy" rank={selectedProfile.spyStats.rank} />
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-[#0C0D12] rounded-lg p-3 text-xs">
              <div>
                <div className="text-slate-400">Matches</div>
                <div className="font-mono-num font-bold text-white">
                  {selectedProfile.totalMatches}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Win Rate</div>
                <div className="font-mono-num font-bold text-[#EAB308]">
                  {selectedProfile.winRate}%
                </div>
              </div>
              <div>
                <div className="text-slate-400">Accuracy</div>
                <div className="font-mono-num font-bold text-white">
                  {selectedProfile.sniperStats.accuracy}%
                </div>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => {
                  onSendWs({
                    type: 'invite:send',
                    targetUserId: selectedProfile.id,
                    mode: 'private',
                  });
                  setSelectedProfile(null);
                  onToast(`Undangan bermain dikirim ke ${selectedProfile.username}.`);
                }}
                className="flex-1 py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs cursor-pointer"
              >
                INVITE BERMAIN
              </button>
              <button
                onClick={() => handleRemoveFriend(selectedProfile.id)}
                className="px-4 py-2 rounded-lg bg-red-950/80 border border-red-500/40 text-red-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <UserMinus className="w-3.5 h-3.5" />
                REMOVE
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
