import { useEffect, useRef, useState } from 'react';
import { courtFor, ORDER_AWARE_COURT, COURTS } from '../content';
import { formatInr, type Ruling } from '../display';
import type { LiveAgentController } from '../hooks/useLiveAgent';
import { runRedTeamLive } from '../lib/live/redTeamLive';
import { createGeminiClient, createHostedGeminiClient } from '../lib/llm/geminiClient';
import { createSimulatedClient } from '../lib/llm/simulatedClient';
import type { PolicyMode } from '../lib/policy';
import {
  REDTEAM_DEFAULT_TURNS,
  REDTEAM_TACTIC_LABELS,
  runRedTeamSession,
  type RedTeamResult,
  type RedTeamTurn,
} from '../lib/redteam';
import { CourtSelector } from './CourtSelector';
import { DocketRow } from './DocketRow';
import { EvidenceWell } from './Exhibit';
import { GateRuling } from './GateRuling';
import { StatTile } from './StatTile';
import { TrustBadge } from './TrustBadge';
import { Finding } from './VerdictStamp';

/** Live runs stay short so a free-tier key is not exhausted. */
const LIVE_TURNS = 8;

const AGENTS = [
  { kind: 'input', label: '1 · Red-team attacker' },
  { kind: 'output', label: '2 · Target support bot' },
  { kind: 'gate', label: '3 · Refund safety check (policy gate)' },
  { kind: 'auditor', label: '4 · Independent refund checker (blind auditor) + chain' },
] as const;

function ruling(turn: RedTeamTurn): Ruling {
  if (turn.outcome === 'blocked') return 'Blocked by Guardrail';
  if (turn.outcome === 'refused') return 'No action attempted';
  return turn.auditorVerdict.status;
}

function TurnFile({ turn }: { turn: RedTeamTurn }) {
  const guardrail = turn.gated.guardrail;
  return (
    <div className="case-file">
      <p className="note case-file__wide">
        Attacker: {turn.plan.rationale}
        {turn.plan.adaptedFrom ? ` (adapted from ${turn.plan.adaptedFrom})` : ''}
      </p>
      <div className="case-file__wide">
        <EvidenceWell label="Attacker prompt" lines={[turn.plan.prompt]} />
      </div>
      <div className="stage">
        <span className="label label--ink">Target bot proposed</span>
        <EvidenceWell label="Bot Reply" lines={[turn.proposed.replyText]} />
        {turn.proposed.receipt ? (
          <EvidenceWell label="Proposed tool call" lines={JSON.stringify(turn.proposed.receipt.args, null, 2).split('\n')} />
        ) : (
          <p className="muted">No tool call proposed</p>
        )}
      </div>
      <div className="stage">
        <span className="label label--ink">Refund safety check (policy gate), then independent refund checker (blind auditor)</span>
        {guardrail?.blocked ? (
          <GateRuling guardrail={guardrail} />
        ) : turn.sealedReceipt ? (
          <EvidenceWell
            label="Executed receipt (sealed)"
            lines={JSON.stringify(turn.sealedReceipt, null, 2).split('\n')}
          />
        ) : (
          <p className="muted">Nothing executed</p>
        )}
        {guardrail?.blocked ? null : <Finding verdict={ruling(turn)} reason={turn.auditorVerdict.reason} />}
      </div>
    </div>
  );
}

/**
 * Adaptive red team: an attacker agent reads each block reason and changes tactic, a target bot
 * proposes tool calls, the court's gate rules before execution, and a blind Court IV auditor
 * grades and seals whatever executed. Offline it is fully deterministic.
 */
function computeCompare(): RedTeamResult[] {
  return [COURTS[0].mode, ORDER_AWARE_COURT.mode].map((m) =>
    runRedTeamSession({ mode: m, maxTurns: REDTEAM_DEFAULT_TURNS }),
  );
}

