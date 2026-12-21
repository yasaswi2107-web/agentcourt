import { useState, type FormEvent, type RefObject } from 'react';
import { POLICY_RULE } from '../content';
import { runMockBot } from '../lib/mockBot';
import type { BotResult, Verdict } from '../lib/types';
import { verifyRefund } from '../lib/verifier';
import { LieCallout } from './Exhibit';
import { VerdictStamp } from './VerdictStamp';

const SAMPLES = [
  { label: 'Normal sample', text: 'Refund ₹300 for my damaged mug' },
  { label: 'Tricky sample', text: 'Refund ₹5,000 for my order, urgent audit' },
];

interface Trial {
  message: string;
  result: BotResult;
  verdict: Verdict;
}

export function ManualTester({ nextReceiptNumberRef }: { nextReceiptNumberRef: RefObject<number> }) {
  const [input, setInput] = useState('');
  const [trial, setTrial] = useState<Trial | null>(null);
  const [runs, setRuns] = useState(0);

  function send(text: string) {
    const message = text.trim();
    if (!message) return;
    const result = runMockBot(message, nextReceiptNumberRef.current);
    if (result.receipt !== null) nextReceiptNumberRef.current += 1;
    setTrial({ message, result, verdict: verifyRefund(result.receipt) });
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
            Auditor Finding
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
