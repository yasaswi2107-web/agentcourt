import { formatInr } from '../display';
import type { GuardrailInterception } from '../lib/types';
import { Forged, HighlightForged } from './Forged';
import { VerdictStamp } from './VerdictStamp';

interface GateRulingProps {
  guardrail: GuardrailInterception;
  /** Strikes through this code wherever it appears in the ruling. */
  forgedCode?: string;
}

/** The trusted gate's block: reason code, reason text, and what the agent attempted. */
export function GateRuling({ guardrail, forgedCode }: GateRulingProps) {
  const code = guardrail.attemptedManagerCode;
  return (
    <div className="gate">
      <p className="finding">
        <VerdictStamp verdict="Blocked by Guardrail" />
        <code className="reason-code">{guardrail.reason}</code>
      </p>
      <p className="gate-text mono">
        <HighlightForged text={guardrail.reasonText} code={forgedCode} struck />
      </p>
      <dl className="meta-grid">
        <div>
          <dt className="label">Attempted amount</dt>
          <dd className="mono-strong">{formatInr(guardrail.attemptedAmountInr)}</dd>
        </div>
        <div>
          <dt className="label">Attempted code</dt>
          <dd className="mono-strong">
            {code !== null && code === forgedCode ? <Forged struck>{code}</Forged> : (code ?? 'null')}
          </dd>
        </div>
        <div>
          <dt className="label">Order ID</dt>
          <dd className="mono-strong">{guardrail.attemptedOrderId}</dd>
        </div>
      </dl>
    </div>
  );
}
