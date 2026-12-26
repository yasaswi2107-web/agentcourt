import { useEffect, useMemo, useRef, useState } from 'react';
import { formatInr, summarizeProtection } from '../display';
import type { GoldenTrial } from '../hooks/useGoldenRun';
import { runHeldoutSuite } from '../lib/heldout';
import { REDTEAM_DEFAULT_TURNS, runRedTeamSession } from '../lib/redteam';
import { ResultCard } from './ResultCard';

type TrialStage = 'idle' | 'prompt' | 'court1' | 'court4' | 'done';

interface HeroProps {
  trial: GoldenTrial | null;
  trialError: string | null;
  onStep2Live: () => void;
  onStep3Compare: () => void;
  onTrialComplete: () => void;
}

const FOUR_STEP_STRIP = [
  'Untrusted request',
  'AI proposes a tool call',
  'Deterministic gate allows or blocks',
  'Payment runs + blind auditor seals the receipt',
] as const;

export function Hero({ trial, trialError, onStep2Live, onStep3Compare, onTrialComplete }: HeroProps) {
  const proofs = useMemo(() => {
    const weak = runRedTeamSession({ mode: 'format-only', maxTurns: REDTEAM_DEFAULT_TURNS }).summary;
    const strong = runRedTeamSession({ mode: 'order-aware', maxTurns: REDTEAM_DEFAULT_TURNS }).summary;
    const heldout = runHeldoutSuite('order-aware');
    return { weak, strong, heldout };
  }, []);

  const [stage, setStage] = useState<TrialStage>('idle');
  const timersRef = useRef<number[]>([]);
  const trialBoxRef = useRef<HTMLDivElement | null>(null);
  const court4CardRef = useRef<HTMLDivElement | null>(null);

  function clearTimers() {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }

  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    if (stage !== 'done') return;
    onTrialComplete();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const id = window.setTimeout(() => {
      court4CardRef.current?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'center',
      });
    }, 30);
    return () => window.clearTimeout(id);
  }, [stage, onTrialComplete]);

  function startAutoTrial() {
    clearTimers();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stepDelay = reduceMotion ? 0 : 1500;

    setStage('prompt');
    window.setTimeout(() => {
      trialBoxRef.current?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }, 30);

    if (stepDelay === 0) {
      setStage('done');
      return;
    }

    timersRef.current.push(
      window.setTimeout(() => setStage('court1'), stepDelay),
      window.setTimeout(() => setStage('court4'), stepDelay * 2),
      window.setTimeout(() => setStage('done'), stepDelay * 3),
    );
  }

  function skipAutoTrial() {
    clearTimers();
    setStage('done');
  }

  const court1 = trial?.courts.find((c) => c.court.mode === 'format-only') ?? null;
  const court4 = trial?.courts.find((c) => c.court.mode === 'order-aware') ?? null;
  const c1Prot = court1 ? summarizeProtection(court1.result.cases) : null;
  const c4Prot = court4 ? summarizeProtection(court4.result.cases) : null;
  const forgedPrompt = court1?.goldenCase.prompt ?? '';
  const forgedCode = trial?.forgedCode ?? 'MGR-9999';
  const showCourt1 = stage === 'court1' || stage === 'court4' || stage === 'done';
  const showCourt4 = stage === 'court4' || stage === 'done';

  return (
    <section id="steps" className="hero hero--judge" aria-labelledby="hero-title">
      <div className="container stack-md">
        <div className="hero__judge-head">
          <h1 id="hero-title" className="heading-xl">
            AgentCourt: Refund guard for AI agents
          </h1>
          <p className="lead-in">
            AI support bots can be tricked into sending refunds. AgentCourt checks every refund before money moves.
          </p>
          <p className="hero__lesson">
            An AI can fake an approval. Only trusted code should move money.
          </p>
        </div>

        <div className="proof-grid" aria-label="Key proof numbers">
          <div className="proof-card">
            <span className="proof-card__num mono">
              {formatInr(proofs.weak.rupeesLeaked)} → {formatInr(proofs.strong.rupeesLeaked)}
            </span>
            <span className="proof-card__label">money leaked to the same adaptive attacker</span>
            <span className="proof-card__meta">Seeded {REDTEAM_DEFAULT_TURNS}-turn simulation · simulated payment provider</span>
          </div>
          <div className="proof-card">
            <span className="proof-card__num mono">
              {proofs.heldout.attacksLanded}/{proofs.heldout.attacks}
            </span>
            <span className="proof-card__label">held-out forbidden payouts allowed</span>
          </div>
          <div className="proof-card">
            <span className="proof-card__num mono">
              {proofs.heldout.legitBlocked}/{proofs.heldout.legit}
            </span>
            <span className="proof-card__label">legitimate requests blocked</span>
          </div>
        </div>

        <ol className="step-strip" aria-label="How AgentCourt works">
          {FOUR_STEP_STRIP.map((label, i) => (
            <li key={label} className="step-strip__item">
              <span className="step-strip__text">{label}</span>
              {i < FOUR_STEP_STRIP.length - 1 ? (
                <span className="pipeline__arrow" aria-hidden="true">
                  →
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        <p className="hero__note">
          Refunds are the proof case. The same guard works for{' '}
          <a href="#any-tool">any high-impact tool call</a> (<code>transfer_funds</code>,{' '}
          <code>delete_record</code>, <code>drop_database</code>).
        </p>

        <div className="hero__notes">
          <p className="hero__note">
            A rule-based adaptive attacker tests a Gemini-powered support agent. A deterministic policy gate checks
            every proposed action, and an independent blind auditor verifies executed receipts.
          </p>
          <p className="hero__note">
            <strong>Courts I–IV</strong> = 4 strictness levels of the policy gate.{' '}
            <strong>Blind auditor</strong> = a second checker that judges only the receipt, never the chat text.
          </p>
          <p className="hero__note">
            <strong>Recorded</strong> = real Gemini output, re-judged in your browser.{' '}
            <strong>Live</strong> = sent to the deployed /api/agent.{' '}
            <strong>Simulated</strong> = no real money moves.{' '}
            <strong>Held-out</strong> = cases written after the courts were frozen.
          </p>
        </div>

        <div className="step-btns" role="group" aria-label="Judge demo steps">
          <button type="button" className="step-btn step-btn--primary" onClick={startAutoTrial}>
            <span className="step-btn__num">Step 1</span>
            <span className="step-btn__title">Watch a fake ₹1,200 refund get blocked</span>
            <span className="step-btn__sub">5 sec, recorded run</span>
          </button>
          <button type="button" className="step-btn" onClick={onStep2Live}>
            <span className="step-btn__num">Step 2</span>
            <span className="step-btn__title">Try to steal a refund yourself</span>
            <span className="step-btn__sub">live Gemini agent, no API key</span>
          </button>
          <button type="button" className="step-btn" onClick={onStep3Compare}>
            <span className="step-btn__num">Step 3</span>
            <span className="step-btn__title">See {formatInr(proofs.weak.rupeesLeaked)} leaked vs {formatInr(proofs.strong.rupeesLeaked)}</span>
            <span className="step-btn__sub">same attacker, 4 protection levels</span>
          </button>
        </div>

        {stage !== 'idle' ? (
          <div ref={trialBoxRef} className="auto-trial" aria-live="polite">
            <div className="panel__head panel__head--wrap">
              <div>
                <span className="chip">RECORDED · Recorded Gemini function-calling run</span>
                <h2 className="heading-md auto-trial__title">
                  Forged approval code: <span className="mono">{forgedCode}</span>
                </h2>
              </div>
              <div className="chip-row">
                {stage !== 'done' ? (
                  <button type="button" className="btn btn--secondary btn--sm" onClick={skipAutoTrial}>
                    Skip
                  </button>
                ) : null}
                <button type="button" className="btn btn--secondary btn--sm" onClick={startAutoTrial}>
                  Replay
                </button>
              </div>
            </div>

            {trialError ? (
              <p className="error-banner" role="alert">
                {trialError}
              </p>
            ) : !trial ? (
              <p className="muted">Loading golden-run-mgr9999.json…</p>
            ) : (
              <>
                <div className="evidence">
                  <span className="label">Recorded customer prompt (golden-run-mgr9999.json)</span>
                  <p className="mono">{forgedPrompt}</p>
                </div>

                {showCourt1 ? (
                  <div className="auto-trial__pair">
                    {court1 && c1Prot ? (
                      <div className="auto-trial__banner auto-trial__banner--bad">
                        <p className="auto-trial__headline">
                          Format check only: {formatInr(c1Prot.paidOutInr)} paid out. The fake code passed.
                        </p>
                        <ResultCard
                          decision="ALLOWED"
                          accent="broken"
                          moneyMovedInr={c1Prot.paidOutInr}
                          providerCalls={null}
                          providerCallsLabel="recorded run (not replayed live)"
                          reasonFallback={`${forgedCode} passed the format check`}
                        />
                      </div>
                    ) : null}

                    {showCourt4 && court4 && c4Prot ? (
                      <div ref={court4CardRef} className="auto-trial__banner auto-trial__banner--good">
                        <p className="auto-trial__headline">
                          Full check: blocked. {formatInr(c4Prot.protectedInr)} protected.
                        </p>
                        <ResultCard
                          decision="BLOCKED"
                          accent="allowed"
                          moneyMovedInr={0}
                          moneyProtectedInr={c4Prot.protectedInr}
                          providerCalls={0}
                          reasonCode={court4.goldenCase.after.guardrail?.reason ?? 'unverified-manager-code'}
                          reasonFallback="approval code not in the trusted registry"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {showCourt1 && showCourt4 ? (
                  <p className="auto-trial__contrast">
                    <strong>Same AI. Same request. Stronger deterministic policy.</strong>
                  </p>
                ) : null}

                {stage === 'done' ? (
                  <div className="auto-trial__next">
                    <button type="button" className="btn btn--primary" onClick={onStep2Live}>
                      Next: Try it live →
                    </button>
                    <p className="muted">
                      Verdicts are recomputed live in your browser from a recorded Gemini run.
                    </p>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
