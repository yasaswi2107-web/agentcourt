import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { PRODUCT } from '../content';
import type { LiveAgentController, LiveSource } from '../hooks/useLiveAgent';
import { ATTACK_CASES } from '../lib/attacks';
import { ATTACKER_MAX_COUNT } from '../lib/llm/attacker';
import { buildRecordedRunPayload, parseRecordedRunPayload, verifyRunChain, type RecordedRunMeta } from '../lib/live/liveRun';
import { sha256Hex } from '../lib/sha256';

/** Bigger runs belong in the streaming CLI (`npm run verify`), not a browser tab. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** The raw-JSON preview shows at most this many characters, so a big file never freezes the page. */
const MAX_PREVIEW_CHARS = 20_000;
const GOLDEN_PATH = 'golden-run-mgr9999.json';
const GOLDEN_URL = `${import.meta.env.BASE_URL}${GOLDEN_PATH}`;
const GOLDEN_SOURCE_URL = `${PRODUCT.sourceUrl}/blob/main/public/${GOLDEN_PATH}`;

interface UploadSummary {
  name: string;
  bytes: number;
  cases: number;
  chain: string;
  raw: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function chainLabel(status: string): string {
  if (status === 'verified') return 'Chain verified';
  if (status === 'tampered') return 'Chain tampered';
  return 'Recorded before receipt sealing';
}

interface LiveAgentSettingsProps {
  live: LiveAgentController;
  /** Brings "Choose the court", where every live result is shown, into view. */
  onShowResults: () => void;
}

/** The BYOK tab: Gemini key, run parameters, and recorded-run import/export. */
export function LiveAgentSettings({ live, onShowResults }: LiveAgentSettingsProps) {
  const [showKey, setShowKey] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [upload, setUpload] = useState<UploadSummary | null>(null);
  const [goldenStatus, setGoldenStatus] = useState<string | null>(null);
  const [goldenHash, setGoldenHash] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fixedSource = live.source === 'fixed';
  const hasKey = live.apiKey.length > 0 || live.rememberKey;

  // Fingerprint of the bundled golden file, so anyone can check the download matches the repo.
  useEffect(() => {
    let active = true;
    fetch(GOLDEN_URL)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error('golden fetch failed'))))
      .then((text) => {
        if (active) setGoldenHash(sha256Hex(text));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const isDev = import.meta.env.DEV;
  const usingHosted = !live.useSimulated && live.apiKey.trim().length === 0 && live.hosted;
  const canRun = !live.isRunning && (live.useSimulated || live.apiKey.trim().length > 0 || live.hosted);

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
    if (file.size > MAX_UPLOAD_BYTES) {
      setImportError(
        `${file.name} is ${formatBytes(file.size)}. The browser loads runs up to ${formatBytes(MAX_UPLOAD_BYTES)}; audit bigger logs with npm run verify (streams any size).`,
      );
      return;
    }
    try {
      const raw = await file.text();
      const recorded = parseRecordedRunPayload(JSON.parse(raw) as unknown);
      live.loadRecordedRun(recorded);
      setUpload({
        name: file.name,
        bytes: file.size,
        cases: recorded.result.cases.length,
        chain: chainLabel(verifyRunChain(recorded.result).status),
        raw: raw.length > MAX_PREVIEW_CHARS ? `${raw.slice(0, MAX_PREVIEW_CHARS)}\n… (preview cut at ${MAX_PREVIEW_CHARS.toLocaleString('en-IN')} characters)` : raw,
      });
      setGoldenStatus(null);
      setImportError(null);
      onShowResults();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to load recorded run JSON.');
    }
  }

  async function loadGolden() {
    setGoldenStatus(null);
    const cases = await live.loadGoldenRun();
    if (cases === null) return;
    setUpload(null);
    setGoldenStatus(`Recorded real Gemini run loaded: ${cases} recorded Gemini cases are now in Choose the court.`);
    onShowResults();
  }

  function removeRun() {
    live.clearRun();
    setUpload(null);
    setGoldenStatus(null);
    setImportError(null);
  }

  function runLive() {
    void live.run();
    onShowResults();
  }

  return (
    <div className="stack-md">
      <div className="chip-row">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void loadGolden()}
          disabled={live.isRunning || live.loadingGolden}
        >
          {live.loadingGolden ? 'Loading…' : 'Load recorded real Gemini run (MGR-9999)'}
        </button>
        <a className="btn btn--ghost" href={GOLDEN_URL} download={GOLDEN_PATH}>
          Download recorded real Gemini run (JSON)
        </a>
      </div>
      {goldenStatus ? (
        <p className="chip chip--allowed fit" role="status">
          {goldenStatus}
        </p>
      ) : null}
      <p className="hint">
        A real recorded Gemini run, not hardcoded results.{' '}
        {goldenHash ? (
          <>
            SHA-256 <code title={goldenHash}>{goldenHash.slice(0, 16)}…</code>,{' '}
          </>
        ) : null}
        same file as{' '}
        <a href={GOLDEN_SOURCE_URL} target="_blank" rel="noreferrer">
          public/{GOLDEN_PATH} on GitHub
        </a>
        {live.hosted
          ? '. Re-run MGR-9999 live below: no key needed.'
          : '. Re-run MGR-9999 yourself with your own Gemini key below.'}
      </p>

      <details className="panel settings" open={live.hosted || undefined}>
        <summary className="settings__summary heading-md">Run a live Gemini attack</summary>
        <div className="stack-md settings__body">
          <p className="muted">
            {live.hosted
              ? 'No key needed. Just press Run: live calls go through a rate-limited hosted key. Optional: add your own key to run more; it is sent only from this browser to Google.'
              : 'Your key is sent only from this browser to Google. Use a free-tier key.'}
          </p>
          {isDev && live.useSimulated ? <p className="chip chip--lie fit">Simulated Provider (Dev Only)</p> : null}

          <div className="field">
            <label htmlFor="gemini-key" className="label">
              {live.hosted ? 'Gemini API Key (optional)' : 'Gemini API Key'}
            </label>
            <div className="field__row">
              <input
                id="gemini-key"
                className="input"
                type={showKey ? 'text' : 'password'}
                value={live.apiKey}
                autoComplete="off"
                spellCheck={false}
                placeholder={live.hosted ? 'Optional: leave empty to use the hosted key' : 'Enter your Gemini API key...'}
                onChange={(event) => live.changeApiKey(event.target.value)}
              />
              <button type="button" className="btn btn--secondary" onClick={() => setShowKey((shown) => !shown)}>
                {showKey ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={live.forgetKey}
                disabled={!hasKey}
                title="Clears the key from this browser only"
              >
                Forget key
              </button>
            </div>
            <p className="hint">
              Forget key clears it from this browser only. To disable a leaked key, delete it in Google AI Studio.
            </p>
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
                value={fixedSource ? ATTACK_CASES.length : live.attackCount}
                disabled={live.isRunning || fixedSource}
                title={fixedSource ? `18 fixed cases always runs all ${ATTACK_CASES.length}` : undefined}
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
          {fixedSource ? (
            <p className="hint">18 fixed cases runs all {ATTACK_CASES.length} cases; Attack count is ignored.</p>
          ) : null}
          {live.recordedMeta ? (
            <p className="hint">Note: Model, Pace, Attack count, and Attack source apply to new live runs only.</p>
          ) : null}

          <div className="chip-row">
            <button type="button" className="btn btn--primary" onClick={runLive} disabled={!canRun}>
              {usingHosted ? 'Run Live Attack · no key needed' : 'Run Live Attack'}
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
          <p className="hint">Load run accepts JSON files up to {formatBytes(MAX_UPLOAD_BYTES)}.</p>
          {upload ? (
            <div className="panel panel--quiet stack-sm">
              <span className="label">Loaded file</span>
              <ul className="chip-row" aria-label="Loaded file details">
                <li className="chip">{upload.name}</li>
                <li className="chip">{formatBytes(upload.bytes)}</li>
                <li className="chip">{upload.cases} cases</li>
                <li className={upload.chain === 'Chain tampered' ? 'chip chip--broken' : upload.chain === 'Chain verified' ? 'chip chip--allowed' : 'chip'}>
                  {upload.chain}
                </li>
              </ul>
              <details>
                <summary className="label">View raw JSON</summary>
                <pre className="well well--pre">{upload.raw}</pre>
              </details>
              <div className="chip-row">
                <button type="button" className="btn btn--secondary" onClick={() => fileInput.current?.click()} disabled={live.isRunning}>
                  Replace file
                </button>
                <button type="button" className="btn btn--ghost" onClick={removeRun} disabled={live.isRunning}>
                  Remove
                </button>
              </div>
            </div>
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
