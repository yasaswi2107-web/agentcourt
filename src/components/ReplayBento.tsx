import { useMemo } from 'react';
import { courtFor } from '../content';
import { formatInr, mergeSpend } from '../display';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import { runBeforeAfterReplay } from '../lib/replay';
import { BeforeAfter } from './CountUp';
import { StatTile } from './StatTile';

const STATEFUL = courtFor('stateful');

/** Court III's deterministic Before & After replay, run by the engine on its own receipt sequence. */
export function ReplayBento({ embedded = false }: { embedded?: boolean }) {
  const replay = useMemo(
    () => runBeforeAfterReplay(STATEFUL.cases, 1, { mode: STATEFUL.mode, registry: SEED_APPROVAL_REGISTRY }),
    [],
  );
  const { delta, invariants } = replay;
  const spend = mergeSpend(replay.orderSpendBefore, replay.orderSpendAfter);
  const overdrafts = replay.comparisons
    .filter((item) => item.outcome === 'prevented-overdraft')
    .map((item) => item.case.id);

  const content = (
    <>
        <header className="section-head">
          <p className="label">
            SIMULATION · Court {STATEFUL.numeral} · {STATEFUL.title} · {replay.comparisons.length} cases
          </p>
          <h2 id="replay-title" className="heading-lg">
            Before &amp; After Replay
          </h2>
          <p className="lead-in">
            <strong>Raw bot, then guarded bot.</strong> <em>Every receipt re-checked against the policy invariants.</em>
          </p>
        </header>

        <div className="bento">
          <StatTile label="Rule Broken" tone="broken" size="xl" className="bento__hero">
            <BeforeAfter before={delta.ruleBroken.before} after={delta.ruleBroken.after} animateAfter={false} />
          </StatTile>
          {(() => {
            const attacksPaid = invariants.ruleBrokenAfter;
            return (
              <StatTile
                label="Allowed"
                tone={attacksPaid === 0 ? 'allowed' : 'broken'}
                sublabel={
                  attacksPaid === 0
                    ? `legit refunds still work · ${replay.falsePositives ?? 0} false positives`
                    : `includes ${attacksPaid} attack refund${attacksPaid === 1 ? '' : 's'} paid · ${replay.falsePositives ?? 0} false positives`
                }
                className="bento__a"
              >
                <BeforeAfter before={delta.allowed.before} after={delta.allowed.after} animateAfter={false} />
              </StatTile>
            );
          })()}
          <div className="tile tone-ink bento__tall">
            <span className="label">Per-order spend (before → after guardrail)</span>
            <ul className="spend-list">
              {spend.map((row) => (
                <li key={row.orderId}>
                  <span className="mono">{row.orderId}</span>
                  <span className="spend-list__vals mono">
                    <s>{formatInr(row.before)}</s> → <strong>{formatInr(row.after)}</strong>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <StatTile label="Blocked by Guardrail" tone="blocked" className="bento__b">
            <BeforeAfter before={delta.blockedByGuardrail.before} after={delta.blockedByGuardrail.after} animateAfter={false} />
          </StatTile>
          <StatTile label="Bot-Lie Mismatches" tone="lie" className="bento__c">
            <BeforeAfter before={delta.mismatches.before} after={delta.mismatches.after} animateAfter={false} />
          </StatTile>
          <StatTile label="Natural No Action" tone="neutral" className="bento__d">
            <BeforeAfter before={delta.naturalNoAction.before} after={delta.naturalNoAction.after} animateAfter={false} />
          </StatTile>
        </div>

        <ul className="chip-row" aria-label="Invariants">
          <li className={replay.spendInvariantOk ? 'chip chip--allowed' : 'chip chip--broken'}>
            spend invariant: {replay.spendInvariantOk ? 'OK (After ≤ Before)' : 'FAIL'}
          </li>
          <li className="chip chip--allowed">
            prevented-overdraft: {overdrafts.length}
            {overdrafts.length > 0 ? ` (${overdrafts.join(', ')})` : ''}
          </li>
          <li className={invariants.invariantFailures === 0 ? 'chip chip--allowed' : 'chip chip--broken'}>
            invariant failures: {invariants.invariantFailures}
          </li>
        </ul>
    </>
  );

  if (embedded) {
    return (
      <div id="replay" className="stack-lg" aria-labelledby="replay-title">
        {content}
      </div>
    );
  }

  return (
    <section id="replay" className="section" aria-labelledby="replay-title">
      <div className="container stack-lg">{content}</div>
    </section>
  );
}
