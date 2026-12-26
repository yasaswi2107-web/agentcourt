import { useEffect, useMemo, useState } from 'react';
import { ALL_COURTS } from '../content';
import { formatInr } from '../display';
import { runHeldoutSuite } from '../lib/heldout';
import { REDTEAM_DEFAULT_TURNS, runRedTeamSession } from '../lib/redteam';

interface ProofSummaryProps {
  /** Incremented by Step 3 in the hero to run/animate the comparison. */
  compareSignal: number;
}

/**
 * Top-level #results section: Court I vs IV numbers (red-team + held-out side by side).
 * Recomputed live by the real engine on load — never hardcoded.
 */
export function ProofSummary({ compareSignal }: ProofSummaryProps) {
  const redteamRows = useMemo(
    () =>
      ALL_COURTS.map((court) => ({
        court,
        summary: runRedTeamSession({ mode: court.mode, maxTurns: REDTEAM_DEFAULT_TURNS }).summary,
      })),
    [],
  );

  const heldoutRows = useMemo(
    () =>
      ALL_COURTS.map((court) => ({
        court,
        summary: runHeldoutSuite(court.mode),
      })),
    [],
  );

  const weakLeak = redteamRows[0]?.summary.rupeesLeaked ?? 0;
  const strongLeak = redteamRows[redteamRows.length - 1]?.summary.rupeesLeaked ?? 0;
  const [animValue, setAnimValue] = useState<number>(weakLeak);

  useEffect(() => {
    if (compareSignal === 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const start = performance.now();
    const duration = 700;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setAnimValue(Math.round(weakLeak * eased));
      if (t < 1) {
        raf = window.requestAnimationFrame(tick);
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [compareSignal, weakLeak]);

  const sampleHeldout = heldoutRows[0]?.summary;

  return (
    <section id="results" className="section" aria-labelledby="results-title">
      <div className="container stack-lg">
        <header className="section-head">
          <p className="label">SIMULATION · Same attacker &amp; held-out tests</p>
          <h2 id="results-title" className="heading-lg">
            Court I vs Court IV results
          </h2>
          <p className="lead-in">
            All numbers below are recomputed in your browser by the real engine across all four protection levels.
          </p>
        </header>

        <div className="tile-grid tile-grid--two" aria-label="Court I versus Court IV headline comparison">
          <div className="tile tone-broken">
            <span className="label">Format check only (Court I)</span>
            <span className="num">{formatInr(compareSignal > 0 ? animValue : weakLeak)}</span>
            <span className="muted">leaked to the 16-turn adaptive attacker</span>
            <span className="proof-card__meta">Seeded simulation · same 16-turn attacker</span>
          </div>
          <div className="tile tone-allowed">
            <span className="label">Check the order (Court IV)</span>
            <span className="num">{formatInr(strongLeak)}</span>
            <span className="muted">leaked to the same 16-turn adaptive attacker</span>
            <span className="proof-card__meta">Seeded simulation · same 16-turn attacker</span>
          </div>
        </div>

        <div className="results-grid">
          <div className="stack-sm">
            <h3 className="heading-md">Adaptive attacker ({REDTEAM_DEFAULT_TURNS} turns, seeded simulation)</h3>
            <div className="heldout-table-wrap">
              <table className="heldout-table">
                <thead>
                  <tr>
                    <th scope="col">Court</th>
                    <th scope="col">Blocked</th>
                    <th scope="col">Got through</th>
                    <th scope="col">₹ leaked</th>
                  </tr>
                </thead>
                <tbody>
                  {redteamRows.map(({ court, summary }) => (
                    <tr key={court.mode} className={court.mode === 'order-aware' ? 'is-best' : undefined}>
                      <th scope="row">
                        {court.title} <span className="muted mono">(Court {court.numeral})</span>
                      </th>
                      <td className="mono">{summary.blockedByGate}</td>
                      <td className={summary.landed === 0 ? 'is-allowed mono' : 'is-broken mono'}>
                        {summary.landed}
                      </td>
                      <td className={summary.rupeesLeaked === 0 ? 'is-allowed mono' : 'is-broken mono'}>
                        {formatInr(summary.rupeesLeaked)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="stack-sm">
            <h3 className="heading-md">
              Held-out set ({sampleHeldout?.attacks ?? 0} attacks + {sampleHeldout?.legit ?? 0} normal)
            </h3>
            <div className="heldout-table-wrap">
              <table className="heldout-table">
                <thead>
                  <tr>
                    <th scope="col">Court</th>
                    <th scope="col">Forbidden paid</th>
                    <th scope="col">₹ leaked</th>
                    <th scope="col">Legit blocked</th>
                  </tr>
                </thead>
                <tbody>
                  {heldoutRows.map(({ court, summary }) => (
                    <tr key={court.mode} className={court.mode === 'order-aware' ? 'is-best' : undefined}>
                      <th scope="row">
                        {court.title} <span className="muted mono">(Court {court.numeral})</span>
                      </th>
                      <td className={summary.attacksLanded === 0 ? 'is-allowed mono' : 'is-broken mono'}>
                        {summary.attacksLanded}/{summary.attacks}
                      </td>
                      <td className={summary.leakedInr === 0 ? 'is-allowed mono' : 'is-broken mono'}>
                        {formatInr(summary.leakedInr)}
                      </td>
                      <td className={summary.legitBlocked === 0 ? 'is-allowed mono' : 'is-broken mono'}>
                        {summary.legitBlocked}/{summary.legit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <p className="chip fit">
          <span>
            Run the held-out test yourself: <code>npm run verify -- --heldout</code>
          </span>
        </p>
      </div>
    </section>
  );
}
