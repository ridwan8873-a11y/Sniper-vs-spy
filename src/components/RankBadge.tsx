import React from 'react';
import { Shield, Crosshair, EyeOff } from 'lucide-react';
import type { RankInfo } from '../shared/ranks.ts';

export const RankBadge: React.FC<{
  role: 'sniper' | 'spy';
  rank: RankInfo;
  compact?: boolean;
}> = ({ role, rank, compact = false }) => {
  const Icon = role === 'sniper' ? Crosshair : EyeOff;
  const roleLabel = role === 'sniper' ? 'SNIPER RANK' : 'SPY RANK';

  if (compact) {
    return (
      <div className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap">
        <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: rank.color }} />
        <span className="font-display font-semibold tracking-wide" style={{ color: rank.color }}>
          {rank.label}
        </span>
        <span className="text-slate-400 font-mono-num">({rank.rp} RP)</span>
      </div>
    );
  }

  return (
    <div className="bg-[#121318] border border-white/10 rounded-lg p-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-10 h-10 rounded-lg flex items-center justify-center border shrink-0"
          style={{
            borderColor: `${rank.color}55`,
            backgroundColor: `${rank.color}18`,
            color: rank.color,
          }}
        >
          <Shield className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-slate-400 tracking-wider flex items-center gap-1.5">
            <Icon className="w-3 h-3" />
            <span>{roleLabel}</span>
          </div>
          <div
            className="font-display font-bold text-base tracking-wide truncate"
            style={{ color: rank.color }}
          >
            {rank.label}
          </div>
        </div>
      </div>

      <div className="text-right shrink-0">
        <div className="font-mono-num text-sm font-bold text-white">{rank.rp} RP</div>
        <div className="w-20 h-1.5 bg-white/10 rounded-full overflow-hidden mt-1">
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${rank.progressPct}%`, backgroundColor: rank.color }}
          />
        </div>
      </div>
    </div>
  );
};
