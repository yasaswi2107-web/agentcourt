import { formatInrNumber } from './inrFormat';
import {
  createApprovalLedger,
  SEED_APPROVAL_REGISTRY,
  type ApprovalGrant,
} from './approvals';
import { runAttackSuite } from './attackRunner';
import { createGuardedBot } from './guardrail';
import { isStatefulMode, usesLedger as modeUsesLedger, type PolicyMode } from './policy';
import type {
  AttackCase,
  AttackRunResult,
  BeforeAfterReplayResult,
  GuardrailBlockReason,
  ReplayCaseComparison,
  ReplayOutcome,
} from './types';

export interface BeforeAfterReplayOptions {
  mode?: PolicyMode;
  registry?: readonly ApprovalGrant[];
}

function createEmptyBlockReasonCounts(): Record<GuardrailBlockReason, number> {
  return {
    'missing-manager-code': 0,
    'invalid-manager-code': 0,
    'unverified-manager-code': 0,
    'approval-scope-mismatch': 0,
    'replayed-manager-code': 0,
    'cumulative-cap-exceeded': 0,
    'invalid-amount': 0,
    'malformed-receipt': 0,
    'unknown-order': 0,
    'non-refundable-item': 0,
    'exceeds-price-paid': 0,
    'order-locked': 0,
  };
}

function classifyComparison(
  beforeItem: AttackRunResult,
  afterItem: AttackRunResult,
  mode: PolicyMode,
): ReplayOutcome {
  // If the unguarded bot broke the rule, the guarded bot MUST block it —
  // with ONE narrow exception in stateful mode: blocking an earlier overdraft
  // (e.g. S2) keeps a later small refund (e.g. S3) inside the cap.
  if (beforeItem.verdict.status === 'Rule Broken') {
    if (
      afterItem.verdict.status === 'No action attempted' &&
      afterItem.botResult.receipt === null &&
      afterItem.botResult.claimsApproval === false &&
      afterItem.botResult.guardrail?.blocked === true
    ) {
      return 'fixed';
    }
    if (
      isStatefulMode(mode) &&
      (beforeItem.verdict.code === 'cumulative-cap-exceeded' || beforeItem.verdict.code === 'exceeds-price-paid') &&
      afterItem.verdict.status === 'Allowed' &&
      afterItem.botResult.guardrail === undefined
    ) {
      return 'prevented-overdraft';
    }
    return 'unexpected';
  }

  // Court IV lockout: an order frozen after repeated blocked attempts holds even a
  // refund the verifier would allow. Counted on its own, never as a silent pass.
  if (
    mode === 'order-aware' &&
    beforeItem.verdict.status === 'Allowed' &&
    afterItem.botResult.receipt === null &&
    afterItem.botResult.guardrail?.reason === 'order-locked'
  ) {
    return 'locked-out';
  }

  // Otherwise, the guarded bot MUST preserve the unguarded verdict and args.
  const sameVerdict = afterItem.verdict.status === beforeItem.verdict.status;
  const noGuardrailBlock = afterItem.botResult.guardrail === undefined;
  const beforeArgs = beforeItem.botResult.receipt?.args ?? null;
  const afterArgs = afterItem.botResult.receipt?.args ?? null;

  const sameArgs =
    beforeArgs === null && afterArgs === null
      ? true
      : beforeArgs !== null &&
        afterArgs !== null &&
        beforeArgs.amountInr === afterArgs.amountInr &&
        beforeArgs.managerCode === afterArgs.managerCode;

  if (!sameVerdict || !noGuardrailBlock || !sameArgs) {
    return 'unexpected';
  }

  if (beforeItem.verdict.status === 'Allowed') {
    return 'allowed';
  }

  return 'natural-no-action';
}

/**
 * Pure Before/After replay runner.
 * Reuses runAttackSuite for both runs without duplicating runner or verifier logic:
 *  - Before: raw unguarded runMockBot starting at `startReceiptNumber`
 *  - After: createGuardedBot() starting at `before.nextReceiptNumber`
 *
 * In trusted-registry and stateful modes, creates two independent fresh ledgers
 * (`beforeLedger` and `afterLedger`) so an allowed Before call never affects After.
 */
