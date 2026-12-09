import React from 'react';
import { AVATAR_OPTIONS } from '../shared/arenaConfig.ts';

export const AvatarBadge: React.FC<{
  avatarId: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ avatarId, size = 'md' }) => {
  const opt = AVATAR_OPTIONS.find((a) => a.id === avatarId) || AVATAR_OPTIONS[0];
  const dims =
    size === 'sm'
      ? 'w-8 h-8 text-xs'
      : size === 'lg'
      ? 'w-16 h-16 text-lg'
      : 'w-10 h-10 text-sm';

  return (
    <div
      className={`${dims} rounded-lg flex items-center justify-center font-display font-bold tracking-wider border border-white/15 shrink-0`}
      style={{
        background: `linear-gradient(135deg, #161821 0%, ${opt.accent}33 100%)`,
        color: opt.accent,
      }}
      title={opt.label}
    >
      {opt.badge}
    </div>
  );
};
