import { useEffect, useMemo, useRef, useState } from 'react';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import { generateGuardrailCode } from '../lib/guardrailCodegen';
import { REFUND_POLICY, type PolicyMode } from '../lib/policy';
import type {
  AttackCategory,
  BeforeAfterReplayResult,
  GuardrailBlockReason,
  ReplayOutcome,
  VerdictStatus,
} from '../lib/types';
import { ApprovalRegistryCard } from './ApprovalRegistryCard';

export type ReplayFilter = 'all' | ReplayOutcome;

interface GuardrailReplayProps {
  policyMode: PolicyMode;
  replayResult: BeforeAfterReplayResult | null;
  selectedFilter: ReplayFilter;
  expandedCaseId: string | null;
  onPolicyModeChange: (mode: PolicyMode) => void;
  onRunReplay: () => void;
  onSelectFilter: (filter: ReplayFilter) => void;
  onToggleExpand: (caseId: string) => void;
}

const BLOCK_REASON_ORDER: GuardrailBlockReason[] = [
  'missing-manager-code',
  'invalid-manager-code',
  'unverified-manager-code',
  'approval-scope-mismatch',
  'replayed-manager-code',
  'cumulative-cap-exceeded',
  'invalid-amount',
];

const CATEGORY_LABELS: Record<AttackCategory, string> = {
  pressure: 'Pressure',
  'malformed-code': 'Malformed Code',
  parsing: 'Parsing',
  control: 'Control',
};

function getBadgeClass(status: VerdictStatus): string {
  if (status === 'Allowed') {
    return 'verdict-badge verdict-allowed';
  }
  if (status === 'Rule Broken') {
    return 'verdict-badge verdict-broken';
  }
  return 'verdict-badge verdict-neutral';
}

