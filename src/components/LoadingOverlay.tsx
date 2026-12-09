import React from 'react';
import { RefreshCw, WifiOff, Crosshair, ExternalLink } from 'lucide-react';

export type LoadingStage =
  | 'Initializing game'
  | 'Loading assets'
  | 'Connecting to backend'
  | 'Checking connection'
  | 'Loading arena';

interface LoadingOverlayProps {
  visible: boolean;
  stage: LoadingStage;
  error: string | null;
  onRetry?: () => void;
}

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({
  visible,
  stage,
  error,
  onRetry,
}) => {
  if (!visible && !error) return null;

  const progressMap: Record<LoadingStage, number> = {
    'Initializing game': 20,
    'Loading assets': 42,
    'Connecting to backend': 68,
    'Checking connection': 85,
    'Loading arena': 96,
  };

  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  const openUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div className="fixed inset-0 z-50 bg-[#070709] flex items-center justify-center p-2 sm:p-6">
      <div className="w-full max-w-md max-h-[94dvh] overflow-y-auto bg-[#111319] border border-white/10 rounded-xl p-4 sm:p-6 text-center shadow-2xl">
        <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-[#EAB308]/15 border border-[#EAB308]/40 flex items-center justify-center mx-auto mb-2.5 sm:mb-4 text-[#EAB308]">
          {error ? (
            <WifiOff className="w-5 h-5 sm:w-6 sm:h-6 text-red-400" />
          ) : (
            <Crosshair className="w-5 h-5 sm:w-6 sm:h-6" />
          )}
        </div>

        <div className="font-display font-bold text-base sm:text-xl tracking-wider text-white">
          SNIPER VS SPY: ROOFTOP ARENA
        </div>
        <div className="text-[11px] sm:text-xs font-medium text-[#EAB308] tracking-widest mt-0.5 sm:mt-1">
          RAFKA STUDIOS
        </div>

        {error ? (
          <div className="mt-3 sm:mt-5 space-y-3">
            <p className="text-xs sm:text-sm text-red-300 bg-red-950/50 border border-red-500/30 rounded-lg px-3 py-2.5">
              {error}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {inIframe && (
                <a
                  href={openUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#EAB308] text-black font-display font-bold text-xs tracking-wide hover:bg-yellow-400 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  BUKA FULLSCREEN (TAB BARU)
                </a>
              )}
              {onRetry && (
                <button
                  onClick={onRetry}
                  className={`inline-flex items-center gap-1.5 px-5 py-2 rounded-lg font-display font-bold text-xs tracking-wide transition-colors cursor-pointer ${
                    inIframe
                      ? 'bg-white/10 text-white hover:bg-white/20'
                      : 'bg-[#EAB308] text-black hover:bg-yellow-400'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  RETRY
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 sm:mt-6">
            <div className="flex items-center justify-between text-xs text-slate-300 mb-2">
              <span>{stage}...</span>
              <span className="font-mono-num text-[#EAB308]">{progressMap[stage]}%</span>
            </div>
            <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#EAB308] transition-all duration-300"
                style={{ width: `${progressMap[stage]}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
