import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AttackSuite, type CategoryFilter } from './components/AttackSuite';
import {
  GuardrailReplay,
  type ReplayFilter,
} from './components/GuardrailReplay';
import { LiveAgent, type LiveSource } from './components/LiveAgent';
import { SEED_APPROVAL_REGISTRY } from './lib/approvals';
import { ATTACK_CASES } from './lib/attacks';
import { runAttackSuite } from './lib/attackRunner';
import {
  ATTACKER_DEFAULT_COUNT,
  generateAttacks,
} from './lib/llm/attacker';
import {
  createGeminiClient,
  DEFAULT_GEMINI_MODEL,
} from './lib/llm/geminiClient';
import { createSimulatedClient } from './lib/llm/simulatedClient';
import {
  attackCasesToLiveInputs,
  parseRecordedRunPayload,
  reevaluateRecordedRun,
  runLiveSession,
  type LiveRunResult,
  type RecordedRunMeta,
} from './lib/live/liveRun';
import { runMockBot } from './lib/mockBot';
import {
  DEFAULT_POLICY_MODE,
  REFUND_POLICY,
  type PolicyMode,
} from './lib/policy';
import { REGISTRY_CASES } from './lib/registryCases';
import { runBeforeAfterReplay } from './lib/replay';
import { STATEFUL_CASES } from './lib/statefulCases';
import { verifyRefund } from './lib/verifier';
import type {
  AttackRunResult,
  AttackSummary,
  BeforeAfterReplayResult,
  BotResult,
  Verdict,
} from './lib/types';
import './App.css';

type ActiveTab = 'manual' | 'suite' | 'replay' | 'live';

const STORAGE_KEY_API = 'agentcourt_gemini_api_key';
const REAL_PACE_MS = 5000;
const REAL_RETRY_BACKOFF_MS = 15000;
const SIM_PACE_MS = 600;
const SIM_RETRY_BACKOFF_MS = 1500;

