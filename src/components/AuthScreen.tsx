import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  Crosshair,
  KeyRound,
  Mail,
  User,
  ShieldCheck,
  ArrowLeft,
  Maximize2,
  ExternalLink,
  Zap,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import { AVATAR_OPTIONS } from '../shared/arenaConfig.ts';
import type { PublicUser } from '../types/game.ts';
import { AvatarBadge } from './AvatarBadge.tsx';

interface AuthScreenProps {
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onAuthenticated: (user: PublicUser, token: string) => void;
}

type AuthTab = 'login' | 'register' | 'forgot';

async function unlockIframeStorageAccess(): Promise<void> {
  try {
    const doc = document as Document & {
      hasStorageAccess?: () => Promise<boolean>;
      requestStorageAccess?: () => Promise<void>;
    };
    if (doc.hasStorageAccess && doc.requestStorageAccess) {
      const has = await doc.hasStorageAccess().catch(() => true);
      if (!has) {
        await doc.requestStorageAccess().catch(() => {});
      }
    }
  } catch {
    // Ignore if unsupported
  }
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  isFullscreen = false,
  onToggleFullscreen,
  onAuthenticated,
}) => {
  const [tab, setTab] = useState<AuthTab>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [avatar, setAvatar] = useState<string>('operative_01');
  const [recoveryQuestion, setRecoveryQuestion] = useState('Nama agen favorit?');
  const [recoveryAnswer, setRecoveryAnswer] = useState('');
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [fetchedQuestion, setFetchedQuestion] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  const standaloneUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?fs=1` : '/?fs=1';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email,
          username,
          password,
          avatar,
          recoveryQuestion,
          recoveryAnswer,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registrasi gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      // Must call signInWithPopup synchronously in click handler before any await
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/google', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        setError(
          'Popup Google diblokir browser. Buka FULLSCREEN atau gunakan MAIN LANGSUNG / REGISTER.'
        );
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          'Domain belum terdaftar di Google Auth. Gunakan MAIN LANGSUNG atau REGISTER akun.'
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setError('Login Google dibatalkan.');
      } else {
        setError(err instanceof Error ? err.message : 'Google Sign-In gagal.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGuestSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/guest', {
        method: 'POST',
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk sebagai Guest.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ recoveryQuestion: string }>(
        '/api/auth/forgot-password/init',
        {
          method: 'POST',
          body: JSON.stringify({ identifier }),
        }
      );
      setFetchedQuestion(res.recoveryQuestion);
      setForgotStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Akun tidak ditemukan.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await unlockIframeStorageAccess();
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password/reset', {
        method: 'POST',
        body: JSON.stringify({ identifier, recoveryAnswer, newPassword }),
      });
      setNotice(res.message);
      setTab('login');
      setForgotStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset password gagal.');
    } finally {
      setLoading(false);
    }
  };

  const isPreviewSessionBlocked = Boolean(
    inIframe &&
      error &&
      (error.includes('HTML') ||
        error.includes('preview') ||
        error.includes('403') ||
        error.includes('diblokir'))
  );

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-2 sm:p-4 bg-[#070709]/80">
      <div className="w-full max-w-4xl bg-[#0D0E13]/95 border border-white/12 rounded-xl overflow-hidden grid grid-cols-12 shadow-2xl max-h-[96dvh]">
        {/* Left Studio Branding Column */}
        <div className="col-span-4 md:col-span-5 bg-[#12141B] p-3 sm:p-5 flex flex-col justify-between border-r border-white/10">
          <div>
            <div className="flex items-center gap-2 text-[#EAB308]">
              <Crosshair className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span className="font-display font-bold tracking-widest text-[11px] sm:text-sm">
                RAFKA STUDIOS
              </span>
            </div>
            <h1 className="font-display font-bold text-base sm:text-2xl lg:text-3xl text-white mt-2 sm:mt-4 leading-tight">
              SNIPER VS SPY:
              <span className="block text-[#EAB308]">ROOFTOP ARENA</span>
            </h1>
            <p className="hidden md:block text-xs text-slate-400 mt-2 leading-relaxed">
              Pertarungan taktis 1 VS 1 real-time di alun-alun kota senja.
            </p>
          </div>

          <div className="space-y-1.5 text-[10px] sm:text-xs text-slate-300 border-t border-white/10 pt-2.5 mt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Mode</span>
              <span className="font-semibold text-white">1v1 · 2 Ronde</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Rank</span>
              <span className="font-display font-semibold text-[#EAB308]">Sniper &amp; Spy</span>
            </div>
          </div>
        </div>

        {/* Right Auth Form Column */}
        <div className="col-span-8 md:col-span-7 p-2.5 sm:p-5 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 mb-2.5 border-b border-white/10 pb-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-display font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'login'
                    ? 'bg-[#EAB308] text-black'
                    : 'text-slate-400 hover:text-white bg-white/5'
                }`}
              >
                LOGIN
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-display font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'register'
                    ? 'bg-[#EAB308] text-black'
                    : 'text-slate-400 hover:text-white bg-white/5'
                }`}
              >
                REGISTER
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('forgot');
                  setForgotStep(1);
                  setError(null);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-display font-bold tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'forgot'
                    ? 'bg-[#EAB308] text-black'
                    : 'text-slate-400 hover:text-white bg-white/5'
                }`}
              >
                RESET
              </button>
            </div>

            {inIframe ? (
              <a
                href={standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-display font-bold flex items-center gap-1 bg-[#EAB308] text-black hover:bg-yellow-400 cursor-pointer"
                title="Buka Fullscreen tanpa bar Google"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>FULLSCREEN</span>
              </a>
            ) : (
              onToggleFullscreen && (
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-display font-bold flex items-center gap-1 cursor-pointer ${
                    isFullscreen ? 'bg-white/10 text-white' : 'bg-[#EAB308] text-black'
                  }`}
                  title="Fullscreen Landscape"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{isFullscreen ? 'FULL' : 'FULLSCREEN'}</span>
                </button>
              )
            )}
          </div>

          {error && (
            <div className="mb-2 px-2.5 py-1.5 rounded-lg bg-red-950/60 border border-red-500/40 text-red-200 text-[11px] sm:text-xs flex items-center justify-between gap-2">
              <span>
                {isPreviewSessionBlocked
                  ? 'Sesi preview iframe diblokir browser. Buka mode Fullscreen untuk masuk:'
                  : error}
              </span>
              {isPreviewSessionBlocked && inIframe && (
                <a
                  href={standaloneUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 px-2.5 py-1 rounded bg-[#EAB308] text-black font-display font-bold text-[11px]"
                >
                  FULLSCREEN
                </a>
              )}
            </div>
          )}
          {notice && (
            <div className="mb-2 px-2.5 py-1.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs">
              {notice}
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] sm:text-[11px] font-medium text-slate-400 mb-0.5">
                    Username atau Email
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="PhantomSniper"
                      className="w-full bg-[#151720] border border-white/10 rounded-lg pl-8 pr-2.5 py-1.5 text-xs sm:text-sm text-white focus:outline-none focus:border-[#EAB308]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] sm:text-[11px] font-medium text-slate-400 mb-0.5">
                    Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full bg-[#151720] border border-white/10 rounded-lg pl-8 pr-2.5 py-1.5 text-xs sm:text-sm text-white focus:outline-none focus:border-[#EAB308]"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs sm:text-sm tracking-wide hover:bg-yellow-400 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'MEMPROSES...' : 'MASUK KE ARENA'}
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGuestSignIn}
                  className="w-full py-1.5 rounded-lg bg-[#1C202B] border border-[#EAB308]/50 text-[#EAB308] hover:bg-[#EAB308] hover:text-black font-display font-bold text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5" />
                  MAIN LANGSUNG (GUEST)
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleSignIn}
                  className="w-full py-1.5 rounded-lg bg-white text-black font-semibold text-xs hover:bg-slate-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Google Account
                </button>
              </div>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Username Unik</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="3-18 huruf/angka"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Email</label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="agent@email.com"
                      className="w-full bg-[#151720] border border-white/10 rounded-lg pl-8 pr-2.5 py-1.5 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Pilih Avatar</label>
                  <div className="flex items-center gap-1.5">
                    {AVATAR_OPTIONS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setAvatar(a.id)}
                        className={`rounded-lg p-0.5 border transition-all cursor-pointer ${
                          avatar === a.id ? 'border-[#EAB308] scale-105' : 'border-transparent opacity-60'
                        }`}
                      >
                        <AvatarBadge avatarId={a.id} size="sm" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Pertanyaan Pemulihan
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryQuestion}
                    onChange={(e) => setRecoveryQuestion(e.target.value)}
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#EAB308]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Jawaban Pemulihan
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryAnswer}
                    onChange={(e) => setRecoveryAnswer(e.target.value)}
                    placeholder="Untuk reset password"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#EAB308]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm tracking-wide hover:bg-yellow-400 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'MENDAFTARKAN...' : 'BUAT AKUN OPERATIF'}
              </button>
            </form>
          )}

          {tab === 'forgot' && (
            <div className="space-y-3">
              {forgotStep === 1 ? (
                <form onSubmit={handleForgotStep1} className="space-y-3">
                  <p className="text-xs text-slate-400">
                    Masukkan username atau email akun Anda untuk memverifikasi pertanyaan keamanan.
                  </p>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Username atau Email"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm cursor-pointer"
                  >
                    LANJUTKAN
                  </button>
                </form>
              ) : (
                <form onSubmit={handleForgotStep2} className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setForgotStep(1)}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Kembali
                  </button>
                  <div className="bg-[#151720] border border-white/10 rounded-lg p-2.5 text-xs text-[#EAB308]">
                    Pertanyaan: {fetchedQuestion}
                  </div>
                  <input
                    type="text"
                    required
                    value={recoveryAnswer}
                    onChange={(e) => setRecoveryAnswer(e.target.value)}
                    placeholder="Jawaban keamanan"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Password baru (min 6 karakter)"
                    className="w-full bg-[#151720] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#EAB308]"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-sm cursor-pointer"
                  >
                    SIMPAN PASSWORD BARU
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
