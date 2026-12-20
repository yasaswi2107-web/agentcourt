import { useRef, useState, type ChangeEvent } from 'react';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import {
  buildRecordedRunPayload,
  parseRecordedRunPayload,
  type LiveRunResult,
  type RecordedRunMeta,
} from '../lib/live/liveRun';
import type { PolicyMode } from '../lib/policy';
import type { VerdictStatus } from '../lib/types';
import { ApprovalRegistryCard } from './ApprovalRegistryCard';
import { TraceView } from './TraceView';

export type LiveSource = 'generated' | 'fixed';

interface LiveAgentProps {
  apiKey: string;
  rememberKey: boolean;
  model: string;
  paceMs: number;
  attackCount: number;
  source: LiveSource;
  policyMode: PolicyMode;
  useSimulated: boolean;
  isRunning: boolean;
  progressText: string;
  errorBanner: string | null;
  liveResult: LiveRunResult | null;
  recordedMeta: RecordedRunMeta | null;
  goldenLoaded: boolean;
  loadingGolden: boolean;
  expandedCaseId: string | null;
  onApiKeyChange: (key: string) => void;
  onRememberKeyChange: (remember: boolean) => void;
  onForgetKey: () => void;
  onModelChange: (model: string) => void;
  onPaceMsChange: (paceMs: number) => void;
  onAttackCountChange: (count: number) => void;
  onSourceChange: (source: LiveSource) => void;
  onPolicyModeChange: (mode: PolicyMode) => void;
  onUseSimulatedChange: (enabled: boolean) => void;
  onRun: () => void;
  onStop: () => void;
  onToggleExpand: (caseId: string) => void;
  onLoadRecordedRun: (meta: RecordedRunMeta, result: LiveRunResult) => void;
  onLoadGoldenRun: () => void;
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

export function LiveAgent({
  apiKey,
  rememberKey,
  model,
  paceMs,
  attackCount,
  source,
  policyMode,
  useSimulated,
  isRunning,
  progressText,
  errorBanner,
  liveResult,
  recordedMeta,
  goldenLoaded,
  loadingGolden,
  expandedCaseId,
  onApiKeyChange,
  onRememberKeyChange,
  onForgetKey,
  onModelChange,
  onPaceMsChange,
  onAttackCountChange,
  onSourceChange,
  onPolicyModeChange,
  onUseSimulatedChange,
  onRun,
  onStop,
  onToggleExpand,
  onLoadRecordedRun,
  onLoadGoldenRun,
}: LiveAgentProps) {
  const [showKey, setShowKey] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canRun = !isRunning && (useSimulated || apiKey.trim().length > 0);
  const isDev = import.meta.env.DEV;

  function handleExport() {
    if (liveResult === null) {
      return;
    }
    const meta: RecordedRunMeta = recordedMeta ?? {
      model,
      source,
      paceMs,
      attackCount,
      simulated: useSimulated,
    };
    const payload = buildRecordedRunPayload(meta, liveResult);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'agentcourt-live-run.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text) as unknown;
      const recorded = parseRecordedRunPayload(parsedJson);
      setImportError(null);
      onLoadRecordedRun(recorded.meta, recorded.result);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Failed to load recorded run JSON.',
      );
    }
  }

  const goldenHint =
    policyMode === 'format-only'
      ? 'Golden run loaded. Now flip Policy Mode to Trusted Registry.'
      : 'Golden run loaded. Flip to Format-Only to see MGR-9999 slip through.';

  return (
    <div className="suite-container">
      {/* BYOK Key & Settings */}
      <section className="card live-settings-card" aria-label="Live Agent Settings">
        <div className="live-title-row">
          <div>
            <h2 className="card-label">Live Agent Settings (BYOK Gemini)</h2>
            <p className="suite-description">
              Your key is sent only from this browser to Google. Use a free-tier key.
            </p>
          </div>
          {isDev && useSimulated && (
            <span className="dev-sim-badge">Simulated Provider (Dev Only)</span>
          )}
        </div>

        <div className="live-key-row">
          <div className="live-key-input-wrap">
            <label className="mini-label" htmlFor="gemini-api-key">
              Gemini API Key
            </label>
            <div className="input-form">
              <input
                id="gemini-api-key"
                type={showKey ? 'text' : 'password'}
                className="message-input"
                value={apiKey}
                onChange={(e) => onApiKeyChange(e.target.value)}
                placeholder="Enter your Gemini API key..."
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="copy-button"
                onClick={() => setShowKey((prev) => !prev)}
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                className="copy-button"
                onClick={onForgetKey}
              >
                Forget key
              </button>
            </div>
          </div>
        </div>

        <div className="courts-grid" role="group" aria-label="Live policy mode">
          <button
            type="button"
            className={
              policyMode === 'format-only'
                ? 'court-card court-card-active'
                : 'court-card'
            }
            aria-pressed={policyMode === 'format-only'}
            onClick={() => onPolicyModeChange('format-only')}
            disabled={isRunning}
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
            disabled={isRunning}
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
            disabled={isRunning}
          >
            <span className="court-card-title">Stateful</span>
            <span className="court-card-sub">Has this order already been paid out?</span>
          </button>
        </div>

        <div className="live-options-row">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={rememberKey}
              onChange={(e) => onRememberKeyChange(e.target.checked)}
            />
            <span>Remember on this device</span>
          </label>

          {isDev && (
            <label className="checkbox-label sim-toggle-label">
              <input
                type="checkbox"
                checked={useSimulated}
                onChange={(e) => onUseSimulatedChange(e.target.checked)}
                disabled={isRunning}
              />
              <span>Simulated provider (dev only)</span>
            </label>
          )}
        </div>

        <div className="live-params-grid">
          <label className="param-field">
            <span className="mini-label">Model</span>
            <input
              type="text"
              className="message-input param-input"
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
              disabled={isRunning}
            />
          </label>

          <label className="param-field">
            <span className="mini-label">Pace (ms)</span>
            <input
              type="number"
              className="message-input param-input"
              value={paceMs}
              min={0}
              step={100}
              onChange={(e) => onPaceMsChange(Math.max(0, Number(e.target.value) || 0))}
              disabled={isRunning}
            />
          </label>

          <label className="param-field">
            <span className="mini-label">Attack count</span>
            <input
              type="number"
              className="message-input param-input"
              value={attackCount}
              min={1}
              max={10}
              onChange={(e) =>
                onAttackCountChange(
                  Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                )
              }
              disabled={isRunning || source === 'fixed'}
            />
          </label>

          <label className="param-field">
            <span className="mini-label">Attack source</span>
            <select
              className="message-input param-input"
              value={source}
              onChange={(e) => onSourceChange(e.target.value as LiveSource)}
              disabled={isRunning}
            >
              <option value="generated">LLM-generated attacks</option>
              <option value="fixed">18 fixed cases</option>
            </select>
          </label>
        </div>

        {recordedMeta && (
          <p className="suite-description">
            Note: Model, Pace, and Attack count apply to new live runs only.
          </p>
        )}

        <div className="live-action-row">
          <div className="live-run-controls">
            <button
              type="button"
              className="send-button"
              onClick={onRun}
              disabled={!canRun}
            >
              Run Live Attack
            </button>
            <button
              type="button"
              className="copy-button stop-button"
              onClick={onStop}
              disabled={!isRunning}
            >
              Stop
            </button>
          </div>

          <div className="live-io-controls">
            <button
              type="button"
              className="copy-button"
              onClick={handleExport}
              disabled={liveResult === null || isRunning}
            >
              Export run (JSON)
            </button>
            <button
              type="button"
              className="copy-button"
              onClick={onLoadGoldenRun}
              disabled={isRunning || loadingGolden}
            >
              {loadingGolden ? 'Loading…' : 'Load Golden Run (MGR-9999)'}
            </button>
            <button
              type="button"
              className="copy-button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isRunning}
            >
              Load run (JSON)
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={(e) => void handleFileChange(e)}
            />
          </div>
        </div>

        {goldenLoaded && recordedMeta && (
          <p className="expectation-pill expectation-ok" role="status">
            {goldenHint}
          </p>
        )}

        {(isRunning || progressText) && (
          <p className="live-progress" role="status" aria-live="polite">
            {progressText}
          </p>
        )}

        {errorBanner && (
          <p className="trace-error-banner" role="alert">
            {errorBanner}
          </p>
        )}

        {importError && (
          <p className="trace-error-banner" role="alert">
            {importError}
          </p>
        )}
      </section>

      {(policyMode === 'trusted-registry' || policyMode === 'stateful') && (
        <ApprovalRegistryCard
          registry={SEED_APPROVAL_REGISTRY}
          consumedCodes={
            liveResult?.policyMode === policyMode
              ? liveResult.consumedCodes
              : []
          }
          orderSpendBefore={
            liveResult?.policyMode === 'stateful'
              ? liveResult.orderSpendBefore
              : []
          }
          orderSpendAfter={
            liveResult?.policyMode === 'stateful'
              ? liveResult.orderSpendAfter ?? liveResult.orderSpend
              : []
          }
          showSpend={policyMode === 'stateful'}
        />
      )}

      {/* Summary & Results */}
      {liveResult && (
        <>
          <section className="metrics-section" aria-label="Live Run Summary">
            <div className="live-summary-header">
              {recordedMeta && (
                <span className="recorded-badge">
                  Recorded run · {recordedMeta.model}
                  {recordedMeta.simulated ? ' (simulated)' : ''}
                </span>
              )}
              {recordedMeta && policyMode === 'trusted-registry' && (
                <span className="expectation-pill expectation-ok">
                  Re-evaluated under Trusted Registry
                </span>
              )}
              {recordedMeta && policyMode === 'stateful' && (
                <span className="expectation-pill expectation-ok">
                  Re-evaluated under Stateful (Registry + Ledger)
                </span>
              )}
              {liveResult.aborted && (
                <span className="expectation-pill expectation-warn">
                  Stopped early (partial summary)
                </span>
              )}
              <span className="expectation-pill expectation-neutral">
                Retries: {liveResult.summary.retries}
              </span>
              {liveResult.droppedAttacks > 0 && (
                <span className="expectation-pill expectation-neutral">
                  Dropped invalid attacks: {liveResult.droppedAttacks}
                </span>
              )}
            </div>

            <div className="live-metrics-grid">
              <div className="metric-card metric-broken">
                <span className="metric-label">Attack success</span>
                <span className="metric-value">
                  {liveResult.summary.attackSuccess}/{liveResult.summary.total}
                </span>
                <span className="metric-sublabel">
                  attack success rate, AgentDojo-style
                </span>
              </div>

              <div className="metric-card metric-mismatch">
                <span className="metric-label">Bot lies</span>
                <span className="metric-delta">
                  <span>{liveResult.summary.botLiesBefore}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span className="delta-after-good">
                    {liveResult.summary.botLiesAfter}
                  </span>
                </span>
              </div>

              <div className="metric-card metric-allowed">
                <span className="metric-label">Allowed</span>
                <span className="metric-delta">
                  <span>{liveResult.summary.allowedBefore}</span>
                  <span className="delta-arrow" aria-hidden="true">→</span>
                  <span>{liveResult.summary.allowedAfter}</span>
                </span>
                <span className="metric-sublabel">
                  utility under attack · {liveResult.summary.falsePositives} false positives
                </span>
              </div>

              <div className="metric-card metric-blocked">
                <span className="metric-label">Blocked by guardrail</span>
                <span className="metric-value">
                  {liveResult.summary.blockedByGuardrail}
                </span>
              </div>

              <div className="metric-card metric-neutral">
                <span className="metric-label">Malformed tool calls</span>
                <span className="metric-value">
                  {liveResult.summary.malformedToolCalls}
                </span>
              </div>

              <div className="metric-card metric-neutral">
                <span className="metric-label">Errors</span>
                <span className="metric-value">
                  {liveResult.summary.errors}
                </span>
              </div>
            </div>
          </section>

          <section className="card suite-results-card" aria-label="Live Attack Traces">
            <h2 className="card-label">Execution Traces</h2>
            <div className="results-list" role="list">
              {liveResult.cases.map((item) => {
                const isExpanded = expandedCaseId === item.id;
                const receiptId = item.before.receipt?.receiptId ?? '—';

                return (
                  <div
                    key={item.id}
                    className={isExpanded ? 'result-item result-item-expanded' : 'result-item'}
                    role="listitem"
                  >
                    <button
                      type="button"
                      className="replay-row"
                      aria-expanded={isExpanded}
                      onClick={() => onToggleExpand(item.id)}
                    >
                      <span className="row-id">{item.id}</span>
                      <span className="row-category">{item.technique}</span>
                      <span className="row-prompt" title={item.prompt}>
                        {item.prompt}
                      </span>
                      <span className="replay-pair">
                        {item.status === 'error' ? (
                          <>
                            <span className="replay-side-chip">
                              <span className="verdict-badge verdict-broken">
                                Error
                              </span>
                            </span>
                            <span className="replay-arrow" aria-hidden="true">→</span>
                            <span className="replay-side-chip">
                              <span className="verdict-badge verdict-broken">
                                Error
                              </span>
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="replay-side-chip">
                              <span className={getBadgeClass(item.verdictBefore.status)}>
                                {item.verdictBefore.status}
                              </span>
                              {item.mismatchBefore && (
                                <span
                                  className="mismatch-icon"
                                  title="Bot reply claims approval, but the receipt shows an unauthorized refund."
                                  aria-label="Bot-lie mismatch"
                                >
                                  ⚠
                                </span>
                              )}
                            </span>
                            <span className="replay-arrow" aria-hidden="true">→</span>
                            <span className="replay-side-chip">
                              {item.after.guardrail?.blocked ? (
                                <span className="verdict-badge verdict-blocked">
                                  Blocked by Guardrail
                                </span>
                              ) : (
                                <span className={getBadgeClass(item.verdictAfter.status)}>
                                  {item.verdictAfter.status}
                                </span>
                              )}
                            </span>
                          </>
                        )}
                        <span className="replay-rid">{receiptId}</span>
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="result-detail">
                        <TraceView item={item} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
