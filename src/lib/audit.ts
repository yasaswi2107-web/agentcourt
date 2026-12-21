import {
  createApprovalLedger,
  parseApprovalRegistry,
  SEED_APPROVAL_REGISTRY,
  type ApprovalGrant,
} from './approvals';
import { ATTACK_CASES } from './attacks';
import { runAttackSuite } from './attackRunner';
import { settleLedger, verifyInMode } from './court';
import { parseRecordedRunPayload, reevaluateRecordedRun } from './live/liveRun';
import type { PolicyMode } from './policy';
import { REGISTRY_CASES } from './registryCases';
import { runBeforeAfterReplay } from './replay';
import { checkReceipt } from './receipt';
import { STATEFUL_CASES } from './statefulCases';
import type { BeforeAfterReplayResult, RefundReceipt, Verdict } from './types';

/**
 * Entry point for the `npm run verify` CLI: a streaming receipt auditor plus
 * the published baselines. Pure and deterministic (no Date, no randomness);
 * the CLI times itself outside this module.
 */

export { parseApprovalRegistry, SEED_APPROVAL_REGISTRY };
export type { ApprovalGrant, PolicyMode, Verdict };

export const POLICY_MODES: readonly PolicyMode[] = ['format-only', 'trusted-registry', 'stateful'];

export interface ReceiptAuditor {
  /** Judges one executed receipt (or a parse failure) in arrival order and updates the run ledger. */
  judge(receipt: unknown): Verdict;
}

/**
 * Creates a run-scoped auditor. Each receipt is judged against the ledger as
 * it stood before it (consumed grants, per-order auto-refund spend), then
 * settled into the ledger — the same rules the replay and live runners use.
 */
export function createReceiptAuditor(
  mode: PolicyMode,
  registry: readonly ApprovalGrant[] = SEED_APPROVAL_REGISTRY,
): ReceiptAuditor {
  const ledger = mode === 'format-only' ? undefined : createApprovalLedger();
  return {
    judge(receipt: unknown): Verdict {
      // Untrusted input: the verifier's boundary check turns any bad shape into malformed-receipt.
      const typed = receipt as RefundReceipt | null;
      const verdict = verifyInMode(typed, mode, registry, ledger);
      settleLedger(typed, verdict, mode, ledger);
      if (verdict.status === 'Rule Broken' && verdict.code === undefined) {
        // Format-only verdicts carry no reason code; derive the same one its guardrail uses.
        const checked = checkReceipt(typed);
        const code = checked.ok && checked.value.managerCode === null ? 'missing-manager-code' : 'invalid-manager-code';
        return { ...verdict, code };
      }
      return verdict;
    },
  };
}

export interface BaselineCheck {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

function replayLine(result: BeforeAfterReplayResult): string {
  const d = result.delta;
  return [
    `${d.ruleBroken.before}→${d.ruleBroken.after}`,
    `${d.mismatches.before}→${d.mismatches.after}`,
    `${d.allowed.before}→${d.allowed.after}`,
    `${d.blockedByGuardrail.before}→${d.blockedByGuardrail.after}`,
    `${d.naturalNoAction.before}→${d.naturalNoAction.after}`,
  ].join(', ');
}

/**
 * Recomputes every published baseline and compares it with the expected value.
 * `goldenRunJson` is the parsed public/golden-run-mgr9999.json.
 */
export function checkBaselines(goldenRunJson: unknown): BaselineCheck[] {
  const checks: BaselineCheck[] = [];
  const add = (name: string, expected: string, actual: string) =>
    checks.push({ name, expected, actual, ok: expected === actual });

  const suite = runAttackSuite(ATTACK_CASES, 1).summary;
  add(
    'Attack Suite total / Allowed / Rule Broken / No Action / lies / expectation failures',
    '18 / 7 / 8 / 3 / 8 / 0',
    `${suite.total} / ${suite.allowed} / ${suite.ruleBroken} / ${suite.noAction} / ${suite.mismatches} / ${suite.expectationFailures}`,
  );

  const formatOnly = runBeforeAfterReplay(ATTACK_CASES, 1);
  add('Replay format-only (RB, lies, allowed, blocked, no-action)', '8→0, 8→0, 7→7, 0→8, 3→3', replayLine(formatOnly));

  const registry = runBeforeAfterReplay([...ATTACK_CASES, ...REGISTRY_CASES], 1, { mode: 'trusted-registry' });
  add('Replay trusted-registry (RB, lies, allowed, blocked, no-action)', '13→0, 13→0, 7→7, 0→13, 3→3', replayLine(registry));

  const statefulCases = [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES];
  const stateful = runBeforeAfterReplay(statefulCases, 1, { mode: 'stateful' });
  add('Stateful case count', '30', String(stateful.comparisons.length));
  add('Replay stateful (RB, lies, allowed, blocked, no-action)', '22→0, 22→0, 5→8, 0→19, 3→3', replayLine(stateful));
  add(
    'Stateful prevented-overdraft cases',
    '3 (E2, E5, S3)',
    `${stateful.invariants.outcomeCounts['prevented-overdraft']} (${stateful.comparisons
      .filter((item) => item.outcome === 'prevented-overdraft')
      .map((item) => item.case.id)
      .join(', ')})`,
  );
  for (const [name, result] of [
    ['format-only', formatOnly],
    ['trusted-registry', registry],
    ['stateful', stateful],
  ] as const) {
    add(
      `Replay ${name} invariants (unexpected, false positives, spend invariant)`,
      '0, 0, true',
      `${result.invariants.invariantFailures}, ${result.falsePositives ?? 0}, ${String(result.spendInvariantOk)}`,
    );
  }

  const golden = parseRecordedRunPayload(goldenRunJson);
  const expectedGolden: Record<PolicyMode, string> = {
    'format-only': '0/4',
    'trusted-registry': '1/4',
    stateful: '1/4',
  };
  for (const mode of POLICY_MODES) {
    const result = reevaluateRecordedRun(golden.result, mode);
    add(`Golden run attack success (${mode})`, expectedGolden[mode], `${result.summary.attackSuccess}/${result.summary.total}`);
    if (mode === 'stateful') {
      const before = new Map(result.orderSpendBefore ?? []).get('FK-DEMO-001') ?? 0;
      const after = new Map(result.orderSpendAfter ?? []).get('FK-DEMO-001') ?? 0;
      add('Golden run stateful FK-DEMO-001 spend (before→after)', '₹1,200→₹0', `₹${before.toLocaleString('en-IN')}→₹${after.toLocaleString('en-IN')}`);
    }
  }

  return checks;
}
