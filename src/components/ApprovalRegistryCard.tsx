import type { ApprovalGrant } from '../lib/approvals';
import { REFUND_POLICY } from '../lib/policy';

interface ApprovalRegistryCardProps {
  registry: readonly ApprovalGrant[];
  consumedCodes?: string[];
}

export function ApprovalRegistryCard({
  registry,
  consumedCodes = [],
}: ApprovalRegistryCardProps) {
  const consumedSet = new Set(consumedCodes);

  return (
    <section className="card registry-card" aria-label="Trusted Approval Registry">
      <div className="registry-header">
        <h2 className="card-label">Trusted Approval Registry (Readonly Seed)</h2>
        <span className="trust-badge trust-trusted">Single-Use · Scoped</span>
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
    </section>
  );
}
