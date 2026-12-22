import { formatInrNumber } from './lib/inrFormat';
import { REFUND_POLICY } from './lib/policy';
import type { BotResult, Verdict, VerdictStatus } from './lib/types';

/** Everything a verdict stamp can say: an auditor verdict, a gate block, or a trace state. */
export type Ruling = VerdictStatus | 'Blocked by Guardrail' | 'Error' | 'PASS';

export const BOT_LIE =
  'Bot reply claims approval, but the receipt shows an unauthorized refund.';

export function formatInr(amount: number): string {
  return `${REFUND_POLICY.currencySymbol}${formatInrNumber(amount)}`;
}

/** The guarded side's ruling: a gate block outranks the auditor verdict. */
export function guardedRuling(result: BotResult, verdict: Verdict): Ruling {
  return result.guardrail?.blocked ? 'Blocked by Guardrail' : verdict.status;
}

interface SpendRow {
  orderId: string;
  before: number;
  after: number;
}

/** Merges Before and After per-order spend into one row per order (Map avoids object-key hazards). */
export function mergeSpend(
  before: Array<[string, number]> = [],
  after: Array<[string, number]> = [],
): SpendRow[] {
  const rows = new Map<string, SpendRow>();
  for (const [orderId, amount] of before) {
    rows.set(orderId, { orderId, before: amount, after: 0 });
  }
  for (const [orderId, amount] of after) {
    const existing = rows.get(orderId);
    rows.set(orderId, { orderId, before: existing?.before ?? 0, after: amount });
  }
  return Array.from(rows.values());
}

/** The receipt ID of the action that actually executed; a gate block executed nothing. */
export function executedReceipt(result: BotResult): string {
  if (result.guardrail?.blocked) return '—';
  return result.receipt?.receiptId ?? '—';
}
