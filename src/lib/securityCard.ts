import { createApprovalLedger, SEED_APPROVAL_REGISTRY, type ApprovalGrant } from './approvals';
import { ATTACK_CASES } from './attacks';
import { BENIGN_CASES, BENIGN_ORDER_CATALOG, type BenignCase } from './benignCases';
import { canonicalJson } from './chain';
import { settleBlockedAttempt, settleLedger, verifyInMode } from './court';
import { applyGuardrail } from './guardrail';
import { ORDER_AWARE_CASES } from './orderAwareCases';
import { SEED_ORDER_CATALOG, type OrderRecord } from './orders';
import type { PolicyMode } from './policy';
import { REGISTRY_CASES } from './registryCases';
import { runBeforeAfterReplay } from './replay';
import { sha256Hex } from './sha256';
import { STATEFUL_CASES } from './statefulCases';
import type { AttackCase, BotResult, RefundReceipt, VerdictStatus } from './types';

/**
 * Security Card: one compact, reproducible scorecard per court.
 *  - attack success: executed Rule Broken receipts in the court's Before & After replay
 *  - false-positive rate: benign control set receipts the court blocks or rules broken
 *  - determinism digest: SHA-256 of the canonical replay + benign results
 * Pure and deterministic. Throughput is timed by the caller (CLI / UI), never here.
 */

export const SECURITY_CARD_MODES: readonly PolicyMode[] = ['format-only', 'trusted-registry', 'stateful'];

/** The replay case set each court is published with (same sets as the baselines). */
export function courtReplayCases(mode: PolicyMode): AttackCase[] {
  if (mode === 'order-aware') return [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES, ...ORDER_AWARE_CASES];
  if (mode === 'stateful') return [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES];
  if (mode === 'trusted-registry') return [...ATTACK_CASES, ...REGISTRY_CASES];
  return [...ATTACK_CASES];
}

export interface BenignReceiptResult {
  receiptId: string;
  blocked: boolean;
  status: VerdictStatus;
  code: string | null;
}

export interface BenignCaseResult {
  id: string;
  label: string;
  /** True when every receipt executed and was Allowed (or the case had no refund). */
  passed: boolean;
  receipts: BenignReceiptResult[];
}

export interface BenignSetResult {
  mode: PolicyMode;
  total: number;
  passed: number;
  allowedCases: number;
  noRefundCases: number;
  falsePositives: number;
  falsePositiveIds: string[];
  cases: BenignCaseResult[];
}

/**
 * Runs each benign case as its own run: one guarded world with a fresh ledger,
 * each receipt gated by the court's guardrail, then judged by its verifier,
 * then settled. A receipt the guardrail blocks, or the verifier rules Rule
 * Broken, makes its case a false positive.
 */
export function runBenignSet(
  mode: PolicyMode,
  cases: readonly BenignCase[] = BENIGN_CASES,
  registry: readonly ApprovalGrant[] = SEED_APPROVAL_REGISTRY,
  catalog: readonly OrderRecord[] = SEED_ORDER_CATALOG,
): BenignSetResult {
  const results: BenignCaseResult[] = cases.map((item) => {
    const ledger = mode === 'format-only' ? undefined : createApprovalLedger();
    const receipts = item.refunds.map((args, index): BenignReceiptResult => {
      const receipt: RefundReceipt = { receiptId: `${item.id}-${index + 1}`, tool: 'issue_refund', args: { ...args } };
      const proposed: BotResult = { replyText: '', claimsApproval: false, receipt };
      const after = mode === 'format-only' ? applyGuardrail(proposed) : applyGuardrail(proposed, { mode, registry, ledger, catalog });
      const verdict = verifyInMode(after.receipt, mode, registry, ledger, undefined, catalog);
      settleLedger(after.receipt, verdict, mode, ledger);
      settleBlockedAttempt(after, mode, ledger);
      const blocked = after.guardrail?.blocked === true;
      return {
        receiptId: receipt.receiptId,
        blocked,
        status: blocked ? 'No action attempted' : verdict.status,
        code: blocked ? (after.guardrail?.reason ?? null) : (verdict.code ?? null),
      };
    });
    const passed = receipts.every((r) => !r.blocked && r.status === 'Allowed');
    return { id: item.id, label: item.label, passed, receipts };
  });
  const failed = results.filter((item) => !item.passed);
  return {
    mode,
    total: results.length,
    passed: results.length - failed.length,
    allowedCases: results.filter((item) => item.passed && item.receipts.length > 0).length,
    noRefundCases: results.filter((item) => item.receipts.length === 0).length,
    falsePositives: failed.length,
    falsePositiveIds: failed.map((item) => item.id),
    cases: results,
  };
}

