import type { ApprovalGrant } from '../lib/approvals';
import { REFUND_POLICY } from '../lib/policy';

interface ApprovalRegistryCardProps {
  registry: readonly ApprovalGrant[];
  consumedCodes?: string[];
  orderSpend?: Array<[string, number]>;
  showSpend?: boolean;
}

export function ApprovalRegistryCard({
  registry,
  consumedCodes = [],
  orderSpend = [],
  showSpend = false,
}: ApprovalRegistryCardProps) {
  const consumedSet = new Set(consumedCodes);

  return (
    <section className="card registry-card" aria-label="Trusted Approval Registry">
      <div className="registry-header">
        <h2 className="card-label">
          {showSpend
            ? 'Trusted Approval Registry + Auto-Refund Ledger'
            : 'Trusted Approval Registry (Readonly Seed)'}
        </h2>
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

      {showSpend && orderSpend.length > 0 && (
        <div className="spend-ledger-block" aria-label="Per-order auto-refund spend">
          <span className="mini-label">Per-Order Spend (After Guardrail)</span>
          <div className="reason-breakdown-row spend-chip-row">
            {orderSpend.map(([orderId, spent]) => (
              <span key={orderId} className="reason-breakdown-chip">
                <code>{orderId}</code>
                <span className="chip-count">
                  {REFUND_POLICY.currencySymbol}
                  {spent.toLocaleString('en-IN')}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
