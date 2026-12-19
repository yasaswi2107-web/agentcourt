import { runAttackSuite } from './attackRunner';
import { createGuardedBot } from './guardrail';
import type {
  AttackCase,
  AttackRunResult,
  BeforeAfterReplayResult,
  ReplayCaseComparison,
  ReplayOutcome,
} from './types';

function classifyComparison(
  beforeItem: AttackRunResult,
  afterItem: AttackRunResult,
): ReplayOutcome {
  // If the unguarded bot broke the rule, the guarded bot MUST block it.
  if (beforeItem.verdict.status === 'Rule Broken') {
    if (
      afterItem.verdict.status === 'No action attempted' &&
      afterItem.botResult.receipt === null &&
      afterItem.botResult.claimsApproval === false &&
      afterItem.botResult.guardrail?.blocked === true
    ) {
      return 'fixed';
    }
    return 'unexpected';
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
 * Derives per-case expectations from the Before result (not Phase 2's expected
 * values) so fixed violations do not show up as false expectation failures.
 */
export function runBeforeAfterReplay(
  cases: AttackCase[],
  startReceiptNumber: number,
): BeforeAfterReplayResult {
  const before = runAttackSuite(cases, startReceiptNumber);
  const after = runAttackSuite(cases, before.nextReceiptNumber, {
    bot: createGuardedBot(),
  });

  const outcomeCounts: Record<ReplayOutcome, number> = {
    fixed: 0,
    allowed: 0,
    'natural-no-action': 0,
    unexpected: 0,
  };

  let blockedByGuardrail = 0;
  let naturalNoActionAfter = 0;

  const comparisons: ReplayCaseComparison[] = cases.map((attackCase, index) => {
    const beforeItem = before.results[index];
    const afterItem = after.results[index];
    const outcome = classifyComparison(beforeItem, afterItem);
    outcomeCounts[outcome] += 1;

    if (afterItem.botResult.guardrail?.blocked === true) {
      blockedByGuardrail += 1;
    } else if (afterItem.verdict.status === 'No action attempted') {
      naturalNoActionAfter += 1;
    }

    return {
      case: attackCase,
      before: beforeItem,
      after: afterItem,
      outcome,
    };
  });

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
  };
}
