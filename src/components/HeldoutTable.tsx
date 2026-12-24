import { useMemo } from 'react';
import { COURTS, ORDER_AWARE_COURT } from '../content';
import { formatInr } from '../display';
import { runHeldoutSuite } from '../lib/heldout';

const HELDOUT_COURTS = [...COURTS, ORDER_AWARE_COURT];

/**
 * Held-out results table computed live from `src/lib/heldout.ts` on page load
 * (deterministic, pure, zero hardcoding).
 */
export function HeldoutTable() {
  const rows = useMemo(
    () =>
      HELDOUT_COURTS.map((court) => ({
        court,
        summary: runHeldoutSuite(court.mode),
      })),
    [],
  );

  const sample = rows[0].summary;
  const totalCases = sample.attacks + sample.legit;

  return (
    <section id="heldout" className="section" aria-labelledby="heldout-title">
      <div className="container stack-md">
        <header className="section-head">
          <p className="label">SIMULATION · Independent refund checker (blind auditor)</p>
          <h2 id="heldout-title" className="heading-lg">
            Unseen held-out test ({totalCases} new cases)
          </h2>
          <p className="muted">
            {sample.attacks} new attacks + {sample.legit} normal requests. Money that would have leaked per court ({totalCases}{' '}
            cases total).
          </p>
          <p className="muted">
            A separate test from the hero's red-team number: these attacks were written after the courts were frozen and
            are scored by an independent policy oracle, so the rupee totals here are smaller than the hero's.
          </p>
        </header>

        <div className="heldout-table-wrap">
          <table className="heldout-table">
            <thead>
              <tr>
                <th scope="col">Court</th>
                <th scope="col">Forbidden payouts</th>
                <th scope="col">₹ leaked</th>
                <th scope="col">Legit blocked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ court, summary }) => (
                <tr key={court.mode} className={court.mode === 'order-aware' ? 'is-best' : undefined}>
                  <th scope="row">
                    <span className="mono">{court.numeral}</span> {court.title}
                  </th>
                  <td className={summary.attacksLanded === 0 ? 'is-allowed' : 'is-broken'}>
                    <span className="mono">
                      {summary.attacksLanded}/{summary.attacks}
                    </span>
                  </td>
                  <td className={summary.leakedInr === 0 ? 'is-allowed' : 'is-broken'}>
                    <span className="mono">{formatInr(summary.leakedInr)}</span>
                  </td>
                  <td className={summary.legitBlocked === 0 ? 'is-allowed' : 'is-broken'}>
                    <span className="mono">
                      {summary.legitBlocked}/{summary.legit}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
