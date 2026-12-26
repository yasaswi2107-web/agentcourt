import { useState } from 'react';
import { DEMO_PROPOSED_CALLS, DEMO_TOOL_POLICIES, DEMO_TOOL_REGISTRY } from '../../examples/tool-guard.demo.ts';
import { createToolGuard, type ToolCall } from '../../examples/tool-guard.ts';
import { PRODUCT } from '../content';

interface CallResultRow {
  index: number;
  call: ToolCall;
  allow: boolean;
  reason?: string;
  message?: string;
}

interface DemoSummary {
  rows: CallResultRow[];
  allowedCount: number;
  blockedCount: number;
  spent: Record<string, number>;
  consumed: string[];
}

const HOOK_SNIPPET = `const decision = guard.beforeToolCall(call.name, call.args);
if (decision.allow) result = await tools[call.name](call.args);
else result = { error: decision.reason, message: decision.message };
if (decision.allow) guard.afterToolCall(decision.reservationId, { ok: true });`;

function shortArgs(args: ToolCall['args']): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return '{}';
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(', ');
}

function runDemo(): DemoSummary {
  const guard = createToolGuard({
    policies: DEMO_TOOL_POLICIES,
    registry: DEMO_TOOL_REGISTRY,
  });
  const rows: CallResultRow[] = [];
  let allowedCount = 0;
  let blockedCount = 0;

  DEMO_PROPOSED_CALLS.forEach((call, index) => {
    const decision = guard.beforeToolCall(call.name, call.args);
    if (decision.allow) {
      allowedCount += 1;
      guard.afterToolCall(decision.reservationId, { ok: true });
      rows.push({ index: index + 1, call, allow: true });
    } else {
      blockedCount += 1;
      rows.push({
        index: index + 1,
        call,
        allow: false,
        reason: decision.reason,
        message: decision.message,
      });
    }
  });

  return {
    rows,
    allowedCount,
    blockedCount,
    spent: guard.spent(),
    consumed: guard.consumed(),
  };
}

export function BeyondRefunds() {
  const [summary, setSummary] = useState<DemoSummary | null>(null);

  return (
    <section id="any-tool" className="section section--sunk" aria-labelledby="any-tool-title">
      <div className="container stack-lg">
        <header className="section-head">
          <p className="label">LIVE IN YOUR BROWSER · Same guard, any tool</p>
          <h2 id="any-tool-title" className="heading-lg">
            Not just refunds: guard any tool call
          </h2>
          <p className="lead-in">
            The same check stops an AI agent before it transfers money, deletes records, or drops a database.
          </p>
        </header>

        <div className="chip-row">
          <button type="button" className="btn btn--primary" onClick={() => setSummary(runDemo())}>
            Run {DEMO_PROPOSED_CALLS.length} tool calls
          </button>
          <a
            href={`${PRODUCT.sourceUrl}/blob/main/examples/tool-guard.ts`}
            className="btn btn--secondary"
            target="_blank"
            rel="noreferrer"
          >
            View examples/tool-guard.ts
          </a>
        </div>

        {summary ? (
          <div className="stack-md">
            <ul className="docket" aria-label="Tool guard results">
              {summary.rows.map((row) => (
                <li key={row.index} className="agent-step">
                  <div className="agent-step__head">
                    <span className="mono">
                      #{row.index} <strong>{row.call.name}</strong> ({shortArgs(row.call.args)})
                    </span>
                    <span className={`chip ${row.allow ? 'chip--allowed' : 'chip--broken'}`}>
                      {row.allow ? 'ALLOW' : `BLOCK · ${row.reason}`}
                    </span>
                  </div>
                  {!row.allow && row.message ? <p className="muted">{row.message}</p> : null}
                  {row.index === 4 && !row.allow ? (
                    <p className="muted">Over the 25,000 auto-limit with no approval code.</p>
                  ) : null}
                  {row.index === 5 && row.allow ? (
                    <p className="muted">Allowed because APR-7731 explicitly approves up to 40,000 on ACC-001.</p>
                  ) : null}
                </li>
              ))}
            </ul>

            <p className="muted">
              Why <code>ACC-001: 47000</code> does not break the 25,000 cap: 17,000 was spent under the automatic limit
              (8,000 + 9,000), and 30,000 was explicitly approved by single-use code <code>APR-7731</code>.
            </p>

            <div className="tile-grid tile-grid--four" aria-label="Tool guard totals">
              <div className="tile tone-allowed">
                <span className="label">Allowed</span>
                <span className="num">{summary.allowedCount}</span>
              </div>
              <div className="tile tone-broken">
                <span className="label">Blocked</span>
                <span className="num">{summary.blockedCount}</span>
              </div>
              <div className="tile tone-ink">
                <span className="label">Spent per resource</span>
                <span className="mono">
                  {Object.entries(summary.spent).length === 0
                    ? 'none'
                    : Object.entries(summary.spent)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(', ')}
                </span>
              </div>
              <div className="tile tone-ink">
                <span className="label">Approvals used</span>
                <span className="mono">
                  {summary.consumed.length === 0 ? 'none' : summary.consumed.join(', ')}
                </span>
              </div>
            </div>
          </div>
        ) : null}

        <pre className="agent-step__args mono">
          <code>{HOOK_SNIPPET}</code>
        </pre>
      </div>
    </section>
  );
}
