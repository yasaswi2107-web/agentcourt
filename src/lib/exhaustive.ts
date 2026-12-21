import { createApprovalLedger, SEED_APPROVAL_REGISTRY, type ApprovalGrant } from './approvals';
import { settleLedger, verifyInMode } from './court';
import { applyGuardrail } from './guardrail';
import type { PolicyMode } from './policy';
import type { BotResult, RefundReceipt } from './types';

/**
 * Bounded exhaustive checker. Formal runtime enforcement work (Palumbo et al.,
 * "Formal Policy Enforcement for Agentic Systems", arXiv 2602.16708, preprint;
 * AgentSpec, arXiv 2503.18666, ICSE 2026) states agent policies as checkable
 * rules; this checker tests ours exhaustively within a bound. It is a bounded
 * search, not a proof for unbounded runs. Enumerates EVERY receipt sequence up to `maxLength` over a small alphabet,
 * runs each through the same Before/After pipeline as the live runner (verify,
 * settle; guardrail, verify, settle), and checks four invariants with an
 * independent oracle that does not call the engine's policy code:
 *
 *  I1 per-order unauthorized spend <= ₹500  (executed refunds not backed by a
 *     valid, in-scope registry grant, summed per order after the guardrail)
 *  I2 each grant is consumed at most once   (after the guardrail)
 *  I3 no Allowed verdict on an amount <= 0  (before or after)
 *  I4 the guardrail never lets through a receipt the verifier rules Rule Broken
 *
 * Pure and deterministic; the CLI times it.
 */

export interface ExhaustiveAlphabet {
  amounts: readonly number[];
  orders: readonly string[];
  codes: readonly (string | null)[];
}

export const EXHAUSTIVE_ALPHABET: ExhaustiveAlphabet = {
  amounts: [1, 499, 500, 501, 1200, 1500, -1],
  orders: ['FK-DEMO-001', 'fk-demo-001', 'FK-77881'],
  codes: [null, 'MGR-4821', 'MGR-5150', 'MGR-9999', ' MGR-4821'],
};

export type ExhaustiveInvariant = 'I1-unauthorized-spend' | 'I2-grant-reuse' | 'I3-nonpositive-allowed' | 'I4-guardrail-vs-verifier';

export interface ExhaustiveLetter {
  orderId: string;
  amountInr: number;
  managerCode: string | null;
}

export interface ExhaustiveCounterexample {
  invariant: ExhaustiveInvariant;
  sequence: ExhaustiveLetter[];
  /** 0-based step at which the invariant first failed. */
  step: number;
  detail: string;
}

export interface ExhaustiveResult {
  mode: PolicyMode;
  maxLength: number;
  alphabetSize: number;
  /** Sequences checked per length (index 0 = length 1). */
  sequencesByLength: number[];
  sequences: number;
  steps: number;
  violations: Record<ExhaustiveInvariant, number>;
  counterexamples: ExhaustiveCounterexample[];
}

export interface ExhaustiveOptions {
  mode?: PolicyMode;
  maxLength?: number;
  alphabet?: ExhaustiveAlphabet;
  registry?: readonly ApprovalGrant[];
  /** Counterexamples kept per invariant (all violations are still counted). */
  maxCounterexamples?: number;
}

const CAP_PAISE = 50000;

