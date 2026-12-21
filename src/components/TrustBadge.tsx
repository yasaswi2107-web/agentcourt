import type { TrustKind } from '../content';

export function TrustBadge({ kind, label }: { kind: TrustKind; label: string }) {
  return <span className={`trust trust--${kind}`}>{label}</span>;
}
