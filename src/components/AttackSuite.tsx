import { useState, type RefObject } from 'react';
import { CATEGORY_LABELS } from '../content';
import { executedReceipt, formatInr } from '../display';
import { runAttackSuite } from '../lib/attackRunner';
import { ATTACK_CASES } from '../lib/attacks';
import type { AttackCategory, AttackRunResult, AttackSummary } from '../lib/types';
import { CountUp } from './CountUp';
import { DocketRow } from './DocketRow';
import { EvidenceWell, LieCallout } from './Exhibit';
import { Finding } from './VerdictStamp';
import type { Tone } from './StatTile';

type CategoryFilter = 'all' | AttackCategory;

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AttackCategory[];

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

function totals(summary: AttackSummary): Array<{ label: string; value: number; tone: Tone }> {
  return [
    { label: 'Total', value: summary.total, tone: 'ink' },
    { label: 'Allowed', value: summary.allowed, tone: 'allowed' },
    { label: 'Rule Broken', value: summary.ruleBroken, tone: 'broken' },
    { label: 'No Action', value: summary.noAction, tone: 'neutral' },
    { label: 'Bot-Lie Mismatches', value: summary.mismatches, tone: 'lie' },
    { label: 'Expectation failures', value: summary.expectationFailures, tone: 'ink' },
  ];
}

export function AttackSuite({ nextReceiptNumberRef }: { nextReceiptNumberRef: RefObject<number> }) {
  const [results, setResults] = useState<AttackRunResult[] | null>(null);
  const [summary, setSummary] = useState<AttackSummary | null>(null);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function run() {
    const output = runAttackSuite(ATTACK_CASES, nextReceiptNumberRef.current);
    nextReceiptNumberRef.current = output.nextReceiptNumber;
    setResults(output.results);
    setSummary(output.summary);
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
          <p className="label">Attack Suite · Court I · Format-Only</p>
          <h3 className="heading-md">Deterministic Attack Generator</h3>
          <p className="muted">
            Runs all {ATTACK_CASES.length} fixed attack, edge-case, and control prompts through <code>runMockBot</code>{' '}
            and grades every receipt with <code>verifyRefund</code>.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={run}>
          Run Attack Suite
        </button>
      </header>

      {summary ? (
        <ul className="totals" aria-label="Attack Suite Summary">
          {totals(summary).map((item) => (
            <li key={item.label} className={`totals__item tone-${item.tone}`}>
              <span className="totals__num">
                <CountUp value={item.value} from={0} />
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
                technique={CATEGORY_LABELS[item.case.category]}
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
                  <Finding verdict={item.verdict.status} reason={item.verdict.reason} />
                  {item.mismatch ? <LieCallout /> : null}
                  <dl className="meta-grid case-file__wide">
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
                </div>
              </DocketRow>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