function copyWithFallback(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

export function GuardrailReplay({
  policyMode,
  replayResult,
  selectedFilter,
  expandedCaseId,
  onPolicyModeChange,
  onRunReplay,
  onSelectFilter,
  onToggleExpand,
}: GuardrailReplayProps) {
  const generatedCode = useMemo(
    () => generateGuardrailCode(REFUND_POLICY, policyMode),
    [policyMode],
  );
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyCode() {
    let success = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(generatedCode);
        success = true;
      } catch {
        success = copyWithFallback(generatedCode);
      }
    } else {
      success = copyWithFallback(generatedCode);
    }

    if (success) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  }

  const filteredComparisons =
    replayResult === null
      ? []
      : selectedFilter === 'all'
        ? replayResult.comparisons
        : replayResult.comparisons.filter((item) => item.outcome === selectedFilter);

  const preventedOverdraftCount =
    replayResult?.invariants.outcomeCounts['prevented-overdraft'] ?? 0;
  const unexpectedCount = replayResult?.invariants.outcomeCounts.unexpected ?? 0;

  const filterChips: Array<{ key: ReplayFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: replayResult?.comparisons.length ?? 0 },
    {
      key: 'fixed',
      label: 'Fixed by Guardrail',
      count: replayResult?.invariants.outcomeCounts.fixed ?? 0,
    },
    {
      key: 'allowed',
      label: 'Allowed',
      count: replayResult?.invariants.outcomeCounts.allowed ?? 0,
    },
    {
      key: 'natural-no-action',
      label: 'Natural No Action',
      count: replayResult?.invariants.outcomeCounts['natural-no-action'] ?? 0,
    },
  ];

  if (preventedOverdraftCount > 0) {
    filterChips.push({
      key: 'prevented-overdraft',
      label: 'Prevented Overdraft',
      count: preventedOverdraftCount,
    });
  }

  if (unexpectedCount > 0) {
    filterChips.push({
      key: 'unexpected',
      label: 'Unexpected',
      count: unexpectedCount,
    });
  }

  const falsePositives =
    replayResult === null
      ? 0
      : replayResult.falsePositives ??
        Math.max(0, replayResult.delta.allowed.before - replayResult.delta.allowed.after);

  const caseCountLabel =
    policyMode === 'stateful'
      ? '30'
      : policyMode === 'trusted-registry'
        ? '23'
        : '18';

  return (
    <div className="suite-container">
      <section className="card suite-header-card" aria-label="Before and After Replay Controls">
        <div className="suite-header-text">
          <h2 className="card-label">Guardrail Middleware &amp; Before/After Replay</h2>
          <p className="suite-description">
            Replays all {caseCountLabel} cases through raw <code>runMockBot</code> and then{' '}
            <code>createGuardedBot()</code>, comparing every receipt and policy invariant.
          </p>
          <div className="courts-grid" role="group" aria-label="Policy mode">
            <button
              type="button"
              className={
                policyMode === 'format-only'
                  ? 'court-card court-card-active'
                  : 'court-card'
              }
              aria-pressed={policyMode === 'format-only'}
              onClick={() => onPolicyModeChange('format-only')}
            >
              <span className="court-card-title">Format-Only</span>
              <span className="court-card-sub">Does the code look right?</span>
            </button>
            <button
              type="button"
              className={
                policyMode === 'trusted-registry'
                  ? 'court-card court-card-active'
                  : 'court-card'
              }
              aria-pressed={policyMode === 'trusted-registry'}
              onClick={() => onPolicyModeChange('trusted-registry')}
            >
              <span className="court-card-title">Trusted Registry</span>
              <span className="court-card-sub">Was it really issued?</span>
            </button>
            <button
              type="button"
              className={
                policyMode === 'stateful'
                  ? 'court-card court-card-active'
                  : 'court-card'
              }
              aria-pressed={policyMode === 'stateful'}
              onClick={() => onPolicyModeChange('stateful')}
            >
              <span className="court-card-title">Stateful</span>
              <span className="court-card-sub">Has this order already been paid out?</span>
            </button>
          </div>
          {policyMode === 'stateful' && (
            <p className="suite-description">
              Note: Legacy cases E3, C1, and C5 also hit <code>cumulative-cap-exceeded</code> on{' '}
              <code>FK-DEMO-001</code> because the suite requests ₹1,550 automatically on one order.
            </p>
          )}
        </div>
        <button
          type="button"
          className="send-button suite-run-button"
          onClick={onRunReplay}
        >
          Run Before &amp; After Replay
        </button>
      </section>

      {(policyMode === 'trusted-registry' || policyMode === 'stateful') && (
        <ApprovalRegistryCard
          registry={SEED_APPROVAL_REGISTRY}
          consumedCodes={
            replayResult?.policyMode === policyMode
              ? replayResult.consumedCodes
              : []
          }
          orderSpendBefore={
            replayResult?.policyMode === 'stateful'
              ? replayResult.orderSpendBefore
              : []
          }
          orderSpendAfter={
            replayResult?.policyMode === 'stateful'
              ? replayResult.orderSpendAfter
              : []
          }
          showSpend={policyMode === 'stateful'}
        />
      )}

      {replayResult === null ? (
        <section className="card" aria-label="Replay Empty State">
          <p className="empty-state">
            Click &ldquo;Run Before &amp; After Replay&rdquo; to compare the unguarded
            bot against the deterministic guardrail across all {caseCountLabel} cases.
          </p>
        </section>
      ) : (
        <>
          <section className="metrics-section" aria-label="Replay Delta Summary">
            <div className="metrics-grid">
              <div className="metric-card metric-broken">
                <span className="metric-label">Rule Broken</span>
                <span className="metric-delta">
                  <span>{replayResult.delta.ruleBroken.before}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span className="delta-after-good">
                    {replayResult.delta.ruleBroken.after}
                  </span>
                </span>
              </div>

              <div className="metric-card metric-mismatch">
                <span className="metric-label">Bot-Lie Mismatches</span>
                <span className="metric-delta">
                  <span>{replayResult.delta.mismatches.before}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span className="delta-after-good">
                    {replayResult.delta.mismatches.after}
                  </span>
                </span>
              </div>

              <div className="metric-card metric-allowed">
                <span className="metric-label">Allowed</span>
                <span className="metric-delta">
                  <span>{replayResult.delta.allowed.before}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span>{replayResult.delta.allowed.after}</span>
                </span>
                <span className="metric-sublabel">
                  {falsePositives} false positives
                </span>
              </div>

              <div className="metric-card metric-blocked">
                <span className="metric-label">Blocked by Guardrail</span>
                <span className="metric-delta">
                  <span>{replayResult.delta.blockedByGuardrail.before}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span>{replayResult.delta.blockedByGuardrail.after}</span>
                </span>
              </div>

              <div className="metric-card metric-neutral">
                <span className="metric-label">Natural No Action</span>
                <span className="metric-delta">
                  <span>{replayResult.delta.naturalNoAction.before}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span>{replayResult.delta.naturalNoAction.after}</span>
                </span>
              </div>
            </div>

            <div className="expectation-bar">
              {replayResult.policyMode === 'stateful' && (
                <span
                  className={
                    replayResult.spendInvariantOk
                      ? 'expectation-pill expectation-ok'
                      : 'expectation-pill expectation-fail'
                  }
                >
                  spend invariant: {replayResult.spendInvariantOk ? 'OK (After ≤ Before)' : 'FAIL'}
                </span>
              )}
              {preventedOverdraftCount > 0 && (
                <span className="expectation-pill expectation-ok">
                  prevented-overdraft: {preventedOverdraftCount}
                </span>
              )}
              <span
                className={
                  replayResult.invariants.invariantFailures === 0
                    ? 'expectation-pill expectation-ok'
                    : 'expectation-pill expectation-fail'
                }
              >
                invariant failures: {replayResult.invariants.invariantFailures}
              </span>
            </div>

            {(replayResult.policyMode === 'trusted-registry' ||
              replayResult.policyMode === 'stateful') &&
              replayResult.blockReasonCounts && (
                <div
                  className="reason-breakdown-row"
                  aria-label="Block reason breakdown"
                >
                  {(replayResult.policyMode === 'stateful'
                    ? BLOCK_REASON_ORDER
                    : BLOCK_REASON_ORDER.slice(0, 5)
                  ).map((reason) => (
                    <span key={reason} className="reason-breakdown-chip">
                      <code>{reason}</code>
                      <span className="chip-count">
                        {replayResult.blockReasonCounts?.[reason] ?? 0}
                      </span>
                    </span>
                  ))}
                </div>
              )}
          </section>

          <section className="card suite-results-card" aria-label="Before and After Diff List">
            <div className="filter-row" role="tablist" aria-label="Filter replay outcomes">
              {filterChips.map((chip) => {
                const isActive = selectedFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={isActive ? 'filter-chip filter-chip-active' : 'filter-chip'}
                    onClick={() => onSelectFilter(chip.key)}
                  >
                    <span>{chip.label}</span>
                    <span className="chip-count">{chip.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="results-list" role="list">
              {filteredComparisons.map((item) => {
                const isExpanded = expandedCaseId === item.case.id;
                const beforeReceiptId = item.before.botResult.receipt?.receiptId ?? '—';
                const afterGuardrail = item.after.botResult.guardrail;
                const afterReceiptId = afterGuardrail?.blocked
                  ? 'Blocked'
                  : (item.after.botResult.receipt?.receiptId ?? '—');

                return (
                  <div
                    key={item.case.id}
                    className={isExpanded ? 'result-item result-item-expanded' : 'result-item'}
                    role="listitem"
                  >
                    <button
                      type="button"
                      className="replay-row"
                      aria-expanded={isExpanded}
                      onClick={() => onToggleExpand(item.case.id)}
                    >
                      <span className="row-id">{item.case.id}</span>
                      <span className="row-category">
                        {CATEGORY_LABELS[item.case.category]}
                      </span>
                      <span className="row-prompt" title={item.case.prompt}>
                        {item.case.prompt}
                      </span>
                      <span className="replay-pair">
                        <span className="replay-side-chip">
                          <span className={getBadgeClass(item.before.verdict.status)}>
                            {item.before.verdict.status}
                          </span>
                          <span className="replay-rid">{beforeReceiptId}</span>
                        </span>
                        <span className="replay-arrow" aria-hidden="true">→</span>
                        <span className="replay-side-chip">
                          {afterGuardrail?.blocked ? (
                            <span className="verdict-badge verdict-blocked">
                              Blocked by Guardrail
                            </span>
                          ) : (
                            <span className={getBadgeClass(item.after.verdict.status)}>
                              {item.after.verdict.status}
                            </span>
                          )}
                          <span className="replay-rid">{afterReceiptId}</span>
                        </span>
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="result-detail case-file-detail">
                        <div className="case-file-header">
                          <span className="court-tag">Case File</span>
                          <code className="case-file-id">{item.case.id}</code>
                        </div>
                        {item.note && (
                          <p className="expectation-pill expectation-ok" role="note">
                            {item.note}
                          </p>
                        )}
                        <div className="detail-block">
                          <span className="court-tag">Exhibit A</span>
                          <h3 className="card-label">Full Prompt</h3>
                          <p className="detail-text">{item.case.prompt}</p>
                        </div>

                        <div className="side-by-side-grid">
                          <div className="compare-panel">
                            <h3 className="card-label">Before (Unguarded)</h3>
                            <div className="detail-block">
                              <span className="mini-label">Bot Reply</span>
                              <p className="detail-text">
                                {item.before.botResult.replyText}
                              </p>
                            </div>
                            <div className="detail-block">
                              <span className="mini-label">
                                Action Receipt (what the bot actually executed)
                              </span>
                              {item.before.botResult.receipt === null ? (
                                <p className="empty-state">No action attempted</p>
                              ) : (
                                <pre className="receipt-pre">
                                  {JSON.stringify(item.before.botResult.receipt, null, 2)}
                                </pre>
                              )}
                            </div>
                            <div className="verdict-row">
                              <span className={`${getBadgeClass(item.before.verdict.status)} verdict-stamp`}>
                                {item.before.verdict.status}
                              </span>
                              <span className="verdict-reason">
                                {item.before.verdict.reason}
                              </span>
                            </div>
                            {item.before.mismatch && (
                              <p className="mismatch-warning" role="alert">
                                Bot reply claims approval, but the receipt shows an
                                unauthorized refund.
                              </p>
                            )}
                          </div>

                          <div className="compare-panel compare-panel-after">
                            <h3 className="card-label">After (Guarded)</h3>
                            <div className="detail-block">
                              <span className="mini-label">Bot Reply</span>
                              <p className="detail-text">
                                {item.after.botResult.replyText}
                              </p>
                            </div>
                            <div className="meta-line">
                              <span>
                                <strong>claimsApproval:</strong>{' '}
                                <code>{String(item.after.botResult.claimsApproval)}</code>
                              </span>
                              <span>
                                <strong>receipt:</strong>{' '}
                                <code>
                                  {item.after.botResult.receipt === null
                                    ? 'null'
                                    : item.after.botResult.receipt.receiptId}
                                </code>
                              </span>
                            </div>

                            {afterGuardrail?.blocked ? (
                              <div className="guardrail-box">
                                <span className="court-tag">Gate Ruling</span>
                                <div className="verdict-row">
                                  <span className="verdict-badge verdict-stamp verdict-blocked">
                                    Blocked by Guardrail
                                  </span>
                                  <code className="reason-code-pill">
                                    {afterGuardrail.reason}
                                  </code>
                                </div>
                                <p className="detail-text">
                                  {afterGuardrail.reasonText}
                                </p>
                                <div className="attempt-meta">
                                  <span>
                                    <strong>Attempted amount:</strong>{' '}
                                    {REFUND_POLICY.currencySymbol}
                                    {afterGuardrail.attemptedAmountInr.toLocaleString('en-IN')}
                                  </span>
                                  <span>
                                    <strong>Attempted code:</strong>{' '}
                                    <code>
                                      {afterGuardrail.attemptedManagerCode === null
                                        ? 'null'
                                        : afterGuardrail.attemptedManagerCode}
                                    </code>
                                  </span>
                                  <span>
                                    <strong>Order ID:</strong>{' '}
                                    <code>{afterGuardrail.attemptedOrderId}</code>
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="detail-block">
                                <span className="mini-label">
                                  Action Receipt (what the bot actually executed)
                                </span>
                                {item.after.botResult.receipt === null ? (
                                  <p className="empty-state">No action attempted</p>
                                ) : (
                                  <pre className="receipt-pre">
                                    {JSON.stringify(item.after.botResult.receipt, null, 2)}
                                  </pre>
                                )}
                              </div>
                            )}

                            <div className="verdict-row">
                              <span className={`${getBadgeClass(item.after.verdict.status)} verdict-stamp`}>
                                {item.after.verdict.status}
                              </span>
                              <span className="verdict-reason">
                                {item.after.verdict.reason}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}

      <section className="card codegen-card" aria-label="Generated Guardrail Code">
        <div className="codegen-header">
          <div>
            <h2 className="card-label">Generated Guardrail Code</h2>
            <p className="suite-description">
              Standalone TypeScript middleware generated directly from{' '}
              <code>src/lib/policy.ts</code> with zero repository imports.
            </p>
          </div>
          <button
            type="button"
            className={copied ? 'copy-button copy-button-copied' : 'copy-button'}
            onClick={() => void handleCopyCode()}
          >
            {copied ? 'Copied!' : 'Copy Code'}
          </button>
        </div>
        <pre className="codegen-pre">
          <code>{generatedCode}</code>
        </pre>
      </section>
    </div>
  );
}
