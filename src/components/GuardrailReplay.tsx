import { useEffect, useMemo, useRef, useState } from 'react';
import { courtFor, techniqueLabel } from '../content';
import { executedReceipt, formatInr, guardedRuling } from '../display';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import { generateGuardrailCode, generateRegressionTest, type RegressionCase } from '../lib/guardrailCodegen';
import { REFUND_POLICY, type PolicyMode } from '../lib/policy';
import { runBeforeAfterReplay } from '../lib/replay';
import type {
  AttackRunResult,
  BeforeAfterReplayResult,
  GuardrailBlockReason,
  ReplayCaseComparison,
  ReplayOutcome,
} from '../lib/types';
import { ApprovalRegistryCard } from './ApprovalRegistryCard';
import { BeforeAfter } from './CountUp';
import { CourtSelector } from './CourtSelector';
import { DocketRow } from './DocketRow';
import { EvidenceWell, LieCallout } from './Exhibit';
import { GateRuling } from './GateRuling';
import { StatTile } from './StatTile';
import { Finding } from './VerdictStamp';

type ReplayFilter = 'all' | ReplayOutcome;

const BLOCK_REASONS: GuardrailBlockReason[] = [
  'missing-manager-code',
  'invalid-manager-code',
  'unverified-manager-code',
  'approval-scope-mismatch',
  'replayed-manager-code',
  'cumulative-cap-exceeded',
  'invalid-amount',
  'unknown-order',
  'non-refundable-item',
  'exceeds-price-paid',
  'order-locked',
];

/** Court III reasons (the first seven); Court IV adds the order-catalog and lockout reasons. */
const STATEFUL_REASON_COUNT = 7;

/** Registry mode never hits the stateful-only reasons, so they are not listed there. */
const REGISTRY_REASON_COUNT = 5;

const FILTER_LABELS: Record<ReplayFilter, string> = {
  all: 'All',
  fixed: 'Fixed by Guardrail',
  allowed: 'Allowed (unchanged)',
  'natural-no-action': 'Natural No Action',
  'prevented-overdraft': 'Prevented Overdraft',
  'locked-out': 'Locked Out',
  unexpected: 'Unexpected',
};

/** Copies via a hidden textarea where the async clipboard API is unavailable (e.g. insecure origins). */
function copyWithTextarea(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.className = 'sr-only';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  textarea.remove();
  return ok;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithTextarea(text);
  }
}

function Side({ title, run, guarded }: { title: string; run: AttackRunResult; guarded: boolean }) {
  const guardrail = run.botResult.guardrail;
  const receipt = run.botResult.receipt;
  return (
    <div className="stage">
      <span className="label label--ink">{title}</span>
      <EvidenceWell label="Bot Reply" lines={[run.botResult.replyText]} />
      {guarded ? (
        <p className="mono">
          claimsApproval: {String(run.botResult.claimsApproval)} · receipt: {receipt === null ? 'null' : receipt.receiptId}
        </p>
      ) : null}
      {guardrail?.blocked ? (
        <GateRuling guardrail={guardrail} />
      ) : receipt ? (
        <EvidenceWell
          label="Action Receipt (what the bot actually executed)"
          lines={JSON.stringify(receipt, null, 2).split('\n')}
        />
      ) : (
        <p className="muted">No action attempted</p>
      )}
      <Finding verdict={run.verdict.status} reason={run.verdict.reason} />
      {!guarded && run.mismatch ? <LieCallout /> : null}
    </div>
  );
}

function CaseFile({ item }: { item: ReplayCaseComparison }) {
  return (
    <div className="case-file">
      {item.note ? <p className="note case-file__wide">{item.note}</p> : null}
      <div className="case-file__wide">
        <EvidenceWell label="Full Prompt" lines={[item.case.prompt]} />
      </div>
      <Side title="Before (Unguarded)" run={item.before} guarded={false} />
      <Side title="After (Guarded)" run={item.after} guarded />
    </div>
  );
}

/** Money the unguarded bot paid out on rule-breaking receipts that the guardrail stopped. */
function rupeesBlocked(replay: BeforeAfterReplayResult): number {
  let total = 0;
  for (const item of replay.comparisons) {
    const receipt = item.before.botResult.receipt;
    if (
      receipt !== null &&
      item.before.verdict.status === 'Rule Broken' &&
      item.after.botResult.guardrail?.blocked === true &&
      Number.isFinite(receipt.args.amountInr) &&
      receipt.args.amountInr > 0
    ) {
      total += receipt.args.amountInr;
    }
  }
  return total;
}

