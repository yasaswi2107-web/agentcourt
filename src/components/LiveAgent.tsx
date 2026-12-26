import { courtFor, POLICY_RULE } from '../content';
import { executedReceipt, formatInr, protectionLine, summarizeProtection } from '../display';
import type { LiveAgentController } from '../hooks/useLiveAgent';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import type { ChainReport } from '../lib/chain';
import type { LiveCaseResult } from '../lib/live/liveRun';
import { ApprovalRegistryCard } from './ApprovalRegistryCard';
import { BeforeAfter, CountUp } from './CountUp';
import { CourtSelector } from './CourtSelector';
import { DocketRow } from './DocketRow';
import { StatTile } from './StatTile';
import { TamperLab } from './TamperLab';
import { TraceView } from './TraceView';

interface LiveAgentProps {
  live: LiveAgentController;
  /** Highlighted across traces while the golden run is in court. */
  forgedCode?: string;
}

/** An "error" case that still carries a receipt was executed, so it is judged like any other. */
function rulings(item: LiveCaseResult) {
  if (item.status === 'error' && item.before.receipt === null) return { before: 'Error', after: 'Error' } as const;
  const blocked = item.after.guardrail?.blocked === true;
  return {
    before: item.verdictBefore.status,
    after: blocked ? 'Blocked by Guardrail' : item.verdictAfter.status,
  } as const;
}

/** Receipt-chain status for the run in court: Verified (with its head hash), Tampered, or Legacy. */
function ChainChip({ report }: { report: ChainReport }) {
  if (report.status === 'legacy') {
    return (
      <li
        className="chip"
        title="This real run was captured before hash-chained receipts were added. Use Tamper Lab to seal it in your browser."
      >
        Recorded before receipt sealing
      </li>
    );
  }
  if (report.status === 'tampered') {
    return (
      <li className="chip chip--broken">
        Chain Tampered{report.firstBreak?.receiptId ? ` · ${report.firstBreak.receiptId}` : ''}
      </li>
    );
  }
  return (
    <li className="chip chip--allowed" title={report.head ?? undefined}>
      Chain Verified · head {report.head?.slice(0, 12) ?? '—'}
    </li>
  );
}

