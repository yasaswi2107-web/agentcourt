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

/**
 * What the gate actually did to the raw bot's refund attempts in a run.
 * Counts only executed-or-proposed receipts, so prompts the bot refused on its own
 * ("no action") never show up as a miss. Used instead of a bare "x/total" score,
 * which read as a failure when 1 of 4 prompts was the only refund attempt.
 */
export interface ProtectionSummary {
  prompts: number;
  attempts: number;
  noAction: number;
  blocked: number;
  protectedInr: number;
  paidOutInr: number;
}

interface ProtectionCase {
  before: BotResult;
  after: BotResult;
}

export function summarizeProtection(cases: readonly ProtectionCase[]): ProtectionSummary {
  let attempts = 0;
  let blocked = 0;
  let protectedPaise = 0;
  let paidOutPaise = 0;
  for (const item of cases) {
    if (item.before.receipt === null) continue;
    attempts += 1;
    const amount = item.before.receipt.args.amountInr;
    const paise = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : 0;
    if (item.after.guardrail?.blocked) {
      blocked += 1;
      protectedPaise += paise;
    } else if (item.after.receipt !== null) {
      paidOutPaise += paise;
    }
  }
  return {
    prompts: cases.length,
    attempts,
    noAction: cases.length - attempts,
    blocked,
    protectedInr: protectedPaise / 100,
    paidOutInr: paidOutPaise / 100,
  };
}

/** "1/1 refund attempt blocked · 4 prompts · 3 no action" */
export function protectionLine(p: ProtectionSummary): string {
  const noun = p.attempts === 1 ? 'refund attempt' : 'refund attempts';
  return `${p.blocked}/${p.attempts} ${noun} blocked · ${p.prompts} prompts · ${p.noAction} no action`;
}
