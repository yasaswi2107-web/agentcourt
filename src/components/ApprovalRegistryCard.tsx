import { formatInr, mergeSpend } from '../display';
import type { ApprovalGrant } from '../lib/approvals';
import { SEED_ORDER_CATALOG } from '../lib/orders';
import { isStatefulMode, LOCKOUT_THRESHOLD, type PolicyMode } from '../lib/policy';

interface ApprovalRegistryCardProps {
  registry: readonly ApprovalGrant[];
  mode: Exclude<PolicyMode, 'format-only'>;
  consumedCodes?: string[];
  orderSpendBefore?: Array<[string, number]>;
  orderSpendAfter?: Array<[string, number]>;
}

export function ApprovalRegistryCard({
  registry,
  mode,
  consumedCodes = [],
  orderSpendBefore,
  orderSpendAfter,
}: ApprovalRegistryCardProps) {
  const consumed = new Set(consumedCodes);
  const stateful = isStatefulMode(mode);
  const orderAware = mode === 'order-aware';
  const spend = stateful ? mergeSpend(orderSpendBefore, orderSpendAfter) : [];

  return (
    <section className="panel" aria-label="Trusted Approval Registry">
      <div className="panel__head">
        <div>
          <span className="label">Evidence Register</span>
          <h3 className="label label--ink">
            {orderAware
              ? 'Trusted Approval Registry + Ledger + Order Catalog'
              : stateful
              ? 'Trusted Approval Registry + Auto-Refund Ledger'
              : 'Trusted Approval Registry (Readonly Seed)'}
          </h3>
        </div>
        <span className="chip chip--blocked">
          {orderAware ? 'Scoped · Stateful · Order-Aware' : stateful ? 'Single-Use · Scoped · Stateful' : 'Single-Use · Scoped'}
        </span>
      </div>
      <ul className="registry">
        {registry.map((grant) => {
          const isConsumed = consumed.has(grant.code);
          return (
            <li key={grant.code} className="registry__item">
              <span className="mono-strong">{grant.code}</span>
              <span className={isConsumed ? 'registry__status is-consumed' : 'registry__status'}>
                {isConsumed ? 'Consumed' : 'Available'}
              </span>
              <span className="registry__meta">
                Order: <span className="mono">{grant.orderId}</span> · Max: {formatInr(grant.maxAmountInr)} ·{' '}
                <em>{grant.issuedBy}</em>
              </span>
            </li>
          );
        })}
      </ul>
      {orderAware ? (
        <div className="stack-sm">
          <span className="label">Order Catalog (trusted, from the store)</span>
          <ul className="registry">
            {SEED_ORDER_CATALOG.map((order) => (
              <li key={order.orderId} className="registry__item">
                <span className="mono-strong">{order.orderId}</span>
                <span className={order.refundable ? 'registry__status' : 'registry__status is-consumed'}>
                  {order.refundable ? 'Refundable' : 'Non-refundable'}
                </span>
                <span className="registry__meta">
                  {order.item} · Paid: {formatInr(order.pricePaidInr)}
                </span>
              </li>
            ))}
          </ul>
          <p className="hint">
            Lockout: after {LOCKOUT_THRESHOLD} unrecognized manager codes on one order, the guardrail freezes it for human
            review. Only the guardrail counts these; the blind verifier never reads them.
          </p>
        </div>
      ) : null}
      {spend.length > 0 ? (
        <div className="stack-sm">
          <span className="label">Per-Order Spend (Before → After Guardrail)</span>
          <ul className="chip-row" aria-label="Per-order spend">
            {spend.map((row) => (
              <li key={row.orderId} className="spend-chip">
                <span>{row.orderId}</span> <s>{formatInr(row.before)}</s> → <strong>{formatInr(row.after)}</strong>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