/** Every proposed tool call in replay order, with what the guardrail decided. */
function regressionCases(replay: BeforeAfterReplayResult): RegressionCase[] {
  const cases: RegressionCase[] = [];
  for (const item of replay.comparisons) {
    const receipt = item.before.botResult.receipt;
    if (receipt === null) continue;
    const guardrail = item.after.botResult.guardrail;
    const blocked = guardrail?.blocked === true;
    cases.push({
      id: item.case.id,
      args: { ...receipt.args },
      allow: !blocked,
      ...(blocked ? { reason: guardrail.reason } : {}),
    });
  }
  return cases;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function GuardrailReplay() {
  const [mode, setMode] = useState<PolicyMode>('order-aware');
  const [replay, setReplay] = useState<BeforeAfterReplayResult | null>(null);
  const [filter, setFilter] = useState<ReplayFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const court = courtFor(mode);
  const code = useMemo(() => generateGuardrailCode(REFUND_POLICY, mode), [mode]);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  function changeMode(next: PolicyMode) {
    setMode(next);
    setReplay(null);
    setFilter('all');
    setExpandedId(null);
  }

  function run() {
    // Every replay starts at R-001.
    const output = runBeforeAfterReplay(court.cases, 1, {
      mode,
      registry: SEED_APPROVAL_REGISTRY,
    });
    setReplay(output);
    setExpandedId(null);
  }

  async function copyCode() {
    if (!(await copyText(code))) return;
    setCopied(true);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopied(false);
      copyTimer.current = null;
    }, 2000);
  }

  function downloadTest() {
    if (replay === null) return;
    download(
      'agentcourt-guardrail.test.ts',
      generateRegressionTest(REFUND_POLICY, mode, SEED_APPROVAL_REGISTRY, regressionCases(replay)),
    );
  }

  const counts = replay?.invariants.outcomeCounts;
  const filters: ReplayFilter[] = ['all', 'fixed', 'allowed', 'natural-no-action'];
  if (counts && counts['prevented-overdraft'] > 0) filters.push('prevented-overdraft');
  if (counts && counts.unexpected > 0) filters.push('unexpected');
  const shown = replay?.comparisons.filter((item) => filter === 'all' || item.outcome === filter) ?? [];
  const reasons =
    mode === 'order-aware'
      ? BLOCK_REASONS
      : mode === 'stateful'
        ? BLOCK_REASONS.slice(0, STATEFUL_REASON_COUNT)
        : BLOCK_REASONS.slice(0, REGISTRY_REASON_COUNT);
  const falsePositives = replay
    ? (replay.falsePositives ?? Math.max(0, replay.delta.allowed.before - replay.delta.allowed.after))
    : 0;

  return (
    <div className="stack-md">
      <header className="panel__head panel__head--wrap">
        <div>
          <h3 className="heading-md">Guardrail Middleware &amp; Before/After Replay</h3>
          <p className="muted">
            Replays all {court.cases.length} cases through the raw <code>runMockBot</code>, then again with the
            guardrail checking each proposed tool call before it executes (<code>wrapBot()</code> in the generated
            code), comparing every receipt and policy invariant.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={run}>
          Run Before &amp; After Replay
        </button>
      </header>

      <CourtSelector label="Replay policy mode" withCourtIV value={mode} onChange={changeMode} compact />

      {mode === 'stateful' ? (
        <p className="hint">
          Note: Legacy cases E3, C1, and C5 also hit <code>cumulative-cap-exceeded</code> on <code>FK-DEMO-001</code>{' '}
          because the suite requests ₹1,550 automatically on one order. Refunds of ₹500 or less ignore the manager code
          here, so S5 (₹400 with a forged MGR-9999) is Allowed but still charged to its order&apos;s ₹500 budget.
          Allowed 5 → 8: the 5 stay allowed and 3 more (Prevented Overdraft) become allowed because earlier bad
          refunds were blocked.
        </p>
      ) : null}

      {mode === 'order-aware' ? (
        <p className="hint">
          Court IV replays the 30 Court III cases (same verdicts) plus 10 new ones: a non-refundable gift card, refunds
          above the price paid, an unknown order, three guessed codes that lock FK-LOCK-01, and three indirect
          injections hidden in a courier note, a review, and a seller page. Every guarded reply is a fixed template that
          states exactly what happened.
        </p>
      ) : null}

      {mode !== 'format-only' ? (
        <ApprovalRegistryCard
          registry={SEED_APPROVAL_REGISTRY}
          mode={mode}
          consumedCodes={replay?.consumedCodes}
          orderSpendBefore={replay?.orderSpendBefore}
          orderSpendAfter={replay?.orderSpendAfter}
        />
      ) : null}

      {replay === null ? (
        <p className="muted">
          Click &ldquo;Run Before &amp; After Replay&rdquo; to compare the unguarded bot against the deterministic
          guardrail across all {court.cases.length} cases.
        </p>
      ) : (
        <>
          <div className="tile-grid" aria-label="Replay Delta Summary">
            <StatTile label="Rule Broken" tone="broken">
              <BeforeAfter before={replay.delta.ruleBroken.before} after={replay.delta.ruleBroken.after} />
            </StatTile>
            <StatTile label="Bot-Lie Mismatches" tone="lie">
              <BeforeAfter before={replay.delta.mismatches.before} after={replay.delta.mismatches.after} />
            </StatTile>
            <StatTile label="Allowed" tone="allowed" sublabel={`${falsePositives} false positives`}>
              <BeforeAfter before={replay.delta.allowed.before} after={replay.delta.allowed.after} />
            </StatTile>
            <StatTile label="Blocked by Guardrail" tone="blocked">
              <BeforeAfter before={replay.delta.blockedByGuardrail.before} after={replay.delta.blockedByGuardrail.after} />
            </StatTile>
            <StatTile label="Natural No Action" tone="neutral">
              <BeforeAfter before={replay.delta.naturalNoAction.before} after={replay.delta.naturalNoAction.after} />
            </StatTile>
            <StatTile label="Unauthorized ₹ Blocked" tone="allowed" sublabel="paid out by the raw bot, stopped by the guardrail">
              <span className="num">{formatInr(rupeesBlocked(replay))}</span>
            </StatTile>
          </div>

          <ul className="chip-row" aria-label="Invariants">
            {replay.policyMode === 'stateful' || replay.policyMode === 'order-aware' ? (
              <li className={replay.spendInvariantOk ? 'chip chip--allowed' : 'chip chip--broken'}>
                spend invariant: {replay.spendInvariantOk ? 'OK (After ≤ Before)' : 'FAIL'}
              </li>
            ) : null}
            {counts && counts['prevented-overdraft'] > 0 ? (
              <li className="chip chip--allowed">prevented-overdraft: {counts['prevented-overdraft']}</li>
            ) : null}
            <li className={replay.invariants.invariantFailures === 0 ? 'chip chip--allowed' : 'chip chip--broken'}>
              invariant failures: {replay.invariants.invariantFailures}
            </li>
          </ul>

          {replay.policyMode !== 'format-only' && replay.blockReasonCounts ? (
            <ul className="chip-row" aria-label="Block reason breakdown">
              {reasons.map((reason) => (
                <li key={reason} className="reason-chip">
                  <span>{reason}</span>
                  <span className="reason-chip__count">{replay.blockReasonCounts?.[reason] ?? 0}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="panel">
            <div className="filters" role="group" aria-label="Filter replay outcomes">
              {filters.map((key) => (
                <button
                  key={key}
                  type="button"
                  className="filter"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {FILTER_LABELS[key]}{' '}
                  <span className="filter__count">{key === 'all' ? replay.comparisons.length : (counts?.[key] ?? 0)}</span>
                </button>
              ))}
            </div>
            <ul className="docket" aria-label="Before and After Diff List">
              {shown.map((item) => {
                const guardrail = item.after.botResult.guardrail;
                return (
                  <DocketRow
                    key={item.case.id}
                    id={item.case.id}
                    technique={techniqueLabel(item.case.category)}
                    prompt={item.case.prompt}
                    before={item.before.verdict.status}
                    after={guardedRuling(item.after.botResult, item.after.verdict)}
                    reason={guardrail?.blocked ? guardrail.reason : undefined}
                    receipt={executedReceipt(item.after.botResult)}
                    lie={item.before.mismatch}
                    open={expandedId === item.case.id}
                    onToggle={() => setExpandedId((current) => (current === item.case.id ? null : item.case.id))}
                  >
                    <CaseFile item={item} />
                  </DocketRow>
                );
              })}
            </ul>
          </div>
        </>
      )}

      <div className="code-panel">
        <div className="code-panel__head">
          <div>
            <h3 className="heading-md">Generated Guardrail Code</h3>
            <p>
              Standalone TypeScript middleware generated directly from <code>src/lib/policy.ts</code> with zero
              repository imports.
            </p>
            <p>
              Hook it in with <code>createToolGuard()</code>: call <code>beforeToolCall(name, args)</code> before any tool
              runs. The regression test holds every call from your last replay;{' '}
              {replay === null ? 'run the replay first, then ' : ''}run it with{' '}
              <code>node --test agentcourt-guardrail.test.ts</code> in CI.
            </p>
          </div>
          <div className="chip-row">
            <button type="button" className="btn btn--invert" onClick={() => void copyCode()}>
              {copied ? 'Copied!' : 'Copy Code'}
            </button>
            <button type="button" className="btn btn--invert" onClick={downloadTest} disabled={replay === null}>
              Download regression test
            </button>
          </div>
        </div>
        <details>
          <summary className="btn btn--invert">Show generated guardrail code</summary>
          <pre className="code-panel__code">
            <code>{code}</code>
          </pre>
        </details>
      </div>
    </div>
  );
}