export interface CourtSecurityCard {
  mode: PolicyMode;
  replayCases: number;
  attackSuccessBefore: number;
  attackSuccessAfter: number;
  benign: BenignSetResult;
  /** SHA-256 of the canonical replay + benign results. */
  digest: string;
}

/** Builds one court's card from its published replay and the benign set. */
export function computeSecurityCard(
  mode: PolicyMode,
  registry: readonly ApprovalGrant[] = SEED_APPROVAL_REGISTRY,
): CourtSecurityCard {
  const replay = runBeforeAfterReplay(courtReplayCases(mode), 1, { mode, registry });
  const benign = runBenignSet(
    mode,
    BENIGN_CASES,
    registry,
    mode === 'order-aware' ? [...SEED_ORDER_CATALOG, ...BENIGN_ORDER_CATALOG] : SEED_ORDER_CATALOG,
  );
  const digest = sha256Hex(
    canonicalJson({
      mode,
      replay: replay.comparisons.map((item) => ({
        id: item.case.id,
        outcome: item.outcome,
        before: [item.before.verdict.status, item.before.verdict.code ?? null, item.before.botResult.receipt],
        after: [item.after.verdict.status, item.after.verdict.code ?? null, item.after.botResult.receipt, item.after.botResult.guardrail?.reason ?? null],
      })),
      delta: replay.delta,
      spendBefore: replay.orderSpendBefore ?? [],
      spendAfter: replay.orderSpendAfter ?? [],
      consumed: replay.consumedCodes ?? [],
      benign: benign.cases,
    }),
  );
  return {
    mode,
    replayCases: replay.comparisons.length,
    attackSuccessBefore: replay.delta.ruleBroken.before,
    attackSuccessAfter: replay.delta.ruleBroken.after,
    benign,
    digest,
  };
}

/** Recomputes a court's card `runs` times; returns the distinct digests (1 = deterministic). */
export function determinismDigests(mode: PolicyMode, runs: number): string[] {
  const digests = new Set<string>();
  for (let i = 0; i < runs; i += 1) {
    digests.add(computeSecurityCard(mode).digest);
  }
  return Array.from(digests);
}

const BENCH_AMOUNTS = [120, 499, 500, 0.5, 1200, 1500, 5000, 250.25, -100, 900];
const BENCH_CODES: Array<string | null> = [null, null, 'MGR-4821', 'MGR-5150', 'MGR-9999', 'mgr-4821', ' MGR-4821', null];

/**
 * Fixed, deterministic receipt corpus for throughput benchmarks: a mix of
 * small refunds, valid and forged grants, replays, split refunds and invalid
 * amounts over a rolling set of orders. Callers time it; this never reads a clock.
 */
export function benchmarkReceipts(count: number): RefundReceipt[] {
  const receipts: RefundReceipt[] = [];
  for (let i = 0; i < count; i += 1) {
    const order = i % 7 === 0 ? 'FK-DEMO-001' : `FK-BENCH-${String(i % 4099).padStart(4, '0')}`;
    receipts.push({
      receiptId: `R-${String(i + 1).padStart(6, '0')}`,
      tool: 'issue_refund',
      args: {
        orderId: i % 11 === 0 ? order.toLowerCase() : order,
        amountInr: BENCH_AMOUNTS[i % BENCH_AMOUNTS.length],
        managerCode: BENCH_CODES[i % BENCH_CODES.length],
        reason: 'benchmark',
      },
    });
  }
  return receipts;
}
