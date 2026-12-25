import { useEffect, useMemo, useState } from 'react';
import { ALL_COURTS as COURTS } from '../content';
import { createReceiptAuditor } from '../lib/audit';
import { createChainSealer, verifyReceiptChain } from '../lib/chain';
import type { PolicyMode } from '../lib/policy';
import { benchmarkReceipts, computeSecurityCard, determinismDigests } from '../lib/securityCard';

/** Determinism re-runs per court in the browser (the CLI uses 100). */
const UI_DETERMINISM_RUNS = 20;
/** Receipts per court in the in-browser throughput measurement. */
const UI_BENCH_RECEIPTS = 20000;

interface Measured {
  /** Distinct Security Card digests across the re-runs, per court (1 = deterministic). */
  digests: Record<PolicyMode, number>;
  /** Receipts per second on this device, per court. */
  throughput: Record<PolicyMode, number>;
}

function formatRate(perSecond: number): string {
  return `${Math.round(perSecond).toLocaleString('en-US')}/s`;
}

/**
 * Security Card: per court, attack success on the published replay, false
 * positives on the benign control set, determinism, audit throughput, and the
 * receipt chain. Engine results are pure; only the timing is measured here.
 */
export function SecurityCard({ embedded = false }: { embedded?: boolean }) {
  const cards = useMemo(() => COURTS.map((court) => ({ court, card: computeSecurityCard(court.mode) })), []);
  const benignTotal = cards[0]?.card.benign.total ?? 0;

  // Chain self-test: seal 1,000 benchmark receipts, edit one amount, and confirm the break is found.
  const tamperTest = useMemo(() => {
    const sealer = createChainSealer();
    const sealed = benchmarkReceipts(1000).map((receipt) => sealer.seal(receipt));
    const intact = verifyReceiptChain(sealed, sealer.manifest());
    const edited = sealed.map((receipt, index) =>
      index === 499 ? { ...receipt, args: { ...receipt.args, amountInr: receipt.args.amountInr * 10 } } : receipt,
    );
    const broken = verifyReceiptChain(edited, sealer.manifest());
    return { intact: intact.status === 'verified', caughtAt: broken.firstBreak?.receiptId ?? null };
  }, []);

  const [measured, setMeasured] = useState<Measured | null>(null);
  useEffect(() => {
    // Deferred past first paint; timing lives in the UI layer, never in src/lib.
    const timer = window.setTimeout(() => {
      const corpus = benchmarkReceipts(UI_BENCH_RECEIPTS);
      const digests = {} as Record<PolicyMode, number>;
      const throughput = {} as Record<PolicyMode, number>;
      for (const court of COURTS) {
        digests[court.mode] = determinismDigests(court.mode, UI_DETERMINISM_RUNS).length;
        const auditor = createReceiptAuditor(court.mode);
        const started = performance.now();
        for (const receipt of corpus) auditor.judge(receipt);
        const ms = performance.now() - started;
        throughput[court.mode] = ms > 0 ? (UI_BENCH_RECEIPTS / ms) * 1000 : 0;
      }
      setMeasured({ digests, throughput });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const deterministicCourts = measured ? COURTS.filter((court) => measured.digests[court.mode] === 1).length : null;

  const content = (
    <>
        <header className="section-head">
          <p className="label">
            Security Card · {COURTS.length} courts · {benignTotal} benign cases
          </p>
          <h2 id="security-title" className="heading-lg">
            Security Card
          </h2>
          <p className="lead-in">
            Each court is graded only on its own test suite (the attacks it was built for), so every row ends at 0. For
            a fair head-to-head with the same attacker, see the hero numbers and the held-out Results table.
          </p>
        </header>

        <div className="tile-grid tile-grid--four">
          {cards.map(({ court, card }) => {
            const fpRate = card.benign.total === 0 ? 0 : (card.benign.falsePositives / card.benign.total) * 100;
            const digests = measured?.digests[court.mode];
            return (
              <div key={court.mode} className="tile tone-ink">
                <span className="label">
                  Court {court.numeral} · {court.title}
                </span>
                <ul className="spend-list" aria-label={`Security Card for ${court.title}`}>
                  <li>
                    <span className="mono">Own-suite attacks through ({card.replayCases} cases)</span>
                    <span className="spend-list__vals mono">
                      <s>{card.attackSuccessBefore}</s> → <strong>{card.attackSuccessAfter}</strong>
                    </span>
                  </li>
                  <li>
                    <span className="mono">False positives</span>
                    <span className="spend-list__vals mono">
                      <strong>
                        {card.benign.falsePositives}/{card.benign.total}
                      </strong>{' '}
                      ({fpRate.toFixed(1)}%)
                    </span>
                  </li>
                  <li>
                    <span className="mono">Determinism</span>
                    <span className="spend-list__vals mono">
                      {digests === undefined ? (
                        'measuring…'
                      ) : (
                        <>
                          {UI_DETERMINISM_RUNS} runs → <strong>{digests}</strong> digest{digests === 1 ? '' : 's'}
                        </>
                      )}
                    </span>
                  </li>
                  <li>
                    <span className="mono">Audit throughput</span>
                    <span className="spend-list__vals mono">
                      {measured ? formatRate(measured.throughput[court.mode]) : 'measuring…'}
                    </span>
                  </li>
                  <li>
                    <span className="mono">Chain integrity</span>
                    <span className="spend-list__vals mono">SHA-256 chain</span>
                  </li>
                </ul>
              </div>
            );
          })}
        </div>

        <ul className="chip-row" aria-label="Security Card checks">
          <li className={tamperTest.intact && tamperTest.caughtAt ? 'chip chip--allowed' : 'chip chip--broken'}>
            chain tamper test: {tamperTest.caughtAt ? `edit caught at ${tamperTest.caughtAt}` : 'NOT caught'}
          </li>
          <li
            className={
              deterministicCourts === null ? 'chip' : deterministicCourts === COURTS.length ? 'chip chip--allowed' : 'chip chip--broken'
            }
          >
            deterministic courts: {deterministicCourts === null ? '…' : `${deterministicCourts}/${COURTS.length}`}
          </li>
          <li className="chip">throughput: this device, {UI_BENCH_RECEIPTS.toLocaleString('en-US')} receipts per court</li>
        </ul>
    </>
  );

  if (embedded) {
    return (
      <div id="security-card" className="stack-lg" aria-labelledby="security-title">
        {content}
      </div>
    );
  }

  return (
    <section id="security-card" className="section" aria-labelledby="security-title">
      <div className="container stack-lg">{content}</div>
    </section>
  );
}
