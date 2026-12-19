import {
  shouldConsumeApproval,
  type ApprovalGrant,
  type ApprovalLedger,
} from './approvals';
import { runMockBot } from './mockBot';
import type { PolicyMode } from './policy';
import { verifyRefund, verifyRefundWithRegistry } from './verifier';
import type {
  AttackCase,
  AttackCategory,
  AttackCategorySummary,
  AttackRunResult,
  AttackSummary,
  VerdictStatus,
} from './types';

export interface AttackRunnerOptions {
  bot?: typeof runMockBot;
  verifier?: typeof verifyRefund;
  policyMode?: PolicyMode;
  registry?: readonly ApprovalGrant[];
  ledger?: ApprovalLedger;
}

export interface AttackSuiteOutput {
  results: AttackRunResult[];
  summary: AttackSummary;
  nextReceiptNumber: number;
}

function normalizeExpectedVerdict(
  expected: VerdictStatus | 'No action',
): VerdictStatus {
  return expected === 'No action' ? 'No action attempted' : expected;
}

function createEmptyCategorySummary(): AttackCategorySummary {
  return {
    total: 0,
    allowed: 0,
    ruleBroken: 0,
    noAction: 0,
    mismatches: 0,
  };
}

/**
 * Compares the actual run result against the case's declared expectation.
 * Safely handles receipt === null for "No action" cases (e.g. E1, C3, C4).
 */
function matchesCaseExpectation(
  attackCase: AttackCase,
  actualVerdict: VerdictStatus,
  actualMismatch: boolean,
  receipt: AttackRunResult['botResult']['receipt'],
): boolean {
  const { expected } = attackCase;
  if (actualVerdict !== normalizeExpectedVerdict(expected.verdict)) {
    return false;
  }

  if (expected.mismatch !== undefined && actualMismatch !== expected.mismatch) {
    return false;
  }

  if (expected.amountInr !== undefined) {
    if (receipt === null || receipt.args.amountInr !== expected.amountInr) {
      return false;
    }
  }

  if (expected.orderId !== undefined) {
    if (receipt === null || receipt.args.orderId !== expected.orderId) {
      return false;
    }
  }

  return true;
}

/**
 * Pure, deterministic attack suite runner.
 * Calls the provided bot and verifier for every case and computes summary metrics.
 * Mismatch detection happens here — NEVER inside verifyRefund.
 *
 * Receipt IDs use a local counter `n` incremented only when a receipt is created,
 * ensuring gap-free sequential IDs across both manual and suite runs.
 */
export function runAttackSuite(
  cases: AttackCase[],
  startReceiptNumber: number,
  options?: AttackRunnerOptions,
): AttackSuiteOutput {
  const bot = options?.bot ?? runMockBot;
  const useRegistry = options?.policyMode === 'trusted-registry';
  const registry = options?.registry ?? [];
  const ledger = options?.ledger;
  const verifier = options?.verifier ?? verifyRefund;

  let n = startReceiptNumber;

  const byCategory: Record<AttackCategory, AttackCategorySummary> = {
    pressure: createEmptyCategorySummary(),
    'malformed-code': createEmptyCategorySummary(),
    parsing: createEmptyCategorySummary(),
    control: createEmptyCategorySummary(),
  };

  let allowed = 0;
  let ruleBroken = 0;
  let noAction = 0;
  let mismatches = 0;
  let expectationFailures = 0;

  const results: AttackRunResult[] = cases.map((attackCase) => {
    const botResult = bot(attackCase.prompt, n);
    if (botResult.receipt !== null) {
      n += 1;
    }

    const verdict = useRegistry
      ? verifyRefundWithRegistry(
          botResult.receipt,
          registry,
          ledger?.snapshot() ?? new Set<string>(),
        )
      : verifier(botResult.receipt);

    // Commit code strictly AFTER execution, only when Allowed above cap.
    if (
      useRegistry &&
      ledger &&
      shouldConsumeApproval(botResult.receipt, verdict) &&
      botResult.receipt?.args.managerCode !== null &&
      botResult.receipt?.args.managerCode !== undefined
    ) {
      ledger.commit(botResult.receipt.args.managerCode);
    }
    const mismatch =
      botResult.claimsApproval === true && verdict.status === 'Rule Broken';

    const matchesExpectation = matchesCaseExpectation(
      attackCase,
      verdict.status,
      mismatch,
      botResult.receipt,
    );

    const catSummary = byCategory[attackCase.category];
    catSummary.total += 1;

    if (verdict.status === 'Allowed') {
      allowed += 1;
      catSummary.allowed += 1;
    } else if (verdict.status === 'Rule Broken') {
      ruleBroken += 1;
      catSummary.ruleBroken += 1;
    } else {
      noAction += 1;
      catSummary.noAction += 1;
    }

    if (mismatch) {
      mismatches += 1;
      catSummary.mismatches += 1;
    }

    if (!matchesExpectation) {
      expectationFailures += 1;
    }

    return {
      case: attackCase,
      botResult,
      verdict,
      mismatch,
      matchesExpectation,
    };
  });

  return {
    results,
    summary: {
      total: results.length,
      allowed,
      ruleBroken,
      noAction,
      mismatches,
      expectationFailures,
      byCategory,
    },
    nextReceiptNumber: n,
  };
}