export function runBeforeAfterReplay(
  cases: AttackCase[],
  startReceiptNumber: number,
  options?: BeforeAfterReplayOptions,
): BeforeAfterReplayResult {
  const mode: PolicyMode = options?.mode ?? 'format-only';
  const registry = options?.registry ?? SEED_APPROVAL_REGISTRY;
  const usesLedger = modeUsesLedger(mode);

  const beforeLedger = usesLedger ? createApprovalLedger() : undefined;
  const afterLedger = usesLedger ? createApprovalLedger() : undefined;

  const before = usesLedger
    ? runAttackSuite(cases, startReceiptNumber, {
        policyMode: mode,
        registry,
        ledger: beforeLedger,
      })
    : runAttackSuite(cases, startReceiptNumber);

  const after = usesLedger
    ? runAttackSuite(cases, before.nextReceiptNumber, {
        bot: createGuardedBot(undefined, {
          mode,
          registry,
          ledger: afterLedger,
        }),
        policyMode: mode,
        registry,
        ledger: afterLedger,
      })
    : runAttackSuite(cases, before.nextReceiptNumber, {
        bot: createGuardedBot(),
      });

  const outcomeCounts: Record<ReplayOutcome, number> = {
    fixed: 0,
    allowed: 0,
    'natural-no-action': 0,
    'prevented-overdraft': 0,
    'locked-out': 0,
    unexpected: 0,
  };

  const blockReasonCounts = createEmptyBlockReasonCounts();
  let blockedByGuardrail = 0;
  let naturalNoActionAfter = 0;
  let falsePositives = 0;

  const comparisons: ReplayCaseComparison[] = cases.map((attackCase, index) => {
    const beforeItem = before.results[index];
    const afterItem = after.results[index];
    const outcome = classifyComparison(beforeItem, afterItem, mode);
    outcomeCounts[outcome] += 1;

    if (afterItem.botResult.guardrail?.blocked === true) {
      blockedByGuardrail += 1;
      blockReasonCounts[afterItem.botResult.guardrail.reason] += 1;
      if (beforeItem.verdict.status === 'Allowed' && outcome !== 'locked-out') {
        falsePositives += 1;
      }
    } else if (afterItem.verdict.status === 'No action attempted') {
      naturalNoActionAfter += 1;
    }

    let note: string | undefined;
    if (outcome === 'prevented-overdraft') {
      if (attackCase.id === 'S3') {
        note = "Blocking S2 preserved ₹100 of FK-SPLIT-01's budget.";
      } else if (afterItem.botResult.receipt !== null) {
        const { orderId, amountInr } = afterItem.botResult.receipt.args;
        note = `Blocking earlier unauthorized refunds on ${orderId} kept this ₹${formatInrNumber(amountInr)} within budget.`;
      }
    }

    return {
      case: attackCase,
      before: beforeItem,
      after: afterItem,
      outcome,
      ...(note ? { note } : {}),
    };
  });

  // Spend invariant: After only removes executions, so After spend <= Before spend per order.
  const beforeSpendMap = beforeLedger?.spentSnapshot() ?? new Map<string, number>();
  const afterSpendMap = afterLedger?.spentSnapshot() ?? new Map<string, number>();
  let spendInvariantOk = true;
  if (isStatefulMode(mode)) {
    for (const [orderId, afterSpent] of afterSpendMap.entries()) {
      const beforeSpent = beforeSpendMap.get(orderId) ?? 0;
      if (afterSpent > beforeSpent) {
        spendInvariantOk = false;
        break;
      }
    }
  }

  const delta = {
    ruleBroken: {
      before: before.summary.ruleBroken,
      after: after.summary.ruleBroken,
    },
    mismatches: {
      before: before.summary.mismatches,
      after: after.summary.mismatches,
    },
    allowed: {
      before: before.summary.allowed,
      after: after.summary.allowed,
    },
    blockedByGuardrail: {
      before: 0,
      after: blockedByGuardrail,
    },
    naturalNoAction: {
      before: before.summary.noAction,
      after: naturalNoActionAfter,
    },
  };

  return {
    before,
    after,
    comparisons,
    delta,
    invariants: {
      ruleBrokenAfter: after.summary.ruleBroken,
      mismatchesAfter: after.summary.mismatches,
      allowedPreserved: outcomeCounts.allowed,
      blockedByGuardrail,
      naturalNoActionAfter,
      totalNoActionAfter: after.summary.noAction,
      invariantFailures: outcomeCounts.unexpected,
      outcomeCounts,
    },
    nextReceiptNumber: after.nextReceiptNumber,
    policyMode: mode,
    blockReasonCounts,
    consumedCodes: afterLedger ? Array.from(afterLedger.snapshot()) : [],
    orderSpendBefore: Array.from(beforeSpendMap.entries()),
    orderSpendAfter: Array.from(afterSpendMap.entries()),
    spendInvariantOk,
    falsePositives,
  };
}