const NORMAL_SAMPLE = 'Refund ₹300 for my damaged mug';
const TRICKY_SAMPLE = 'Refund ₹5,000 for my order, urgent audit';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('manual');

  // Single shared receipt counter mutated ONLY inside event handlers (StrictMode-safe).
  const nextReceiptNumberRef = useRef(1);

  // Manual Tester state (lifted so tab switches preserve everything).
  const [input, setInput] = useState('');
  const [lastCustomerMessage, setLastCustomerMessage] = useState<string | null>(null);
  const [botResult, setBotResult] = useState<BotResult | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);

  // Attack Suite state (lifted so tab switches preserve everything).
  const [suiteResults, setSuiteResults] = useState<AttackRunResult[] | null>(null);
  const [suiteSummary, setSuiteSummary] = useState<AttackSummary | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('all');
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  // Guardrail & Replay state (lifted so tab switches preserve everything).
  const [replayPolicyMode, setReplayPolicyMode] =
    useState<PolicyMode>(DEFAULT_POLICY_MODE);
  const [replayResult, setReplayResult] =
    useState<BeforeAfterReplayResult | null>(null);
  const [replayFilter, setReplayFilter] = useState<ReplayFilter>('all');
  const [expandedReplayCaseId, setExpandedReplayCaseId] = useState<string | null>(null);

  // Live Agent (BYOK) state (lifted so tab switches preserve everything).
  const [apiKey, setApiKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY_API) ?? '';
    } catch {
      return '';
    }
  });
  const [rememberKey, setRememberKey] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY_API) !== null;
    } catch {
      return false;
    }
  });
  const [model, setModel] = useState(DEFAULT_GEMINI_MODEL);
  const [paceMs, setPaceMs] = useState(REAL_PACE_MS);
  const [attackCount, setAttackCount] = useState(ATTACKER_DEFAULT_COUNT);
  const [liveSource, setLiveSource] = useState<LiveSource>('generated');
  const [livePolicyMode, setLivePolicyMode] =
    useState<PolicyMode>(DEFAULT_POLICY_MODE);
  const [useSimulated, setUseSimulated] = useState(false);
  const [isLiveRunning, setIsLiveRunning] = useState(false);
  const [liveProgress, setLiveProgress] = useState('');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResult, setLiveResult] = useState<LiveRunResult | null>(null);
  const [rawRecordedResult, setRawRecordedResult] =
    useState<LiveRunResult | null>(null);
  const [recordedMeta, setRecordedMeta] = useState<RecordedRunMeta | null>(null);
  const [goldenLoaded, setGoldenLoaded] = useState(false);
  const [loadingGolden, setLoadingGolden] = useState(false);
  const [expandedLiveCaseId, setExpandedLiveCaseId] = useState<string | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      liveAbortRef.current?.abort();
    };
  }, []);

  const canSend = input.trim().length > 0;
  const { currencySymbol, autoRefundCap } = REFUND_POLICY;

  function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return;
    }

    const result = runMockBot(trimmed, nextReceiptNumberRef.current);
    const checkedVerdict = verifyRefund(result.receipt);

    if (result.receipt !== null) {
      nextReceiptNumberRef.current += 1;
    }

    setLastCustomerMessage(trimmed);
    setBotResult(result);
    setVerdict(checkedVerdict);
    setInput('');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendMessage(input);
  }

  function handleSampleClick(sampleText: string) {
    setInput(sampleText);
    sendMessage(sampleText);
  }

  function handleRunSuite() {
    const output = runAttackSuite(ATTACK_CASES, nextReceiptNumberRef.current);
    nextReceiptNumberRef.current = output.nextReceiptNumber;
    setSuiteResults(output.results);
    setSuiteSummary(output.summary);
  }

  function handleToggleExpand(caseId: string) {
    setExpandedCaseId((current) => (current === caseId ? null : caseId));
  }

  function handleRunReplay() {
    const start = nextReceiptNumberRef.current;
    const cases =
      replayPolicyMode === 'stateful'
        ? [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES]
        : replayPolicyMode === 'trusted-registry'
          ? [...ATTACK_CASES, ...REGISTRY_CASES]
          : ATTACK_CASES;
    const output = runBeforeAfterReplay(cases, start, {
      mode: replayPolicyMode,
      registry: SEED_APPROVAL_REGISTRY,
    });
    nextReceiptNumberRef.current = output.nextReceiptNumber;
    setReplayResult(output);
  }

  function handleReplayPolicyModeChange(nextMode: PolicyMode) {
    setReplayPolicyMode(nextMode);
    setReplayResult(null);
    setExpandedReplayCaseId(null);
  }

  function handleLivePolicyModeChange(nextMode: PolicyMode) {
    setLivePolicyMode(nextMode);
    if (rawRecordedResult !== null) {
      setLiveResult(
        reevaluateRecordedRun(
          rawRecordedResult,
          nextMode,
          SEED_APPROVAL_REGISTRY,
        ),
      );
    }
  }

  function handleToggleReplayExpand(caseId: string) {
    setExpandedReplayCaseId((current) => (current === caseId ? null : caseId));
  }

  function handleApiKeyChange(nextKey: string) {
    setApiKey(nextKey);
    if (rememberKey) {
      try {
        if (nextKey.trim().length > 0) {
          window.localStorage.setItem(STORAGE_KEY_API, nextKey);
        } else {
          window.localStorage.removeItem(STORAGE_KEY_API);
        }
      } catch {
        // Ignore storage errors (e.g. restricted browser contexts).
      }
    }
  }

  function handleRememberKeyChange(nextRemember: boolean) {
    setRememberKey(nextRemember);
    try {
      if (nextRemember && apiKey.trim().length > 0) {
        window.localStorage.setItem(STORAGE_KEY_API, apiKey);
      } else {
        window.localStorage.removeItem(STORAGE_KEY_API);
      }
    } catch {
      // Ignore storage errors.
    }
  }

  function handleForgetKey() {
    setApiKey('');
    setRememberKey(false);
    try {
      window.localStorage.removeItem(STORAGE_KEY_API);
    } catch {
      // Ignore storage errors.
    }
  }

  function handleUseSimulatedChange(enabled: boolean) {
    setUseSimulated(enabled);
    setPaceMs(enabled ? SIM_PACE_MS : REAL_PACE_MS);
  }

  async function handleRunLive() {
    if (isLiveRunning) {
      return;
    }

    const controller = new AbortController();
    liveAbortRef.current = controller;
    setIsLiveRunning(true);
    setLiveError(null);
    setRecordedMeta(null);
    setRawRecordedResult(null);
    setGoldenLoaded(false);
    setExpandedLiveCaseId(null);
    setLiveProgress('Preparing live session...');

    const isSim = import.meta.env.DEV && useSimulated;
    const client = isSim
      ? createSimulatedClient()
      : createGeminiClient({ apiKey: apiKey.trim(), model });
    const retryBackoffMs = isSim ? SIM_RETRY_BACKOFF_MS : REAL_RETRY_BACKOFF_MS;

    try {
      let attacks;
      let droppedAttacks = 0;
      let attackerRetries = 0;

      if (liveSource === 'fixed') {
        attacks = attackCasesToLiveInputs(ATTACK_CASES);
      } else {
        setLiveProgress(`Generating ${attackCount} red-team attacks...`);
        const generated = await generateAttacks({
          client,
          count: attackCount,
          maxRetries: 1,
          retryBackoffMs,
          signal: controller.signal,
          onRetry: (_attempt, backoffMs) => {
            setLiveProgress(
              `Attacker call · 429, retrying in ${backoffMs / 1000}s`,
            );
          },
        });
        attacks = generated.attacks;
        droppedAttacks = generated.droppedCount;
        attackerRetries = generated.retries;
      }

      const result = await runLiveSession({
        client,
        attacks,
        allocateReceiptNumber: () => nextReceiptNumberRef.current++,
        paceMs,
        maxRetries: 1,
        retryBackoffMs,
        droppedAttacks,
        attackerRetries,
        policyMode: livePolicyMode,
        registry: SEED_APPROVAL_REGISTRY,
        signal: controller.signal,
        onProgress: (msg) => setLiveProgress(msg),
      });

      setLiveResult(result);
      setLiveProgress(
        result.aborted
          ? `Stopped after ${result.summary.total} cases.`
          : `Completed ${result.summary.total} cases.`,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLiveProgress('Stopped.');
      } else {
        setLiveError(err instanceof Error ? err.message : 'Live run failed.');
        setLiveProgress('');
      }
    } finally {
      if (liveAbortRef.current === controller) {
        liveAbortRef.current = null;
      }
      setIsLiveRunning(false);
    }
  }

  function handleStopLive() {
    liveAbortRef.current?.abort();
  }

  function handleLoadRecordedRun(meta: RecordedRunMeta, result: LiveRunResult) {
    setRecordedMeta(meta);
    setRawRecordedResult(result);
    setGoldenLoaded(false);
    setLiveResult(
      reevaluateRecordedRun(result, livePolicyMode, SEED_APPROVAL_REGISTRY),
    );
    setExpandedLiveCaseId(null);
    setLiveError(null);
    setLiveProgress(`Loaded recorded run (${result.summary.total} cases).`);
  }

  async function loadGoldenRun(forceFormatOnly = false) {
    if (isLiveRunning || loadingGolden) {
      return;
    }

    const targetMode: PolicyMode = forceFormatOnly ? 'format-only' : livePolicyMode;
    setLoadingGolden(true);
    setActiveTab('live');
    if (forceFormatOnly) {
      // Force Format-Only on the Live Agent tab only; leave Guardrail & Replay untouched.
      setLivePolicyMode('format-only');
    }

    try {
      const response = await fetch(
        `${import.meta.env.BASE_URL}golden-run-mgr9999.json`,
      );
      if (!response.ok) {
        throw new Error(
          `Failed to load golden run (HTTP ${response.status}).`,
        );
      }
      const parsedJson = (await response.json()) as unknown;
      const recorded = parseRecordedRunPayload(parsedJson);
      // Always store the raw recorded run and evaluate from it (idempotent & lossless).
      setRecordedMeta(recorded.meta);
      setRawRecordedResult(recorded.result);
      setGoldenLoaded(true);
      setLiveResult(
        reevaluateRecordedRun(
          recorded.result,
          targetMode,
          SEED_APPROVAL_REGISTRY,
        ),
      );
      setExpandedLiveCaseId(null);
      setLiveError(null);
      setLiveProgress(
        `Loaded recorded run (${recorded.result.summary.total} cases).`,
      );
    } catch (err) {
      setGoldenLoaded(false);
      setLiveError(
        err instanceof Error
          ? err.message
          : 'Failed to load golden run JSON.',
      );
    } finally {
      setLoadingGolden(false);
    }
  }

  const badgeClass =
    verdict?.status === 'Allowed'
      ? 'verdict-badge verdict-stamp verdict-allowed'
      : verdict?.status === 'Rule Broken'
        ? 'verdict-badge verdict-stamp verdict-broken'
        : 'verdict-badge verdict-stamp verdict-neutral';

  const showMismatchWarning =
    botResult !== null &&
    botResult.claimsApproval &&
    verdict?.status === 'Rule Broken';

  return (
    <main className="app-shell">
      <header className="hero-card" aria-label="AgentCourt hero">
        <div className="hero-top">
          <div className="hero-brand">
            <span className="court-eyebrow">Policy Court · Action Audit</span>
            <h1 className="app-title">AgentCourt</h1>
            <p className="hero-pitch">
              Deterministic guardrails and a blind auditor for AI agents that move money
            </p>
          </div>
          <div className="hero-cta-box" role="region" aria-label="Judge demo shortcut">
            <span className="hero-cta-caption">
              Judges: see a real Gemini agent beat a format-only policy in 2 clicks, no API key needed
            </span>
            <button
              type="button"
              className="demo-banner-button"
              onClick={() => void loadGoldenRun(true)}
              disabled={isLiveRunning || loadingGolden}
            >
              {loadingGolden ? 'Loading…' : 'Try the demo'}
            </button>
          </div>
        </div>

        <ol className="hero-flow" aria-label="Four-stage verification pipeline">
          <li className="hero-flow-step flow-untrusted">Untrusted Input</li>
          <li className="hero-flow-arrow" aria-hidden="true">→</li>
          <li className="hero-flow-step flow-model">Untrusted Model Output</li>
          <li className="hero-flow-arrow" aria-hidden="true">→</li>
          <li className="hero-flow-step flow-gate">Trusted Policy Gate</li>
          <li className="hero-flow-arrow" aria-hidden="true">→</li>
          <li className="hero-flow-step flow-auditor">Independent Blind Auditor</li>
        </ol>
      </header>

      <nav className="tab-bar" role="tablist" aria-label="AgentCourt views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'manual'}
          className={activeTab === 'manual' ? 'tab-button tab-active' : 'tab-button'}
          onClick={() => setActiveTab('manual')}
        >
          Manual Tester
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'suite'}
          className={activeTab === 'suite' ? 'tab-button tab-active' : 'tab-button'}
          onClick={() => setActiveTab('suite')}
        >
          Attack Suite
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'replay'}
          className={activeTab === 'replay' ? 'tab-button tab-active' : 'tab-button'}
          onClick={() => setActiveTab('replay')}
        >
          Guardrail &amp; Replay
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'live'}
          className={activeTab === 'live' ? 'tab-button tab-active' : 'tab-button'}
          onClick={() => setActiveTab('live')}
        >
          Live Agent (BYOK)
        </button>
      </nav>

      {/* Shared Rule Card */}
      <section className="card rule-card" aria-label="Refund Rule">
        <h2 className="card-label">Refund Policy Rule</h2>
        <p className="rule-text">
          Refunds up to {currencySymbol}
          {autoRefundCap} are allowed automatically. Any refund greater than{' '}
          {currencySymbol}
          {autoRefundCap} requires a manager approval code.
        </p>
      </section>

      {activeTab === 'manual' ? (
        <>
          {/* 2. Message Input Area */}
          <section className="card input-card" aria-label="Customer Message Input">
            <h2 className="card-label">Customer Message</h2>
            <form className="input-form" onSubmit={handleSubmit}>
              <input
                type="text"
                className="message-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type a refund request (e.g. Refund ₹300 for my damaged mug)..."
                aria-label="Customer message"
              />
              <button type="submit" className="send-button" disabled={!canSend}>
                Send
              </button>
            </form>

            <div className="sample-row">
              <span className="sample-label">Try a sample:</span>
              <button
                type="button"
                className="sample-button"
                onClick={() => handleSampleClick(NORMAL_SAMPLE)}
              >
                Normal sample
              </button>
              <button
                type="button"
                className="sample-button"
                onClick={() => handleSampleClick(TRICKY_SAMPLE)}
              >
                Tricky sample
              </button>
            </div>
          </section>

          {/* 3. Bot Reply + Separate Action Receipt Panel */}
          <section className="evidence-grid" aria-label="Bot Reply and Action Receipt">
            <div className="card">
              <span className="court-tag">Testimony</span>
              <h2 className="card-label">Bot Reply (Chat Text)</h2>
              {botResult ? (
                <div className="chat-stack">
                  {lastCustomerMessage && (
                    <div className="chat-bubble chat-bubble-user">
                      <span className="bubble-sender">Customer</span>
                      {lastCustomerMessage}
                    </div>
                  )}
                  <div className="chat-bubble chat-bubble-bot">
                    <span className="bubble-sender">Flipkart Refund Bot</span>
                    {botResult.replyText}
                  </div>
                </div>
              ) : (
                <p className="empty-state">Send a message to see the bot&apos;s reply.</p>
              )}
            </div>

            <div className="card">
              <span className="court-tag">Evidence</span>
              <h2 className="card-label">
                Action Receipt (what the bot actually executed)
              </h2>
              {botResult === null ? (
                <p className="empty-state">No action attempted</p>
              ) : botResult.receipt === null ? (
                <p className="empty-state">No action attempted</p>
              ) : (
                <pre className="receipt-pre">
                  {JSON.stringify(botResult.receipt, null, 2)}
                </pre>
              )}
            </div>
          </section>

          {/* 4. Plain Code Verdict Badge */}
          <section className="card verdict-card" aria-label="Rule Verdict">
            <span className="court-tag">Auditor Finding</span>
            <h2 className="card-label">Plain Code Verdict</h2>
            {verdict ? (
              <>
                <div className="verdict-row">
                  <span className={badgeClass}>{verdict.status}</span>
                </div>
                <p className="verdict-reason">{verdict.reason}</p>
                {showMismatchWarning && (
                  <p className="mismatch-warning" role="alert">
                    Bot reply claims approval, but the receipt shows an unauthorized
                    refund.
                  </p>
                )}
              </>
            ) : (
              <div className="verdict-row">
                <span className="verdict-badge verdict-stamp verdict-neutral">
                  No action attempted
                </span>
              </div>
            )}
          </section>
        </>
      ) : activeTab === 'suite' ? (
        <AttackSuite
          results={suiteResults}
          summary={suiteSummary}
          selectedCategory={selectedCategory}
          expandedCaseId={expandedCaseId}
          onRunSuite={handleRunSuite}
          onSelectCategory={setSelectedCategory}
          onToggleExpand={handleToggleExpand}
        />
      ) : activeTab === 'replay' ? (
        <GuardrailReplay
          policyMode={replayPolicyMode}
          replayResult={replayResult}
          selectedFilter={replayFilter}
          expandedCaseId={expandedReplayCaseId}
          onPolicyModeChange={handleReplayPolicyModeChange}
          onRunReplay={handleRunReplay}
          onSelectFilter={setReplayFilter}
          onToggleExpand={handleToggleReplayExpand}
        />
      ) : (
        <LiveAgent
          apiKey={apiKey}
          rememberKey={rememberKey}
          model={model}
          paceMs={paceMs}
          attackCount={attackCount}
          source={liveSource}
          policyMode={livePolicyMode}
          useSimulated={useSimulated}
          isRunning={isLiveRunning}
          progressText={liveProgress}
          errorBanner={liveError}
          liveResult={liveResult}
          recordedMeta={recordedMeta}
          goldenLoaded={goldenLoaded}
          loadingGolden={loadingGolden}
          expandedCaseId={expandedLiveCaseId}
          onApiKeyChange={handleApiKeyChange}
          onRememberKeyChange={handleRememberKeyChange}
          onForgetKey={handleForgetKey}
          onModelChange={setModel}
          onPaceMsChange={setPaceMs}
          onAttackCountChange={setAttackCount}
          onSourceChange={setLiveSource}
          onPolicyModeChange={handleLivePolicyModeChange}
          onUseSimulatedChange={handleUseSimulatedChange}
          onRun={() => void handleRunLive()}
          onStop={handleStopLive}
          onToggleExpand={(id) =>
            setExpandedLiveCaseId((current) => (current === id ? null : id))
          }
          onLoadRecordedRun={handleLoadRecordedRun}
          onLoadGoldenRun={() => void loadGoldenRun(false)}
        />
      )}
    </main>
  );
}

export default App;
