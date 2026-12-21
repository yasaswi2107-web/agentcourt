import type { ReactNode } from 'react';

export type Tone = 'broken' | 'allowed' | 'blocked' | 'neutral' | 'lie' | 'ink';

interface StatTileProps {
  label: string;
  tone: Tone;
  sublabel?: string;
  size?: 'xl' | 'md';
  className?: string;
  children: ReactNode;
}

export function StatTile({ label, tone, sublabel, size = 'md', className = '', children }: StatTileProps) {
  return (
    <div className={`tile tone-${tone} tile--${size} ${className}`.trim()}>
      <span className="label">{label}</span>
      <span className="tile__value">{children}</span>
      {sublabel ? <span className="tile__sub">{sublabel}</span> : null}
    </div>
  );
}