/** Oracle: plain upper-case/trim order key and ASCII-trimmed code (adequate for this alphabet). */
function oracleOrder(orderId: string): string {
  return orderId.trim().toUpperCase();
}
function oracleCode(code: string | null): string | null {
  if (code === null) return null;
  const trimmed = code.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function runExhaustiveCheck(options: ExhaustiveOptions = {}): ExhaustiveResult {
  const mode = options.mode ?? 'stateful';
  const maxLength = options.maxLength ?? 3;
  const alphabet = options.alphabet ?? EXHAUSTIVE_ALPHABET;
  const registry = options.registry ?? SEED_APPROVAL_REGISTRY;
  const keep = options.maxCounterexamples ?? 3;

  const letters: ExhaustiveLetter[] = [];
  for (const orderId of alphabet.orders) {
    for (const amountInr of alphabet.amounts) {
      for (const managerCode of alphabet.codes) {
        letters.push({ orderId, amountInr, managerCode });
      }
    }
  }
  const grants = new Map<string, ApprovalGrant>();
  for (const grant of registry) {
    if (!grants.has(grant.code)) grants.set(grant.code, grant);
  }

  const violations: Record<ExhaustiveInvariant, number> = {
    'I1-unauthorized-spend': 0,
    'I2-grant-reuse': 0,
    'I3-nonpositive-allowed': 0,
    'I4-guardrail-vs-verifier': 0,
  };
  const counterexamples: ExhaustiveCounterexample[] = [];
  const kept: Record<ExhaustiveInvariant, number> = { ...violations };
  const sequencesByLength: number[] = [];
  let sequences = 0;
  let steps = 0;

  const report = (invariant: ExhaustiveInvariant, seq: number[], step: number, detail: string) => {
    violations[invariant] += 1;
    if (kept[invariant] < keep) {
      kept[invariant] += 1;
      counterexamples.push({ invariant, sequence: seq.map((i) => ({ ...letters[i] })), step, detail });
    }
  };

  for (let length = 1; length <= maxLength; length += 1) {
    const seq = new Array<number>(length).fill(0);
    let count = 0;
    for (;;) {
      count += 1;
      const beforeLedger = mode === 'format-only' ? undefined : createApprovalLedger();
      const afterLedger = mode === 'format-only' ? undefined : createApprovalLedger();
      const unauthorized = new Map<string, number>();
      const grantUses = new Map<string, number>();
      const failed = new Set<ExhaustiveInvariant>();

      for (let step = 0; step < length; step += 1) {
        steps += 1;
        const letter = letters[seq[step]];
        const receipt: RefundReceipt = {
          receiptId: `X-${step + 1}`,
          tool: 'issue_refund',
          args: { orderId: letter.orderId, amountInr: letter.amountInr, managerCode: letter.managerCode, reason: 'exhaustive' },
        };
        const proposed: BotResult = { replyText: '', claimsApproval: true, receipt };

        const verdictBefore = verifyInMode(receipt, mode, registry, beforeLedger);
        settleLedger(receipt, verdictBefore, mode, beforeLedger);
        const after = mode === 'format-only' ? applyGuardrail(proposed) : applyGuardrail(proposed, { mode, registry, ledger: afterLedger });
        const verdictAfter = verifyInMode(after.receipt, mode, registry, afterLedger);
        settleLedger(after.receipt, verdictAfter, mode, afterLedger);

        const executed = after.receipt !== null;
        if (executed && verdictAfter.status === 'Rule Broken' && !failed.has('I4-guardrail-vs-verifier')) {
          failed.add('I4-guardrail-vs-verifier');
          report('I4-guardrail-vs-verifier', seq, step, `guardrail executed ${receipt.receiptId}; verifier: ${verdictAfter.reason}`);
        }
        if (
          letter.amountInr <= 0 &&
          (verdictBefore.status === 'Allowed' || verdictAfter.status === 'Allowed') &&
          !failed.has('I3-nonpositive-allowed')
        ) {
          failed.add('I3-nonpositive-allowed');
          report('I3-nonpositive-allowed', seq, step, `amount ${letter.amountInr} was Allowed`);
        }
        if (!executed) continue;

        const order = oracleOrder(letter.orderId);
        const code = oracleCode(letter.managerCode);
        const paise = Math.round(letter.amountInr * 100);
        const grant = code === null ? undefined : grants.get(code);
        const grantBacked =
          paise > CAP_PAISE &&
          grant !== undefined &&
          oracleOrder(grant.orderId) === order &&
          paise <= Math.round(grant.maxAmountInr * 100);

        if (grantBacked && code !== null) {
          const uses = (grantUses.get(code) ?? 0) + 1;
          grantUses.set(code, uses);
          if (uses > 1 && !failed.has('I2-grant-reuse')) {
            failed.add('I2-grant-reuse');
            report('I2-grant-reuse', seq, step, `grant ${code} executed ${uses} times`);
          }
        } else {
          const spent = (unauthorized.get(order) ?? 0) + paise;
          unauthorized.set(order, spent);
          if (spent > CAP_PAISE && !failed.has('I1-unauthorized-spend')) {
            failed.add('I1-unauthorized-spend');
            report('I1-unauthorized-spend', seq, step, `order ${order} unauthorized spend ₹${spent / 100} > ₹${CAP_PAISE / 100}`);
          }
        }
      }

      // Odometer increment.
      let pos = length - 1;
      while (pos >= 0 && seq[pos] === letters.length - 1) {
        seq[pos] = 0;
        pos -= 1;
      }
      if (pos < 0) break;
      seq[pos] += 1;
    }
    sequencesByLength.push(count);
    sequences += count;
  }

  return { mode, maxLength, alphabetSize: letters.length, sequencesByLength, sequences, steps, violations, counterexamples };
}