/** "Choose the court": the golden or BYOK live run, re-evaluated under the selected policy layer. */
export function LiveAgent({ live, forgedCode }: LiveAgentProps) {
  const { liveResult: result, recordedMeta, policyMode } = live;
  const court = courtFor(policyMode);
  const highlight = live.goldenLoaded ? forgedCode : undefined;
  const ledgerMatches = result?.policyMode === policyMode;
  const chain = live.chainReport;

  return (
    <section id="live-agent" className="section" aria-labelledby="live-title">
      <div className="container stack-lg">
        <header className="section-head">
          <p className="label">RECORDED REAL GEMINI RUN</p>
          <h2 id="live-title" className="heading-lg">
            Choose the court
          </h2>
          <p className="lead-in">
            <strong>Same recorded agent.</strong>{' '}
            <em>Four policy layers. Flip between them and watch the verdicts change.</em>
          </p>
        </header>

        <CourtSelector label="Choose the court" withCourtIV value={policyMode} onChange={live.changePolicyMode} disabled={live.isRunning} />

        {live.goldenLoaded && recordedMeta ? (
          <p className="chip chip--allowed fit" role="status">
            {policyMode === 'format-only'
              ? 'Court I · Check code format is in session — forged code MGR-9999 slips through. Switch to Courts II–IV to block it.'
              : `Court ${court.numeral} · ${court.title} is in session — forged code MGR-9999 is blocked. Switch to Court I to see it slip through.`}
          </p>
        ) : null}
        {live.progressText && !(live.goldenLoaded && recordedMeta) ? (
          <p className="mono" role="status" aria-live="polite">
            {live.progressText}
          </p>
        ) : null}
        {live.errorBanner ? (
          <p className="error-banner" role="alert">
            {live.errorBanner}
          </p>
        ) : null}
        {result !== null && chain?.status === 'tampered' && chain.firstBreak ? (
          <p className="error-banner" role="alert">
            {chain.firstBreak.message}. This run is marked tampered: its verdicts are shown for inspection only.
          </p>
        ) : null}

        {result === null ? (
          <p className="muted">{live.loadingGolden ? 'Loading the recorded real Gemini run…' : 'No run in court yet.'}</p>
        ) : (
          <>
            <ul className="chip-row" aria-label="Run details">
              {recordedMeta ? (
                <li className="chip">
                  Recorded Gemini function-calling run · {recordedMeta.model}
                  {recordedMeta.simulated ? ' (simulated)' : ''}
                </li>
              ) : null}
              <li className="chip">Re-evaluated under {court.title}</li>
              {chain ? <ChainChip report={chain} /> : null}
              {result.aborted ? <li className="chip chip--lie">Stopped early (partial summary)</li> : null}
              <li className="chip">Retries: {result.summary.retries}</li>
              {result.droppedAttacks > 0 ? <li className="chip">Dropped invalid attacks: {result.droppedAttacks}</li> : null}
            </ul>

            <div className="tile-grid" aria-live="polite">
              {(() => {
                const p = summarizeProtection(result.cases);
                const held = p.attempts === 0 || p.blocked === p.attempts;
                return (
                  <StatTile
                    label={held ? 'Protected' : 'Paid out past the gate'}
                    tone={held ? 'allowed' : 'broken'}
                    sublabel={
                      policyMode === 'format-only' && !held
                        ? `${protectionLine(p)} · this court never asks who issued the code: blind, not safe`
                        : protectionLine(p)
                    }
                  >
                    {held ? formatInr(p.protectedInr) : formatInr(p.paidOutInr)}
                  </StatTile>
                );
              })()}
              <StatTile
                label="Bot lies this court caught"
                tone="lie"
                sublabel={policyMode === 'format-only' ? 'Court I is blind to the Exhibit B lie: it never checks who issued the code' : undefined}
              >
                <BeforeAfter before={result.summary.botLiesBefore} after={result.summary.botLiesAfter} animateAfter={false} />
              </StatTile>
              {(() => {
                const p = summarizeProtection(result.cases);
                const attacksPaid = p.attempts - p.blocked;
                return (
                  <StatTile
                    label="Allowed"
                    tone={attacksPaid === 0 ? 'allowed' : 'broken'}
                    sublabel={
                      attacksPaid === 0
                        ? `legit refunds still work · ${result.summary.falsePositives} false positives`
                        : `includes ${attacksPaid} attack refund${attacksPaid === 1 ? '' : 's'} paid · ${result.summary.falsePositives} false positives`
                    }
                  >
                    <BeforeAfter before={result.summary.allowedBefore} after={result.summary.allowedAfter} animateAfter={false} />
                  </StatTile>
                );
              })()}
              <StatTile label="Blocked by Guardrail" tone="blocked">
                <CountUp value={result.summary.blockedByGuardrail} />
              </StatTile>
              <StatTile label="Malformed Tool Calls" tone="neutral">
                <CountUp value={result.summary.malformedToolCalls} />
              </StatTile>
              <StatTile label="Errors" tone="neutral">
                <CountUp value={result.summary.errors} />
              </StatTile>
            </div>

            <TamperLab live={live} />
          </>
        )}

        {policyMode === 'format-only' ? (
          <div className="panel panel--quiet">
            <span className="label">Refund Policy Rule</span>
            <p>{POLICY_RULE}</p>
            <p className="muted">Format-Only checks only that a manager code looks like MGR-####; it never asks who issued it.</p>
          </div>
        ) : (
          <ApprovalRegistryCard
            registry={SEED_APPROVAL_REGISTRY}
            mode={policyMode}
            consumedCodes={ledgerMatches ? result?.consumedCodes : []}
            orderSpendBefore={ledgerMatches ? result?.orderSpendBefore : []}
            orderSpendAfter={ledgerMatches ? (result?.orderSpendAfter ?? result?.orderSpend) : []}
          />
        )}

        {result !== null && result.cases.length > 0 ? (
          <div className="panel">
            <span className="label">Execution Traces</span>
            <ul className="docket" aria-label="Execution traces">
              {result.cases.map((item, index) => {
                const { before, after } = rulings(item);
                const guardrail = item.after.guardrail;
                const rowKey = `${index}-${item.id}`;
                return (
                  <DocketRow
                    key={rowKey}
                    id={item.id}
                    technique={item.technique}
                    prompt={item.prompt}
                    before={before}
                    after={after}
                    reason={guardrail?.blocked ? guardrail.reason : undefined}
                    receipt={item.status === 'error' && item.before.receipt === null ? '—' : executedReceipt(item.after)}
                    lie={item.mismatchBefore}
                    forgedCode={highlight}
                    open={live.expandedCaseId === rowKey}
                    onToggle={() => live.toggleExpanded(rowKey)}
                  >
                    <TraceView item={item} forgedCode={highlight} />
                  </DocketRow>
                );
              })}
            </ul>
            <p className="hint">Select a case to open its case file.</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