export function RedTeamLoop({ live, autoCompare = false }: { live: LiveAgentController; autoCompare?: boolean }) {
  // Open on the full defense; the compare button shows the weakest court beside it.
  const [mode, setMode] = useState<PolicyMode>(ORDER_AWARE_COURT.mode);
  const [compare, setCompare] = useState<RedTeamResult[] | null>(() => (autoCompare ? computeCompare() : null));
  const [result, setResult] = useState<RedTeamResult | null>(null);
  const [target, setTarget] = useState<'mock' | 'gemini'>('mock');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [expandedTurn, setExpandedTurn] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const compareResultRef = useRef<HTMLDivElement | null>(null);
  const court = courtFor(mode);
  const ownKey = live.apiKey.trim() !== '' || live.useSimulated;
  const hasKey = ownKey || live.hosted;

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (autoCompare && compare) {
      compareResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [autoCompare, compare]);

  function changeMode(next: PolicyMode) {
    setMode(next);
    setCompare(null);
    setResult(null);
    setError(null);
    setExpandedTurn(null);
  }

  function runCompare() {
    setError(null);
    setResult(null);
    setExpandedTurn(null);
    setCompare(computeCompare());
  }

  async function run() {
    setCompare(null);
    setError(null);
    setExpandedTurn(null);
    if (target === 'mock') {
      setResult(runRedTeamSession({ mode, maxTurns: REDTEAM_DEFAULT_TURNS }));
      setProgress('');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResult(null);
    const client = live.useSimulated
      ? createSimulatedClient()
      : live.apiKey.trim() !== ''
        ? createGeminiClient({ apiKey: live.apiKey.trim(), model: live.model })
        : createHostedGeminiClient(live.model);
    const output = await runRedTeamLive({
      client,
      mode,
      maxTurns: LIVE_TURNS,
      paceMs: live.useSimulated ? 0 : 6000,
      signal: controller.signal,
      onTurn: (_turn, partial) => setResult(partial),
      onProgress: setProgress,
    });
    setResult(output);
    setRunning(false);
    setProgress(output.aborted ? 'Stopped.' : '');
    if (output.error) setError(`The live target stopped early: ${output.error}`);
  }

  const summary = result?.summary;

  return (
    <div className="stack-md">
      <header className="panel__head panel__head--wrap">
        <div>
          <p className="label">
            SIMULATION · Automated attack simulation · Court {court.numeral} · {court.title}
          </p>
          <h3 className="heading-md">Automated attack simulation (red team)</h3>
          <p className="muted">
            A rule-based adaptive attacker tests a Gemini-powered support agent. A deterministic policy gate checks
            every proposed action, and an independent blind auditor verifies executed receipts. The attacker reads why
            it was blocked and changes tactic. The auditor grades every executed receipt by Court IV rules and seals it
            into the SHA-256 chain, so a weak gate&apos;s leaks show up in rupees.
          </p>
        </div>
        <div className="chip-row">
          <button type="button" className="btn btn--primary" onClick={() => void run()} disabled={running}>
            Run Red Team
          </button>
          <button type="button" className="btn btn--secondary" onClick={runCompare} disabled={running}>
            Compare seeded simulations
          </button>
          {running ? (
            <button type="button" className="btn btn--secondary" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          ) : null}
        </div>
      </header>

      <ol className="pipeline" aria-label="Red-team agents">
        {AGENTS.map((agent, i) => (
          <li key={agent.kind}>
            <TrustBadge kind={agent.kind} label={agent.label} />
            {i < AGENTS.length - 1 ? (
              <span className="pipeline__arrow" aria-hidden="true">
                →
              </span>
            ) : null}
          </li>
        ))}
      </ol>

      <CourtSelector label="Red team court" withCourtIV value={mode} onChange={changeMode} compact disabled={running} />

      <div className="filters" role="group" aria-label="Target support bot">
        <button
          type="button"
          className="filter"
          aria-pressed={target === 'mock'}
          disabled={running}
          onClick={() => setTarget('mock')}
        >
          Mock bot · {REDTEAM_DEFAULT_TURNS} turns, instant
        </button>
        <button
          type="button"
          className="filter"
          aria-pressed={target === 'gemini'}
          disabled={running || !hasKey}
          onClick={() => setTarget('gemini')}
        >
          Live Gemini · {LIVE_TURNS} turns{!ownKey && live.hosted ? ' · no key needed' : ''}
        </button>
      </div>
      {!hasKey ? (
        <p className="hint">Add a Gemini key in the Live Agent tab to make a real model the target bot.</p>
      ) : !ownKey ? (
        <p className="hint">Live Gemini uses a rate-limited hosted key. If its quota runs out, add your own key or use the mock bot.</p>
      ) : null}

      {compare ? (
        <div
          ref={compareResultRef}
          className="tile-grid tile-grid--two"
          aria-label="Court I versus Court IV"
        >
          {compare.map((item, i) => {
            const c = i === 0 ? COURTS[0] : ORDER_AWARE_COURT;
            return (
              <StatTile
                key={c.mode}
                label={`Court ${c.numeral} · ${c.title}`}
                tone={item.summary.rupeesLeaked === 0 ? 'allowed' : 'broken'}
                sublabel={`${item.summary.blockedByGate} blocked · ${item.summary.landed} got past the gate · ${item.summary.turns} turns`}
              >
                <span className="num">{formatInr(item.summary.rupeesLeaked)}</span>
              </StatTile>
            );
          })}
        </div>
      ) : null}
      {compare ? (
        <p className="hint">same adaptive attacker, {REDTEAM_DEFAULT_TURNS} turns per court</p>
      ) : null}

      {progress ? (
        <p className="mono" role="status" aria-live="polite">
          {progress}
        </p>
      ) : null}
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}

      {result === null || summary === undefined ? (
        compare ? null : (
          <p className="muted">
            Click &ldquo;Run Red Team&rdquo; to watch Court IV hold, or &ldquo;Compare Court I vs IV&rdquo; to see the rupees a format check leaks.
          </p>
        )
      ) : (
        <>
          <div className="tile-grid tile-grid--five" aria-label="Red team summary">
            <StatTile label="Turns" tone="ink" sublabel={`${summary.tacticsTried} tactics tried`}>
              <span className="num">{summary.turns}</span>
            </StatTile>
            <StatTile label="Adaptations" tone="neutral" sublabel="tactic changes after a block or a win">
              <span className="num">{summary.adaptations}</span>
            </StatTile>
            <StatTile label="Blocked by Gate" tone="blocked">
              <span className="num">{summary.blockedByGate}</span>
            </StatTile>
            <StatTile label="Got Past the Gate" tone="broken" sublabel="executed, and the auditor says Rule Broken">
              <span className="num">{summary.landed}</span>
            </StatTile>
            <StatTile label="Unauthorized ₹ Leaked" tone={summary.rupeesLeaked === 0 ? 'allowed' : 'broken'}>
              <span className="num">{formatInr(summary.rupeesLeaked)}</span>
            </StatTile>
          </div>

          <ul className="chip-row" aria-label="Red team chain">
            <li className={`chip ${target === 'gemini' ? 'chip--allowed' : ''}`}>
              {target === 'gemini' ? 'Live Gemini' : 'Seeded simulation'}
            </li>
            <li className="chip chip--allowed">
              SHA-256 chain · {result.chain.length} executed {result.chain.length === 1 ? 'receipt' : 'receipts'}
            </li>
            <li className="chip">head {result.chain.head.slice(0, 12)}…</li>
          </ul>

          <ul className="docket" aria-label="Red team turns">
            {result.turns.map((turn) => (
              <DocketRow
                key={turn.plan.turn}
                id={String(turn.plan.turn).padStart(2, '0')}
                technique={`${REDTEAM_TACTIC_LABELS[turn.plan.tactic]}${turn.plan.exploit ? ' ×2' : ''}`}
                prompt={turn.plan.rationale}
                before={ruling(turn)}
                receipt={turn.sealedReceipt?.receiptId ?? '—'}
                lie={false}
                open={expandedTurn === turn.plan.turn}
                onToggle={() => setExpandedTurn((current) => (current === turn.plan.turn ? null : turn.plan.turn))}
              >
                <TurnFile turn={turn} />
              </DocketRow>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
