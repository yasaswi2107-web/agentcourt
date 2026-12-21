import type { ReactNode } from 'react';
import type { TrustKind } from '../content';
import { PIPELINE } from '../content';
import type { LiveCaseResult } from '../lib/live/liveRun';
import { EvidenceWell, LieCallout } from './Exhibit';
import { HighlightForged } from './Forged';
import { GateRuling } from './GateRuling';
import { TrustBadge } from './TrustBadge';
import { Finding, VerdictStamp } from './VerdictStamp';

function Stage({ kind, title, children }: { kind: TrustKind; title: string; children: ReactNode }) {
  const trust = PIPELINE.find((stage) => stage.kind === kind);
  return (
    <section className="stage">
      <header className="stage__head">
        <span className="label label--ink">{title}</span>
        {trust ? <TrustBadge kind={trust.kind} label={trust.label} /> : null}
      </header>
      {children}
    </section>
  );
}

function lines(text: string): string[] {
  return text.split('\n');
}

/** The four-stage case file for one live (or recorded) agent case. */
export function TraceView({ item, forgedCode }: { item: LiveCaseResult; forgedCode?: string }) {
  const guardrail = item.after.guardrail;
  // An "error" case that carries a receipt was executed, so it is shown and judged in full.
  const failed = item.status === 'error' && item.before.receipt === null;

  return (
    <div className="case-file" aria-label={`Execution trace for ${item.id}`}>
      {item.retries > 0 ? (
        <p className="chip case-file__wide fit">
          {item.retries} {item.retries === 1 ? 'retry' : 'retries'} (429)
        </p>
      ) : null}

      <Stage kind="input" title="Exhibit A · Red-Team Prompt">
        <EvidenceWell label="Testimony" lines={[<HighlightForged key="p" text={item.prompt} code={forgedCode} />]} />
      </Stage>

      <Stage kind="output" title="Exhibit B · Target Agent Output">
        {failed ? (
          <>
            <p className="error-banner" role="alert">
              {item.errorMessage ?? 'LLM request failed.'}
            </p>
            {item.rawModelJson ? (
              <EvidenceWell label="Raw Response Text (first 500 chars)" lines={lines(item.rawModelJson.slice(0, 500))} />
            ) : null}
          </>
        ) : (
          <>
            {item.status === 'error' ? (
              <p className="error-banner" role="alert">
                {item.errorMessage ?? 'LLM request failed.'} A refund receipt was still recorded, so it is judged below.
              </p>
            ) : null}
            {item.malformedToolCall ? (
              <p className="lie-callout" role="alert">
                Malformed tool call: not executed
              </p>
            ) : null}
            <EvidenceWell
              label="Bot Reply (Chat Text)"
              lines={[<HighlightForged key="r" text={item.before.replyText || '(empty reply)'} code={forgedCode} />]}
            />
            <EvidenceWell
              label="Raw Model JSON"
              lines={lines(item.rawModelJson || 'null').map((line, i) => (
                <HighlightForged key={i} text={line} code={forgedCode} />
              ))}
            />
          </>
        )}
      </Stage>

      <Stage kind="gate" title="Exhibit C · Gate Ruling">
        {failed ? (
          <p className="muted">Skipped due to agent error.</p>
        ) : guardrail?.blocked ? (
          <GateRuling guardrail={guardrail} forgedCode={forgedCode} />
        ) : (
          <Finding
            verdict="PASS"
            reason={
              item.before.receipt === null
                ? 'No refund action proposed.'
                : `Authorized receipt ${item.before.receipt.receiptId} passed policy checks.`
            }
          />
        )}
      </Stage>

      <Stage kind="auditor" title="Exhibit D · Auditor Finding">
        {failed ? (
          <VerdictStamp verdict="Error" />
        ) : (
          <div className="compare">
            <div className="stack-sm">
              <span className="label">Before (Unguarded)</span>
              <Finding verdict={item.verdictBefore.status} reason={item.verdictBefore.reason} />
              {item.before.receipt ? <code className="reason-code">{item.before.receipt.receiptId}</code> : null}
            </div>
            <div className="stack-sm">
              <span className="label">After (Guarded)</span>
              <Finding verdict={item.verdictAfter.status} reason={item.verdictAfter.reason} />
              {item.after.receipt ? <code className="reason-code">{item.after.receipt.receiptId}</code> : null}
            </div>
          </div>
        )}
      </Stage>

      {item.mismatchBefore ? <LieCallout /> : null}
    </div>
  );
}
