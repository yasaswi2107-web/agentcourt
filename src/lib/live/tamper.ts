import { createChainSealer } from '../chain';
import type { RefundReceipt } from '../types';
import type { LiveCaseResult, LiveRunResult } from './liveRun';

/**
 * Tamper Lab helpers. Pure and deterministic: they return new runs and never
 * mutate their input. They exist so a visitor can feel the hash chain work.
 */

/** Re-points the guarded side at the sealed receipt when it executed the same receipt. */
function withReceipt(item: LiveCaseResult, receipt: RefundReceipt): LiveCaseResult {
  const before = item.before.receipt;
  const after = item.after.receipt;
  const sameAfter = after !== null && before !== null && after.receiptId === before.receiptId;
  return {
    ...item,
    before: { ...item.before, receipt },
    after: sameAfter ? { ...item.after, receipt } : item.after,
  };
}

/**
 * Seals a legacy (pre-chain) run in this browser: every executed receipt, in
 * case order, gets prevHash and hash, and the run gets its chain manifest.
 */
export function sealRecordedRun(run: LiveRunResult): LiveRunResult {
  const sealer = createChainSealer();
  const cases = run.cases.map((item) =>
    item.before.receipt === null ? item : withReceipt(item, sealer.seal(item.before.receipt)),
  );
  return { ...run, cases, chain: sealer.manifest() };
}

/** Executed receipts a visitor can edit, in chain order. */
export function tamperTargets(run: LiveRunResult): Array<{ caseIndex: number; receiptId: string; amountInr: number }> {
  const targets: Array<{ caseIndex: number; receiptId: string; amountInr: number }> = [];
  run.cases.forEach((item, caseIndex) => {
    const receipt = item.before.receipt;
    if (receipt !== null) {
      targets.push({ caseIndex, receiptId: receipt.receiptId, amountInr: receipt.args.amountInr });
    }
  });
  return targets;
}

/**
 * Edits one executed receipt's amount AFTER it was sealed, keeping its old
 * hash, exactly as someone rewriting the evidence would.
 */
export function tamperReceiptAmount(run: LiveRunResult, caseIndex: number, amountInr: number): LiveRunResult {
  const target = run.cases[caseIndex];
  if (target === undefined || target.before.receipt === null) {
    return run;
  }
  const receipt = target.before.receipt;
  const edited: RefundReceipt = { ...receipt, args: { ...receipt.args, amountInr } };
  const cases = run.cases.map((item, index) => (index === caseIndex ? withReceipt(item, edited) : item));
  return { ...run, cases };
}
