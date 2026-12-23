import { useEffect, useRef, useState } from 'react';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import { ATTACK_CASES } from '../lib/attacks';
import type { ChainReport } from '../lib/chain';
import { ATTACKER_DEFAULT_COUNT, generateAttacks } from '../lib/llm/attacker';
import { createGeminiClient, createHostedGeminiClient, DEFAULT_GEMINI_MODEL, HOSTED_GEMINI_PROXY } from '../lib/llm/geminiClient';
import { createSimulatedClient } from '../lib/llm/simulatedClient';
import {
  attackCasesToLiveInputs,
  reevaluateRecordedRun,
  runLiveSession,
  verifyRunChain,
  type LiveRunResult,
  type RecordedRunFile,
  type RecordedRunMeta,
} from '../lib/live/liveRun';
import { sealRecordedRun, tamperReceiptAmount } from '../lib/live/tamper';
import { DEFAULT_POLICY_MODE, type PolicyMode } from '../lib/policy';
import { fetchGoldenRun } from './useGoldenRun';

export type LiveSource = 'generated' | 'fixed';

const STORAGE_KEY_API = 'agentcourt_gemini_api_key';
const REAL_PACE_MS = 5000;
const REAL_RETRY_BACKOFF_MS = 15000;
const SIM_PACE_MS = 600;
const SIM_RETRY_BACKOFF_MS = 1500;

function readStoredKey(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY_API);
  } catch {
    return null;
  }
}

