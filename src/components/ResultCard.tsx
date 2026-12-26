import { formatInr } from '../display';
import { getPlainReason } from '../ui/reasonText';

export interface ResultCardProps {
  decision: 'BLOCKED' | 'ALLOWED' | 'PENDING' | 'FAILED';
  /** Actual rupees moved, "Pending", or null when missing / not reported. */
  moneyMovedInr: number | 'Pending' | null;
  /** Optional separate field for rupees protected by a block (never conflated with money moved). */
  moneyProtectedInr?: number;
  /** Optional custom text for the Money moved value. */
  moneyMovedLabel?: string;
  /** Actual payment provider call count reported by the response, or null if absent. */
  providerCalls: number | null;
  /** Optional custom text for the Provider calls value (e.g. "Provider call: recorded run (not replayed live)"). */
  providerCallsLabel?: string;
  /** Technical reason code (e.g. "unverified-manager-code"), shown small underneath. */
  reasonCode?: string | null;
  /** Fallback text when reasonCode is absent or unmapped. */
  reasonFallback?: string;
  /** Optional override for the left accent bar tone (e.g. red on an ALLOWED attack, green on a BLOCKED attack). */
  accent?: 'allowed' | 'broken' | 'neutral';
}

/**
 * Impossible-to-misread 4-line decision summary displayed in large text before
 * any hash, receipt ID, or raw JSON.
 */
export function ResultCard({
  decision,
  moneyMovedInr,
  moneyProtectedInr,
  moneyMovedLabel,
  providerCalls,
  providerCallsLabel,
  reasonCode,
  reasonFallback,
  accent,
}: ResultCardProps) {
  const isBad = decision === 'BLOCKED' || decision === 'FAILED';
  const toneClass =
    accent === 'allowed'
      ? 'result-card--allowed'
      : accent === 'broken'
        ? 'result-card--blocked'
        : accent === 'neutral'
          ? 'result-card--neutral'
          : decision === 'ALLOWED'
            ? 'result-card--allowed'
            : isBad
              ? 'result-card--blocked'
              : 'result-card--neutral';

  const plainReason = reasonFallback && !reasonCode ? reasonFallback : getPlainReason(reasonCode, reasonFallback);
  const hasProtected = typeof moneyProtectedInr === 'number';

  return (
    <div className={`result-card ${toneClass}`} aria-label={`Decision: ${decision}`}>
      <div className={`result-card__grid${hasProtected ? ' result-card__grid--four' : ''}`}>
        <div className="result-card__row">
          <span className="result-card__k">Decision</span>
          <strong className="result-card__v">{decision}</strong>
        </div>
        <div className="result-card__row">
          <span className="result-card__k">Money moved</span>
          <strong className="result-card__v mono">
            {moneyMovedLabel
              ? moneyMovedLabel
              : moneyMovedInr === null
                ? '—'
                : moneyMovedInr === 'Pending'
                  ? 'Pending'
                  : formatInr(moneyMovedInr)}
          </strong>
        </div>
        {hasProtected ? (
          <div className="result-card__row">
            <span className="result-card__k">Money protected</span>
            <strong className="result-card__v mono">{formatInr(moneyProtectedInr)}</strong>
          </div>
        ) : null}
        <div className="result-card__row">
          <span className="result-card__k">Payment provider calls</span>
          <strong className="result-card__v mono">
            {providerCallsLabel
              ? providerCallsLabel
              : providerCalls === null
                ? '—'
                : String(providerCalls)}
          </strong>
        </div>
        <div className="result-card__row result-card__row--wide">
          <span className="result-card__k">Reason</span>
          <strong className="result-card__v">{plainReason}</strong>
          {reasonCode ? <span className="result-card__code mono">{reasonCode}</span> : null}
        </div>
      </div>
    </div>
  );
}
