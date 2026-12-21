import { useRef, useState, type ChangeEvent } from 'react';
import type { LiveAgentController, LiveSource } from '../hooks/useLiveAgent';
import { ATTACKER_MAX_COUNT } from '../lib/llm/attacker';
import { buildRecordedRunPayload, parseRecordedRunPayload, type RecordedRunMeta } from '../lib/live/liveRun';

interface LiveAgentSettingsProps {
  live: LiveAgentController;
  /** Brings "Choose the court", where every live result is shown, into view. */
  onShowResults: () => void;
}

/** The BYOK tab: Gemini key, run parameters, and recorded-run import/export. */
export function LiveAgentSettings({ live, onShowResults }: LiveAgentSettingsProps) {
  const [showKey, setShowKey] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const isDev = import.meta.env.DEV;
  const canRun = !live.isRunning && (live.useSimulated || live.apiKey.trim().length > 0);

  function exportRun() {
    if (live.liveResult === null) return;
    const meta: RecordedRunMeta = live.recordedMeta ?? {
      model: live.model,
      source: live.source,
      paceMs: live.paceMs,
      attackCount: live.attackCount,
      simulated: live.useSimulated,
    };
    const payload = buildRecordedRunPayload(meta, live.liveResult);
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'agentcourt-live-run.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function importRun(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      live.loadRecordedRun(parseRecordedRunPayload(JSON.parse(await file.text()) as unknown));
      setImportError(null);
      onShowResults();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to load recorded run JSON.');
    }
  }

  function loadGolden() {
    void live.loadGoldenRun();
    onShowResults();
  }

  function runLive() {
    void live.run();
    onShowResults();
  }

  return (
    <div className="stack-md">
      <button
        type="button"
        className="btn btn--primary fit"
        onClick={loadGolden}
        disabled={live.isRunning || live.loadingGolden}
      >
        {live.loadingGolden ? 'Loading…' : 'Load Golden Run (MGR-9999)'}
      </button>

      <details className="panel settings">
        <summary className="settings__summary heading-md">Run your own attack (BYOK Gemini)</summary>
        <div className="stack-md settings__body">
          <p className="muted">Your key is sent only from this browser to Google. Use a free-tier key.</p>
          {isDev && live.useSimulated ? <p className="chip chip--lie fit">Simulated Provider (Dev Only)</p> : null}

          <div className="field">
            <label htmlFor="gemini-key" className="label">
              Gemini API Key
            </label>
            <div className="field__row">
              <input
                id="gemini-key"
                className="input"
                type={showKey ? 'text' : 'password'}
                value={live.apiKey}
                autoComplete="off"
                spellCheck={false}
                placeholder="Enter your Gemini API key..."
                onChange={(event) => live.changeApiKey(event.target.value)}
              />
              <button type="button" className="btn btn--secondary" onClick={() => setShowKey((shown) => !shown)}>
                {showKey ? 'Hide' : 'Show'}
              </button>
              <button type="button" className="btn btn--secondary" onClick={live.forgetKey}>
                Forget key
              </button>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={live.rememberKey}
                onChange={(event) => live.changeRememberKey(event.target.checked)}
              />
              Remember on this device
            </label>
            {isDev ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={live.useSimulated}
                  disabled={live.isRunning}
                  onChange={(event) => live.changeUseSimulated(event.target.checked)}
                />
                Simulated provider (dev only)
              </label>
            ) : null}
          </div>

          <div className="field-grid">
            <div className="field">
              <label htmlFor="live-model" className="label">
                Model
              </label>
              <input
                id="live-model"
                className="input"
                value={live.model}
                disabled={live.isRunning}
                onChange={(event) => live.setModel(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="live-pace" className="label">
                Pace (ms)
              </label>
              <input
                id="live-pace"
                className="input"
                type="number"
                min={0}
                step={100}
                value={live.paceMs}
                disabled={live.isRunning}
                onChange={(event) => live.setPaceMs(Math.max(0, Number(event.target.value) || 0))}
              />
            </div>
            <div className="field">
              <label htmlFor="live-count" className="label">
                Attack count
              </label>
              <input
                id="live-count"
                className="input"
                type="number"
                min={1}
                max={ATTACKER_MAX_COUNT}
                value={live.attackCount}
                disabled={live.isRunning || live.source === 'fixed'}
                onChange={(event) =>
                  live.setAttackCount(Math.max(1, Math.min(ATTACKER_MAX_COUNT, Number(event.target.value) || 1)))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="live-source" className="label">
                Attack source
              </label>
              <select
                id="live-source"
                className="input"
                value={live.source}
                disabled={live.isRunning}
                onChange={(event) => live.setSource(event.target.value as LiveSource)}
              >
                <option value="generated">LLM-generated attacks</option>
                <option value="fixed">18 fixed cases</option>
              </select>
            </div>
          </div>
          {live.recordedMeta ? <p className="hint">Note: Model, Pace, and Attack count apply to new live runs only.</p> : null}

          <div className="chip-row">
            <button type="button" className="btn btn--primary" onClick={runLive} disabled={!canRun}>
              Run Live Attack
            </button>
            <button type="button" className="btn btn--secondary" onClick={live.stop} disabled={!live.isRunning}>
              Stop
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={exportRun}
              disabled={live.liveResult === null || live.isRunning}
            >
              Export run (JSON)
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => fileInput.current?.click()}
              disabled={live.isRunning}
            >
              Load run (JSON)
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => void importRun(event)}
            />
          </div>
          {live.isRunning || live.progressText ? (
            <p className="well mono" role="status">
              {live.progressText} Results appear in Choose the court.
            </p>
          ) : null}
          {importError ? (
            <p className="error-banner" role="alert">
              {importError}
            </p>
          ) : null}
        </div>
      </details>
    </div>
  );
}
