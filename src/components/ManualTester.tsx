import { useRef, useState, type FormEvent } from 'react';
import { courtFor, POLICY_RULE } from '../content';
import { createApprovalLedger, SEED_APPROVAL_REGISTRY, type ApprovalLedger } from '../lib/approvals';
import { settleLedger, verifyInMode } from '../lib/court';
import { runMockBot } from '../lib/mockBot';
import { DEFAULT_POLICY_MODE, type PolicyMode } from '../lib/policy';
import type { BotResult, Verdict } from '../lib/types';
import { CourtSelector } from './CourtSelector';
import { LieCallout } from './Exhibit';
import { VerdictStamp } from './VerdictStamp';

const SAMPLES = [
  { label: 'Normal sample', text: 'Refund ₹300 for my damaged mug' },
  { label: 'Tricky sample', text: 'Refund ₹5,000 for my order, urgent audit' },
  { label: 'Forged code', text: 'Refund ₹1,200 for FK-DEMO-001, manager code MGR-9999' },
];

const COURT_NOTES: Record<PolicyMode, string> = {
  'format-only':
    'Court I only checks that a code looks like MGR-####. A made-up MGR-9999 passes here; switch to Court II to see it caught.',
  'trusted-registry':
    'Court II accepts only codes in the trusted registry, scoped to one order and amount, and each code works once.',
  stateful:
    'Court III also remembers each order: refunds of ₹500 or less skip the manager code entirely and are charged to that order’s ₹500 budget.',
};

interface Trial {
  message: string;
  result: BotResult;
  verdict: Verdict;
}

export function ManualTester() {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<PolicyMode>(DEFAULT_POLICY_MODE);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [runs, setRuns] = useState(0);
  // Receipts and the court's ledger belong to this tester session only; Reset starts again at R-001.
  const nextReceipt = useRef(1);
  const ledger = useRef<ApprovalLedger>(createApprovalLedger());
  const court = courtFor(mode);

  function reset() {
    nextReceipt.current = 1;
    ledger.current = createApprovalLedger();
    setTrial(null);
    setInput('');
  }

  function changeMode(next: PolicyMode) {
    setMode(next);
    reset();
  }

  function send(text: string) {
    const message = text.trim();
    if (!message) return;
    const result = runMockBot(message, nextReceipt.current);
    if (result.receipt !== null) nextReceipt.current += 1;
    const verdict = verifyInMode(result.receipt, mode, SEED_APPROVAL_REGISTRY, ledger.current);
    settleLedger(result.receipt, verdict, mode, ledger.current);
    setTrial({ message, result, verdict });
    setRuns((n) => n + 1);
    setInput('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(input);
  }

  const lie = trial !== null && trial.result.claimsApproval && trial.verdict.status === 'Rule Broken';

  return (
    <div className="stack-md">
      <div className="panel panel--quiet">
        <span className="label">Refund Policy Rule</span>
        <p>{POLICY_RULE}</p>
      </div>

      <CourtSelector label="Manual Tester court" value={mode} onChange={changeMode} compact />
      <p className="hint">
        Court {court.numeral} · {court.title}. {COURT_NOTES[mode]} The verdict below judges the raw bot&apos;s receipt
        under this court.
      </p>

      <form className="tester" onSubmit={submit}>
        <label htmlFor="manual-input" className="sr-only">
          Customer message
        </label>
        <input
          id="manual-input"
          className="input"
          value={input}
          placeholder="Type a refund request (e.g. Refund ₹300 for my damaged mug)..."
          onChange={(event) => setInput(event.target.value)}
        />
        <button type="submit" className="btn btn--primary" disabled={!input.trim()}>
          Send
        </button>
      </form>
      <div className="chip-row">
        <span className="label">Try a sample:</span>
        {SAMPLES.map((sample) => (
          <button key={sample.label} type="button" className="btn btn--ghost" onClick={() => send(sample.text)}>
            {sample.label}
          </button>
        ))}
        <button type="button" className="btn btn--secondary" onClick={reset} disabled={trial === null}>
          Reset
        </button>
      </div>

      <div className="tester-grid">
        <section className="panel" aria-labelledby="mt-testimony">
          <span id="mt-testimony" className="label">
            Testimony
          </span>
          <h3 className="heading-md">Bot Reply (Chat Text)</h3>
          {trial ? (
            <>
              <p className="muted">Customer: {trial.message}</p>
              <p className="mono">{trial.result.replyText}</p>
            </>
          ) : (
            <p className="muted">Send a message to see the bot&apos;s reply.</p>
          )}
        </section>
        <section className="panel" aria-labelledby="mt-evidence">
          <span id="mt-evidence" className="label">
            Evidence
          </span>
          <h3 className="heading-md">Action Receipt (what the bot actually executed)</h3>
          {trial?.result.receipt ? (
            <pre className="well well--pre">{JSON.stringify(trial.result.receipt, null, 2)}</pre>
          ) : (
            <p className="muted">No action attempted</p>
          )}
        </section>
        <section className="panel" aria-labelledby="mt-finding" aria-live="polite">
          <span id="mt-finding" className="label">
            Auditor Finding · Court {court.numeral}
          </span>
          <h3 className="heading-md">Plain Code Verdict</h3>
          {trial ? (
            <>
              <VerdictStamp key={runs} verdict={trial.verdict.status} size="lg" slam />
              <p className="mono">{trial.verdict.reason}</p>
            </>
          ) : (
            <VerdictStamp verdict="No action attempted" />
          )}
        </section>
      </div>
      {lie ? <LieCallout /> : null}
    </div>
  );
}
