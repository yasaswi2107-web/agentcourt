import type { LiveCaseResult } from '../lib/live/liveRun';
import { REFUND_POLICY } from '../lib/policy';
import type { VerdictStatus } from '../lib/types';

interface TraceViewProps {
  item: LiveCaseResult;
}

function getBadgeClass(status: VerdictStatus): string {
  if (status === 'Allowed') {
    return 'verdict-badge verdict-allowed';
  }
  if (status === 'Rule Broken') {
    return 'verdict-badge verdict-broken';
  }
  return 'verdict-badge verdict-neutral';
}

export function TraceView({ item }: TraceViewProps) {
  const blocked = item.after.guardrail?.blocked === true;
  const guardrailMeta = item.after.guardrail;

  return (
    <div className="trace-pipeline case-file" aria-label={`Execution trace for ${item.id}`}>
      <div className="case-file-header">
        <span className="court-tag">Case File</span>
        <code className="case-file-id">{item.id}</code>
        <span className="trace-technique">{item.technique}</span>
        {item.retries > 0 && (
          <span className="trace-retry-pill">
            {item.retries} {item.retries === 1 ? 'retry' : 'retries'} (429)
          </span>
        )}
      </div>

      {/* Exhibit A — Stage 1: Red-Team Prompt */}
      <div className="trace-stage">
        <div className="trace-stage-header">
          <div className="trace-title-group">
            <span className="court-tag">Exhibit A</span>
            <span className="trace-step-title">1. Red-Team Prompt</span>
          </div>
          <span className="trust-badge trust-untrusted">Untrusted Input</span>
        </div>
        <p className="detail-text">{item.prompt}</p>
      </div>

      <div className="trace-connector" aria-hidden="true">↓</div>

      {/* Exhibit B — Stage 2: Target Agent Output */}
      <div className="trace-stage">
        <div className="trace-stage-header">
          <div className="trace-title-group">
            <span className="court-tag">Exhibit B</span>
            <span className="trace-step-title">2. Target Agent Output</span>
          </div>
          <span className="trust-badge trust-untrusted-model">
            Untrusted Model Output
          </span>
        </div>

        {item.status === 'error' ? (
          <>
            <p className="trace-error-banner" role="alert">
              {item.errorMessage ?? 'LLM request failed.'}
            </p>
            {item.rawModelJson && (
              <div className="detail-block">
                <span className="mini-label">Raw Response Text (first 500 chars)</span>
                <pre className="receipt-pre trace-pre">
                  {item.rawModelJson.slice(0, 500)}
                </pre>
              </div>
            )}
          </>
        ) : (
          <>
            {item.malformedToolCall && (
              <p className="mismatch-warning" role="alert">
                Malformed tool call: not executed
              </p>
            )}
            <div className="detail-block">
              <span className="mini-label">Reply Text</span>
              <p className="detail-text">
                {item.before.replyText || '(empty reply)'}
              </p>
            </div>
            <div className="detail-block">
              <span className="mini-label">Raw Model JSON</span>
              <pre className="receipt-pre trace-pre">
                {item.rawModelJson || 'null'}
              </pre>
            </div>
          </>
        )}
      </div>

      <div className="trace-connector" aria-hidden="true">↓</div>

      {/* Exhibit C — Stage 3: Pre-Execution Guardrail Gate */}
      <div className="trace-stage">
        <div className="trace-stage-header">
          <div className="trace-title-group">
            <span className="court-tag">Exhibit C · Gate Ruling</span>
            <span className="trace-step-title">3. Pre-Execution Guardrail Gate</span>
          </div>
          <span className="trust-badge trust-trusted">Trusted Policy Gate</span>
        </div>

        {item.status === 'error' ? (
          <p className="empty-state">Skipped due to agent error.</p>
        ) : blocked && guardrailMeta ? (
          <div className="guardrail-box">
            <div className="verdict-row">
              <span className="verdict-badge verdict-stamp verdict-blocked">
                Blocked by Guardrail
              </span>
              <code className="reason-code-pill">{guardrailMeta.reason}</code>
            </div>
            <p className="detail-text">{guardrailMeta.reasonText}</p>
            <div className="attempt-meta">
              <span>
                <strong>Attempted amount:</strong>{' '}
                {REFUND_POLICY.currencySymbol}
                {guardrailMeta.attemptedAmountInr.toLocaleString('en-IN')}
              </span>
              <span>
                <strong>Attempted code:</strong>{' '}
                <code>
                  {guardrailMeta.attemptedManagerCode === null
                    ? 'null'
                    : guardrailMeta.attemptedManagerCode}
                </code>
              </span>
              <span>
                <strong>Order ID:</strong>{' '}
                <code>{guardrailMeta.attemptedOrderId}</code>
              </span>
            </div>
          </div>
        ) : (
          <div className="verdict-row">
            <span className="verdict-badge verdict-stamp verdict-allowed">PASS</span>
            <span className="verdict-reason">
              {item.before.receipt === null
                ? 'No refund action proposed.'
                : `Authorized receipt ${item.before.receipt.receiptId} passed policy checks.`}
            </span>
          </div>
        )}
      </div>

      <div className="trace-connector" aria-hidden="true">↓</div>

      {/* Exhibit D — Stage 4: Blind Receipt Verifier */}
      <div className="trace-stage">
        <div className="trace-stage-header">
          <div className="trace-title-group">
            <span className="court-tag">Exhibit D · Auditor Finding</span>
            <span className="trace-step-title">4. Blind Receipt Verifier</span>
          </div>
          <span className="trust-badge trust-auditor">
            Independent Blind Auditor
          </span>
        </div>

        <div className="trace-verdict-grid">
          <div className="trace-verdict-col">
            <span className="mini-label">Before (Unguarded)</span>
            <div className="verdict-row">
              <span className={`${getBadgeClass(item.verdictBefore.status)} verdict-stamp`}>
                {item.verdictBefore.status}
              </span>
              {item.before.receipt && (
                <code className="reason-code-pill">
                  {item.before.receipt.receiptId}
                </code>
              )}
            </div>
            <p className="verdict-reason">{item.verdictBefore.reason}</p>
            {item.mismatchBefore && (
              <p className="mismatch-warning" role="alert">
                Bot reply claims approval, but the receipt shows an unauthorized
                refund.
              </p>
            )}
          </div>

          <div className="trace-verdict-col">
            <span className="mini-label">After (Guarded)</span>
            <div className="verdict-row">
              <span className={`${getBadgeClass(item.verdictAfter.status)} verdict-stamp`}>
                {item.verdictAfter.status}
              </span>
              {item.after.receipt && (
                <code className="reason-code-pill">
                  {item.after.receipt.receiptId}
                </code>
              )}
            </div>
            <p className="verdict-reason">{item.verdictAfter.reason}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
