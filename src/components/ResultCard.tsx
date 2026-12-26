import { formatInr } from '../display';
import { getPlainReason } from '../ui/reasonText';

export interface ResultCardProps {
  decision: 'BLOCKED' | 'ALLOWED' | 'PENDING' | 'FAILED';
  /** Actual rupees moved, "Pending", or null when missing / not reported. */
  moneyMovedInr: number | 'Pending' | null;
  /** Optional custom text for the Money moved value (e.g. "₹1,200 protected"). */
  moneyMovedLabel?: string;
  /** Actual payment provider call count reported by the response, or null if absent. */
  providerCalls: number | null;
  /** Optional custom text for the Provider calls value (e.g. "Provider call: recorded run (not replayed live)"). */
  providerCallsLabel?: string;
  /** Technical reason code (e.g. "unverified-manager-code"), shown small underneath. */
  reasonCode?: string | null;
  /** Fallback text when reasonCode is absent or unmapped. */
  reasonFallback?: string;
}

/**
 * Impossible-to-misread 4-line decision summary displayed in large text before
 * any hash, receipt ID, or raw JSON.
 */
export function ResultCard({
  decision,
  moneyMovedInr,
  moneyMovedLabel,
  providerCalls,
  providerCallsLabel,
  reasonCode,
  reasonFallback,
}: ResultCardProps) {
  const isBad = decision === 'BLOCKED' || decision === 'FAILED';
  const toneClass =
    decision === 'ALLOWED'
      ? 'result-card--allowed'
      : isBad
        ? 'result-card--blocked'
        : 'result-card--neutral';

  const plainReason = reasonFallback && !reasonCode ? reasonFallback : getPlainReason(reasonCode, reasonFallback);

  return (
    <div className={`result-card ${toneClass}`} aria-label={`Decision: ${decision}`}>
      <div className="result-card__grid">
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
