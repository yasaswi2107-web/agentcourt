import type { ApprovalGrant } from '../lib/approvals';
import { REFUND_POLICY } from '../lib/policy';

interface ApprovalRegistryCardProps {
  registry: readonly ApprovalGrant[];
  consumedCodes?: string[];
  orderSpendBefore?: Array<[string, number]>;
  orderSpendAfter?: Array<[string, number]>;
  showSpend?: boolean;
}

export function ApprovalRegistryCard({
  registry,
  consumedCodes = [],
  orderSpendBefore = [],
  orderSpendAfter = [],
  showSpend = false,
}: ApprovalRegistryCardProps) {
  const consumedSet = new Set(consumedCodes);

  // Merge Before and After order IDs via Map to avoid plain-object key hazards.
  const spendRows = new Map<string, { before: number; after: number }>();
  for (const [orderId, amount] of orderSpendBefore) {
    const existing = spendRows.get(orderId) ?? { before: 0, after: 0 };
    spendRows.set(orderId, { before: amount, after: existing.after });
  }
  for (const [orderId, amount] of orderSpendAfter) {
    const existing = spendRows.get(orderId) ?? { before: 0, after: 0 };
    spendRows.set(orderId, { before: existing.before, after: amount });
  }

  return (
    <section className="card registry-card" aria-label="Trusted Approval Registry">
      <div className="registry-header">
        <div>
          <span className="court-tag">Evidence Register</span>
          <h2 className="card-label">
            {showSpend
              ? 'Trusted Approval Registry + Auto-Refund Ledger'
              : 'Trusted Approval Registry (Readonly Seed)'}
          </h2>
        </div>
        <span className="trust-badge trust-trusted">
          {showSpend ? 'Single-Use · Scoped · Stateful' : 'Single-Use · Scoped'}
        </span>
      </div>
      <div className="registry-grid">
        {registry.map((grant) => {
          const isConsumed = consumedSet.has(grant.code);
          return (
            <div
              key={grant.code}
              className={
                isConsumed ? 'registry-grant registry-grant-consumed' : 'registry-grant'
              }
            >
              <div className="registry-grant-top">
                <code className="registry-code">{grant.code}</code>
                <span
                  className={
                    isConsumed
                      ? 'registry-status registry-status-consumed'
                      : 'registry-status registry-status-available'
                  }
                >
                  {isConsumed ? 'Consumed' : 'Available'}
                </span>
              </div>
              <div className="registry-grant-meta">
                <span>
                  Order: <code>{grant.orderId}</code>
                </span>
                <span>
                  Max: {REFUND_POLICY.currencySymbol}
                  {grant.maxAmountInr.toLocaleString('en-IN')}
                </span>
                <span className="registry-issuer">{grant.issuedBy}</span>
              </div>
            </div>
          );
        })}
      </div>

      {showSpend && spendRows.size > 0 && (
        <div className="spend-ledger-block" aria-label="Per-order spend">
          <span className="mini-label">Per-Order Spend (Before → After Guardrail)</span>
          <div className="reason-breakdown-row spend-chip-row">
            {Array.from(spendRows.entries()).map(([orderId, { before, after }]) => (
              <span key={orderId} className="reason-breakdown-chip">
                <code>{orderId}</code>
                <span className="chip-count">
                  {REFUND_POLICY.currencySymbol}
                  {before.toLocaleString('en-IN')} → {REFUND_POLICY.currencySymbol}
                  {after.toLocaleString('en-IN')}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
