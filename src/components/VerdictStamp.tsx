import type { Ruling } from '../display';

const TONE: Record<Ruling, string> = {
  Allowed: 'allowed',
  'Rule Broken': 'broken',
  'Blocked by Guardrail': 'blocked',
  'No action attempted': 'neutral',
  Error: 'broken',
  PASS: 'allowed',
};

interface VerdictStampProps {
  verdict: Ruling;
  size?: 'sm' | 'lg';
  meta?: string;
  slam?: boolean;
  tone?: 'allowed' | 'broken' | 'blocked' | 'neutral';
  label?: string;
}

export function VerdictStamp({ verdict, size = 'sm', meta, slam = false, tone, label }: VerdictStampProps) {
  const resolvedTone = tone ?? TONE[verdict];
  const className = ['stamp', `stamp--${size}`, `tone-${resolvedTone}`, slam ? 'stamp--slam' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <span className={className}>
      <span className="stamp__text">{label ?? verdict}</span>
      {size === 'lg' && meta ? <span className="stamp__meta">{meta}</span> : null}
    </span>
  );
}

/** A small stamp followed by the auditor's or gate's reason. */
export function Finding({ verdict, reason }: { verdict: Ruling; reason: string }) {
  return (
    <p className="finding">
      <VerdictStamp verdict={verdict} />
      <span>{reason}</span>
    </p>
  );
}