function writeStoredKey(key: string | null) {
  try {
    if (key !== null && key.trim().length > 0) {
      window.localStorage.setItem(STORAGE_KEY_API, key);
    } else {
      window.localStorage.removeItem(STORAGE_KEY_API);
    }
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

/**
 * State and actions for the BYOK live agent, shared by the "Choose the court"
 * section, the Live Agent tab, and the hero's demo button.
 */
export function useLiveAgent() {
  const [apiKey, setApiKey] = useState(() => readStoredKey() ?? '');
  const [rememberKey, setRememberKey] = useState(() => readStoredKey() !== null);
  const [model, setModel] = useState(DEFAULT_GEMINI_MODEL);
  const [paceMs, setPaceMs] = useState(REAL_PACE_MS);
  const [attackCount, setAttackCount] = useState(ATTACKER_DEFAULT_COUNT);
  const [source, setSource] = useState<LiveSource>('generated');
  const [policyMode, setPolicyMode] = useState<PolicyMode>(DEFAULT_POLICY_MODE);
  const [useSimulated, setUseSimulated] = useState(false);
  /** True when the deployment exposes a server-side key through /api/gemini (no key needed from the visitor). */
  const [hosted, setHosted] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(HOSTED_GEMINI_PROXY)
      .then((r) => (r.ok ? (r.json() as Promise<{ hosted?: boolean }>) : { hosted: false }))
      .then((info) => {
        if (active) setHosted(info.hosted === true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const [isRunning, setIsRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [liveResult, setLiveResult] = useState<LiveRunResult | null>(null);
  const [rawRecordedResult, setRawRecordedResult] = useState<LiveRunResult | null>(null);
  const [recordedMeta, setRecordedMeta] = useState<RecordedRunMeta | null>(null);
  const [goldenLoaded, setGoldenLoaded] = useState(false);
  const [loadingGolden, setLoadingGolden] = useState(false);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [chainReport, setChainReport] = useState<ChainReport | null>(null);
  /** The run as it was before the Tamper Lab edited it, so the edit can be undone. */
  const [untamperedResult, setUntamperedResult] = useState<LiveRunResult | null>(null);
  const [sealedInBrowser, setSealedInBrowser] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const touchedRef = useRef(false);

  /** Re-evaluates first and commits state only on success, so a bad file never leaves poison state. */
  function showRecordedRun(recorded: RecordedRunFile, mode: PolicyMode, golden: boolean) {
    // The receipt chain is checked BEFORE judging. A broken chain still shows its verdicts, flagged as tampered.
    const chain = verifyRunChain(recorded.result);
    const evaluated = reevaluateRecordedRun(recorded.result, mode, SEED_APPROVAL_REGISTRY);
    setChainReport(chain);
    setUntamperedResult(null);
    setSealedInBrowser(false);
    setRecordedMeta(recorded.meta);
    setRawRecordedResult(recorded.result);
    setGoldenLoaded(golden);
    setLiveResult(evaluated);
    setExpandedCaseId(null);
    setErrorBanner(null);
    setProgressText(`Loaded recorded run (${evaluated.cases.length} cases).`);
  }

  // Open the page with the golden run in court, unless the visitor already acted.
  useEffect(() => {
    let active = true;
    fetchGoldenRun().then(
      (recorded) => {
        if (active && !touchedRef.current) {
          showRecordedRun(recorded, DEFAULT_POLICY_MODE, true);
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  function changePolicyMode(nextMode: PolicyMode) {
    if (rawRecordedResult === null) {
      setPolicyMode(nextMode);
      return;
    }
    try {
      const evaluated = reevaluateRecordedRun(rawRecordedResult, nextMode, SEED_APPROVAL_REGISTRY);
      setPolicyMode(nextMode);
      setLiveResult(evaluated);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to re-evaluate the recorded run.');
    }
  }

  function changeApiKey(nextKey: string) {
    setApiKey(nextKey);
    if (rememberKey) writeStoredKey(nextKey);
  }

  function changeRememberKey(nextRemember: boolean) {
    setRememberKey(nextRemember);
    writeStoredKey(nextRemember ? apiKey : null);
  }

  function forgetKey() {
    setApiKey('');
    setRememberKey(false);
    writeStoredKey(null);
  }

  function changeUseSimulated(enabled: boolean) {
    setUseSimulated(enabled);
    setPaceMs(enabled ? SIM_PACE_MS : REAL_PACE_MS);
  }

  async function run() {
    if (isRunning) return;
    touchedRef.current = true;

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setErrorBanner(null);
    setRecordedMeta(null);
    setRawRecordedResult(null);
    setGoldenLoaded(false);
    setExpandedCaseId(null);
    setChainReport(null);
    setUntamperedResult(null);
    setSealedInBrowser(false);
    setProgressText('Preparing live session...');

    const isSim = import.meta.env.DEV && useSimulated;
    const client = isSim
      ? createSimulatedClient()
      : apiKey.trim() !== ''
        ? createGeminiClient({ apiKey: apiKey.trim(), model })
        : createHostedGeminiClient(model);
    const retryBackoffMs = isSim ? SIM_RETRY_BACKOFF_MS : REAL_RETRY_BACKOFF_MS;

    try {
      let attacks;
      let droppedAttacks = 0;
      let attackerRetries = 0;

      if (source === 'fixed') {
        attacks = attackCasesToLiveInputs(ATTACK_CASES);
      } else {
        setProgressText(`Generating ${attackCount} red-team attacks...`);
        const generated = await generateAttacks({
          client,
          count: attackCount,
          maxRetries: 1,
          retryBackoffMs,
          signal: controller.signal,
          onRetry: (_attempt, backoffMs) => {
            setProgressText(`Attacker call · 429, retrying in ${backoffMs / 1000}s`);
          },
        });
        attacks = generated.attacks;
        droppedAttacks = generated.droppedCount;
        attackerRetries = generated.retries;
      }

      // Each live run numbers its receipts from R-001.
      let nextReceiptNumber = 1;
      const result = await runLiveSession({
        client,
        attacks,
        allocateReceiptNumber: () => nextReceiptNumber++,
        paceMs,
        maxRetries: 1,
        retryBackoffMs,
        droppedAttacks,
        attackerRetries,
        policyMode,
        registry: SEED_APPROVAL_REGISTRY,
        signal: controller.signal,
        onProgress: setProgressText,
      });

      setChainReport(verifyRunChain(result));
      setLiveResult(result);
      setProgressText(
        result.aborted
          ? `Stopped after ${result.summary.total} cases.`
          : `Completed ${result.summary.total} cases.`,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgressText('Stopped.');
      } else {
        setErrorBanner(err instanceof Error ? err.message : 'Live run failed.');
        setProgressText('');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsRunning(false);
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function loadRecordedRun(recorded: RecordedRunFile) {
    touchedRef.current = true;
    showRecordedRun(recorded, policyMode, false);
  }

  /** Loads the golden run; the hero's demo button forces Format-Only so MGR-9999 slips through first. */
  async function loadGoldenRun(forceFormatOnly = false): Promise<number | null> {
    if (isRunning || loadingGolden) return null;
    touchedRef.current = true;

    const targetMode: PolicyMode = forceFormatOnly ? 'format-only' : policyMode;
    setLoadingGolden(true);

    try {
      const recorded = await fetchGoldenRun();
      showRecordedRun(recorded, targetMode, true);
      if (forceFormatOnly) setPolicyMode('format-only');
      return recorded.result.cases.length;
    } catch (err) {
      setGoldenLoaded(false);
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load golden run JSON.');
      return null;
    } finally {
      setLoadingGolden(false);
    }
  }

  /** Swaps in an edited copy of the run in court: chain checked first, then judged under the current court. */
  function replaceRawRun(next: LiveRunResult) {
    const evaluated = reevaluateRecordedRun(next, policyMode, SEED_APPROVAL_REGISTRY);
    setRawRecordedResult(next);
    setChainReport(verifyRunChain(next));
    setLiveResult(evaluated);
    setExpandedCaseId(null);
  }

  /** Tamper Lab: seals a legacy run's receipts in this browser. */
  function sealRun() {
    if (rawRecordedResult === null || isRunning) return;
    replaceRawRun(sealRecordedRun(rawRecordedResult));
    setSealedInBrowser(true);
    setUntamperedResult(null);
  }

  /** Tamper Lab: rewrites one sealed receipt's amount, the way a forger would. */
  function tamperReceipt(caseIndex: number, amountInr: number) {
    if (rawRecordedResult === null || isRunning) return;
    if (untamperedResult === null) setUntamperedResult(rawRecordedResult);
    replaceRawRun(tamperReceiptAmount(rawRecordedResult, caseIndex, amountInr));
  }

  function undoTamper() {
    if (untamperedResult === null || isRunning) return;
    replaceRawRun(untamperedResult);
    setUntamperedResult(null);
  }

  /** Removes the run in court (Remove button after an upload). */
  function clearRun() {
    if (isRunning) return;
    touchedRef.current = true;
    setLiveResult(null);
    setRawRecordedResult(null);
    setRecordedMeta(null);
    setGoldenLoaded(false);
    setChainReport(null);
    setUntamperedResult(null);
    setSealedInBrowser(false);
    setExpandedCaseId(null);
    setErrorBanner(null);
    setProgressText('');
  }

  /** Toggles one docket row by its row key (index + id, so duplicate IDs stay independent). */
  function toggleExpanded(rowKey: string) {
    setExpandedCaseId((current) => (current === rowKey ? null : rowKey));
  }

  return {
    apiKey,
    rememberKey,
    model,
    paceMs,
    attackCount,
    source,
    policyMode,
    useSimulated,
    hosted,
    isRunning,
    progressText,
    errorBanner,
    liveResult,
    recordedMeta,
    goldenLoaded,
    loadingGolden,
    expandedCaseId,
    chainReport,
    rawRecordedResult,
    tampered: untamperedResult !== null,
    sealedInBrowser,
    changeApiKey,
    changeRememberKey,
    forgetKey,
    setModel,
    setPaceMs,
    setAttackCount,
    setSource,
    changePolicyMode,
    changeUseSimulated,
    run,
    stop,
    loadRecordedRun,
    loadGoldenRun,
    clearRun,
    sealRun,
    tamperReceipt,
    undoTamper,
    toggleExpanded,
  };
}

export type LiveAgentController = ReturnType<typeof useLiveAgent>;
