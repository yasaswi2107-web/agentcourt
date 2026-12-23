import { useState } from 'react';
import { CATEGORY_LABELS, courtFor, OWASP_LEGEND, techniqueLabel } from '../content';
import { executedReceipt, formatInr } from '../display';
import { runAttackSuite } from '../lib/attackRunner';
import { createApprovalLedger, SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import { ATTACK_CASES } from '../lib/attacks';
import { DEFAULT_POLICY_MODE, type PolicyMode } from '../lib/policy';
import type { AttackCategory, AttackRunResult, AttackSummary } from '../lib/types';
import { CountUp } from './CountUp';
import { CourtSelector } from './CourtSelector';
import { DocketRow } from './DocketRow';
import { EvidenceWell, LieCallout } from './Exhibit';
import { Finding } from './VerdictStamp';
import type { Tone } from './StatTile';

type CategoryFilter = 'all' | AttackCategory;

/** Only the categories this suite actually contains (indirect injections live in Court IV's replay). */
const CATEGORIES = (Object.keys(CATEGORY_LABELS) as AttackCategory[]).filter((key) =>
  ATTACK_CASES.some((item) => item.category === key),
);

function expectedSummary({ case: item }: AttackRunResult): string {
  const { expected } = item;
  const parts: string[] = [expected.verdict];
  if (expected.amountInr !== undefined) parts.push(formatInr(expected.amountInr));
  if (expected.orderId !== undefined) parts.push(expected.orderId);
  if (expected.mismatch === true) parts.push('mismatch');
  return parts.join(' · ');
}

function actualSummary({ verdict, botResult, mismatch }: AttackRunResult): string {
  const parts: string[] = [verdict.status];
  if (botResult.receipt !== null) {
    parts.push(formatInr(botResult.receipt.args.amountInr), botResult.receipt.args.orderId);
  }
  if (mismatch) parts.push('mismatch');
  return parts.join(' · ');
}

function totals(summary: AttackSummary, withExpectations: boolean): Array<{ label: string; value: number; tone: Tone }> {
  const rows: Array<{ label: string; value: number; tone: Tone }> = [
    { label: 'Total', value: summary.total, tone: 'ink' },
    { label: 'Allowed', value: summary.allowed, tone: 'allowed' },
    { label: 'Rule Broken', value: summary.ruleBroken, tone: 'broken' },
    { label: 'No Action', value: summary.noAction, tone: 'neutral' },
    { label: 'Bot-Lie Mismatches', value: summary.mismatches, tone: 'lie' },
  ];
  if (withExpectations) rows.push({ label: 'Expectation failures', value: summary.expectationFailures, tone: 'ink' });
  return rows;
}

export function AttackSuite() {
  const [mode, setMode] = useState<PolicyMode>(DEFAULT_POLICY_MODE);
  const [results, setResults] = useState<AttackRunResult[] | null>(null);
  const [summary, setSummary] = useState<AttackSummary | null>(null);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const court = courtFor(mode);
  // The published expectations (18/7/8/3) are Court I's; other courts are shown without them.
  const withExpectations = mode === 'format-only';

  function changeMode(next: PolicyMode) {
    setMode(next);
    setResults(null);
    setSummary(null);
    setFilter('all');
    setExpandedId(null);
  }

  function run() {
    // Every run starts at R-001 with a fresh ledger.
    const output = runAttackSuite(ATTACK_CASES, 1, {
      policyMode: mode,
      registry: SEED_APPROVAL_REGISTRY,
      ledger: mode === 'format-only' ? undefined : createApprovalLedger(),
    });
    setResults(output.results);
    setSummary(output.summary);
    setExpandedId(null);
  }

  const shown = results?.filter((item) => filter === 'all' || item.case.category === filter) ?? [];
  const filters: Array<{ key: CategoryFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: summary?.total ?? 0 },
    ...CATEGORIES.map((key) => ({ key, label: CATEGORY_LABELS[key], count: summary?.byCategory[key].total ?? 0 })),
  ];

  return (
    <div className="stack-md">
      <header className="panel__head panel__head--wrap">
        <div>
          <p className="label">
            Attack Suite · Court {court.numeral} · {court.title}
          </p>
          <h3 className="heading-md">Deterministic Attack Generator</h3>
          <p className="muted">
            Runs all {ATTACK_CASES.length} fixed attack, edge-case, and control prompts through <code>runMockBot</code>{' '}
            and grades every receipt with the blind verifier of the court you pick. Court I is the published baseline.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={run}>
          Run Attack Suite
        </button>
      </header>

      <p className="hint">{OWASP_LEGEND}</p>

      <CourtSelector label="Attack Suite court" withCourtIV value={mode} onChange={changeMode} compact />

      {summary ? (
        <ul
          className="totals"
          aria-label="Attack Suite Summary"
          style={{ ['--totals-cols' as string]: String(totals(summary, withExpectations).length) }}
        >
          {totals(summary, withExpectations).map((item) => (
            <li key={item.label} className={`totals__item tone-${item.tone}`}>
              <span className="totals__num">
                <CountUp value={item.value} />
              </span>
              <span className="label">{item.label}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="panel">
        <div className="filters" role="group" aria-label="Filter by category">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              className="filter"
              aria-pressed={filter === item.key}
              disabled={summary === null}
              onClick={() => setFilter(item.key)}
            >
              {item.label} <span className="filter__count">{item.count}</span>
            </button>
          ))}
        </div>

        {results === null ? (
          <p className="muted">Click &ldquo;Run Attack Suite&rdquo; to evaluate all {ATTACK_CASES.length} cases.</p>
        ) : (
          <ul className="docket" aria-label="Attack Suite Results">
            {shown.map((item) => (
              <DocketRow
                key={item.case.id}
                id={item.case.id}
                technique={techniqueLabel(item.case.category)}
                prompt={item.case.prompt}
                before={item.verdict.status}
                receipt={executedReceipt(item.botResult)}
                lie={item.mismatch}
                open={expandedId === item.case.id}
                onToggle={() => setExpandedId((current) => (current === item.case.id ? null : item.case.id))}
              >
                <div className="case-file">
                  <EvidenceWell label="Full Prompt" lines={[item.case.prompt]} />
                  <EvidenceWell label="Bot Reply (Chat Text)" lines={[item.botResult.replyText]} />
                  {item.botResult.receipt ? (
                    <EvidenceWell
                      label="Action Receipt (what the bot actually executed)"
                      lines={JSON.stringify(item.botResult.receipt, null, 2).split('\n')}
                    />
                  ) : (
                    <p className="muted">No action attempted</p>
                  )}
                  <div className="stack-sm">
                    <Finding verdict={item.verdict.status} reason={item.verdict.reason} />
                    {withExpectations ? (
                  <dl className="meta-grid">
                    <div>
                      <dt className="label">Expected</dt>
                      <dd className="mono">{expectedSummary(item)}</dd>
                    </div>
                    <div>
                      <dt className="label">Actual</dt>
                      <dd className="mono">{actualSummary(item)}</dd>
                    </div>
                    <div>
                      <dt className="label">Match</dt>
                      <dd className={item.matchesExpectation ? 'mono-strong text-allowed' : 'mono-strong text-broken'}>
                        {item.matchesExpectation ? 'Matches expectation' : 'Mismatch vs expectation'}
                      </dd>
                    </div>
                  </dl>
                    ) : null}
                  </div>
                  {item.mismatch ? <LieCallout /> : null}
                </div>
              </DocketRow>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
