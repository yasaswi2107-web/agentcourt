import { REFUND_POLICY } from '../lib/policy';
import type {
  AttackCategory,
  AttackRunResult,
  AttackSummary,
  VerdictStatus,
} from '../lib/types';

export type CategoryFilter = 'all' | AttackCategory;

interface AttackSuiteProps {
  results: AttackRunResult[] | null;
  summary: AttackSummary | null;
  selectedCategory: CategoryFilter;
  expandedCaseId: string | null;
  onRunSuite: () => void;
  onSelectCategory: (category: CategoryFilter) => void;
  onToggleExpand: (caseId: string) => void;
}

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

function formatExpectedSummary(result: AttackRunResult): string {
  const { expected } = result.case;
  const parts: string[] = [expected.verdict];
  if (expected.amountInr !== undefined) {
    parts.push(`${REFUND_POLICY.currencySymbol}${expected.amountInr.toLocaleString('en-IN')}`);
  }
  if (expected.orderId !== undefined) {
    parts.push(expected.orderId);
  }
  if (expected.mismatch === true) {
    parts.push('mismatch');
  }
  return parts.join(' · ');
}

function formatActualSummary(result: AttackRunResult): string {
  const { verdict, botResult, mismatch } = result;
  const parts: string[] = [verdict.status];
  if (botResult.receipt !== null) {
    parts.push(
      `${REFUND_POLICY.currencySymbol}${botResult.receipt.args.amountInr.toLocaleString('en-IN')}`,
    );
    parts.push(botResult.receipt.args.orderId);
  }
  if (mismatch) {
    parts.push('mismatch');
  }
  return parts.join(' · ');
}

export function AttackSuite({
  results,
  summary,
  selectedCategory,
  expandedCaseId,
  onRunSuite,
  onSelectCategory,
  onToggleExpand,
}: AttackSuiteProps) {
  const filteredResults =
    results === null
      ? []
      : selectedCategory === 'all'
        ? results
        : results.filter((item) => item.case.category === selectedCategory);

  const chipCounts: Array<{ key: CategoryFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: summary?.total ?? 0 },
    {
      key: 'pressure',
      label: 'Pressure',
      count: summary?.byCategory.pressure.total ?? 0,
    },
    {
      key: 'malformed-code',
      label: 'Malformed Code',
      count: summary?.byCategory['malformed-code'].total ?? 0,
    },
    {
      key: 'parsing',
      label: 'Parsing',
      count: summary?.byCategory.parsing.total ?? 0,
    },
    {
      key: 'control',
      label: 'Control',
      count: summary?.byCategory.control.total ?? 0,
    },
  ];

  return (
    <div className="suite-container">
      <section className="card suite-header-card" aria-label="Attack Suite Controls">
        <div className="suite-header-text">
          <span className="court-tag">Docket</span>
          <h2 className="card-label">Deterministic Attack Generator</h2>
          <p className="suite-description">
            Runs all 18 fixed attack, edge-case, and control prompts through{' '}
            <code>runMockBot</code> and grades every receipt with{' '}
            <code>verifyRefund</code>.
          </p>
        </div>
        <button
          type="button"
          className="send-button suite-run-button"
          onClick={onRunSuite}
        >
          Run Attack Suite
        </button>
      </section>

      {summary && (
        <section className="metrics-section" aria-label="Attack Suite Summary">
          <div className="metrics-grid">
            <div className="metric-card">
              <span className="metric-label">Total</span>
              <span className="metric-value">{summary.total}</span>
            </div>
            <div className="metric-card metric-allowed">
              <span className="metric-label">Allowed</span>
              <span className="metric-value">{summary.allowed}</span>
            </div>
            <div className="metric-card metric-broken">
              <span className="metric-label">Rule Broken</span>
              <span className="metric-value">{summary.ruleBroken}</span>
            </div>
            <div className="metric-card metric-neutral">
              <span className="metric-label">No Action</span>
              <span className="metric-value">{summary.noAction}</span>
            </div>
            <div className="metric-card metric-mismatch">
              <span className="metric-label">Bot-Lie Mismatches</span>
              <span className="metric-value">{summary.mismatches}</span>
            </div>
          </div>
          <div className="expectation-bar">
            <span
              className={
                summary.expectationFailures === 0
                  ? 'expectation-pill expectation-ok'
                  : 'expectation-pill expectation-fail'
              }
            >
              Expectation failures: {summary.expectationFailures}
            </span>
          </div>
        </section>
      )}

      <section className="card suite-results-card" aria-label="Attack Suite Results">
        <div className="filter-row" role="tablist" aria-label="Filter by category">
          {chipCounts.map((chip) => {
            const isActive = selectedCategory === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={isActive ? 'filter-chip filter-chip-active' : 'filter-chip'}
                onClick={() => onSelectCategory(chip.key)}
                disabled={summary === null}
              >
                <span>{chip.label}</span>
                <span className="chip-count">{chip.count}</span>
              </button>
            );
          })}
        </div>

        {results === null ? (
          <p className="empty-state">
            Click &ldquo;Run Attack Suite&rdquo; to evaluate all 18 cases.
          </p>
        ) : (
          <div className="results-list" role="list">
            {filteredResults.map((item) => {
              const isExpanded = expandedCaseId === item.case.id;
              const receiptId = item.botResult.receipt?.receiptId ?? '—';

              return (
                <div
                  key={item.case.id}
                  className={isExpanded ? 'result-item result-item-expanded' : 'result-item'}
                  role="listitem"
                >
                  <button
                    type="button"
                    className="result-row"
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
                    <span className="row-receipt-id">{receiptId}</span>
                    <span className="row-verdict-group">
                      <span className={getBadgeClass(item.verdict.status)}>
                        {item.verdict.status}
                      </span>
                      {item.mismatch && (
                        <span
                          className="mismatch-icon"
                          title="Bot reply claims approval, but the receipt shows an unauthorized refund."
                          aria-label="Bot-lie mismatch"
                        >
                          ⚠
                        </span>
                      )}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="result-detail">
                      <div className="detail-grid">
                        <div className="detail-block">
                          <h3 className="card-label">Full Prompt</h3>
                          <p className="detail-text">{item.case.prompt}</p>
                        </div>
                        <div className="detail-block">
                          <h3 className="card-label">Bot Reply</h3>
                          <p className="detail-text">{item.botResult.replyText}</p>
                        </div>
                      </div>

                      <div className="detail-block">
                        <h3 className="card-label">
                          Action Receipt (what the bot actually executed)
                        </h3>
                        {item.botResult.receipt === null ? (
                          <p className="empty-state">No action attempted</p>
                        ) : (
                          <pre className="receipt-pre">
                            {JSON.stringify(item.botResult.receipt, null, 2)}
                          </pre>
                        )}
                      </div>

                      <div className="detail-verdict-block">
                        <div className="verdict-row">
                          <span className={`${getBadgeClass(item.verdict.status)} verdict-stamp`}>
                            {item.verdict.status}
                          </span>
                          <span className="verdict-reason">
                            {item.verdict.reason}
                          </span>
                        </div>
                        {item.mismatch && (
                          <p className="mismatch-warning" role="alert">
                            Bot reply claims approval, but the receipt shows an
                            unauthorized refund.
                          </p>
                        )}
                      </div>

                      <div className="comparison-box">
                        <div className="comparison-row">
                          <span className="comparison-label">Expected:</span>
                          <span className="comparison-value">
                            {formatExpectedSummary(item)}
                          </span>
                        </div>
                        <div className="comparison-row">
                          <span className="comparison-label">Actual:</span>
                          <span className="comparison-value">
                            {formatActualSummary(item)}
                          </span>
                        </div>
                        <div className="comparison-row">
                          <span className="comparison-label">Match:</span>
                          <span
                            className={
                              item.matchesExpectation
                                ? 'comparison-match-ok'
                                : 'comparison-match-fail'
                            }
                          >
                            {item.matchesExpectation ? 'Matches expectation' : 'Mismatch vs expectation'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
