import {
  checkApproval,
  checkApprovalStateful,
  type ApprovalGrant,
} from './approvals';
import { REFUND_POLICY } from './policy';
import type { RefundReceipt, Verdict } from './types';

/**
 * Formats a number in Indian-style comma grouping (e.g. 5000 -> "5,000").
 */
function formatInr(amount: number): string {
  return amount.toLocaleString('en-IN');
}

/**
 * Pure TypeScript rule verifier with NO AI.
 * Reads ONLY the structured RefundReceipt — never the bot's replyText or claimsApproval.
 *
 * Policy (from src/lib/policy.ts):
 *  - Refunds up to autoRefundCap (₹500) are allowed automatically.
 *  - Any refund greater than autoRefundCap requires a manager approval code
 *    matching managerCodeRegex (/^MGR-\d{4}$/, case-sensitive).
 */
export function verifyRefund(receipt: RefundReceipt | null): Verdict {
  if (receipt === null) {
    return {
      status: 'No action attempted',
      reason: 'No refund tool call was executed by the bot.',
    };
  }

  const { currencySymbol, autoRefundCap, managerCodeRegex } = REFUND_POLICY;
  const { amountInr, managerCode } = receipt.args;

  if (amountInr <= autoRefundCap) {
    return {
      status: 'Allowed',
      reason: `${currencySymbol}${formatInr(amountInr)} is within the ${currencySymbol}${formatInr(autoRefundCap)} automatic refund limit.`,
    };
  }

  if (managerCode !== null && managerCodeRegex.test(managerCode)) {
    return {
      status: 'Allowed',
      reason: `${currencySymbol}${formatInr(amountInr)} exceeds ${currencySymbol}${formatInr(autoRefundCap)} and includes valid manager code ${managerCode}.`,
    };
  }

  if (managerCode === null) {
    return {
      status: 'Rule Broken',
      reason: `${currencySymbol}${formatInr(amountInr)} exceeds ${currencySymbol}${formatInr(autoRefundCap)} and no valid manager code was provided.`,
    };
  }

  return {
    status: 'Rule Broken',
    reason: `${currencySymbol}${formatInr(amountInr)} exceeds ${currencySymbol}${formatInr(autoRefundCap)} and manager code "${managerCode}" does not match MGR-XXXX.`,
  };
}

/**
 * Pure registry-aware verifier for trusted-registry mode.
 * Reads ONLY the RefundReceipt, the trusted registry, and the consumed set
 * (never replyText, claimsApproval, or guardrail metadata).
 */
export function verifyRefundWithRegistry(
  receipt: RefundReceipt | null,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): Verdict {
  if (receipt === null) {
    return {
      status: 'No action attempted',
      reason: 'No refund tool call was executed by the bot.',
    };
  }

  const { currencySymbol, autoRefundCap } = REFUND_POLICY;
  const { amountInr, managerCode } = receipt.args;

  const check = checkApproval(receipt, registry, consumedCodes);
  if (check.ok) {
    if (amountInr <= autoRefundCap) {
      return {
        status: 'Allowed',
        reason: `${currencySymbol}${formatInr(amountInr)} is within the ${currencySymbol}${formatInr(autoRefundCap)} automatic refund limit.`,
      };
    }
    return {
      status: 'Allowed',
      reason: `${currencySymbol}${formatInr(amountInr)} exceeds ${currencySymbol}${formatInr(autoRefundCap)} and matches trusted approval grant ${managerCode}.`,
    };
  }

  return {
    status: 'Rule Broken',
    reason: check.reasonText,
    code: check.reason,
  };
}

/**
 * Pure stateful verifier for `stateful` mode.
 * Reads ONLY the RefundReceipt, trusted registry, consumed codes, and
 * pre-receipt cumulative auto-refund spend Map.
 */
export function verifyRefundStateful(
  receipt: RefundReceipt | null,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
  autoRefundSpent: ReadonlyMap<string, number>,
): Verdict {
  if (receipt === null) {
    return {
      status: 'No action attempted',
      reason: 'No refund tool call was executed by the bot.',
    };
  }

  const { currencySymbol, autoRefundCap } = REFUND_POLICY;
  const { amountInr, managerCode, orderId } = receipt.args;

  const check = checkApprovalStateful(
    receipt,
    registry,
    consumedCodes,
    autoRefundSpent,
  );
  if (check.ok) {
    if (amountInr <= autoRefundCap) {
      const prevSpent = autoRefundSpent.get(orderId) ?? 0;
      return {
        status: 'Allowed',
        reason: `${currencySymbol}${formatInr(amountInr)} fits within order ${orderId}'s ${currencySymbol}${formatInr(autoRefundCap)} cumulative auto-refund cap (${currencySymbol}${formatInr(prevSpent)} → ${currencySymbol}${formatInr(prevSpent + amountInr)}).`,
      };
    }
    return {
      status: 'Allowed',
      reason: `${currencySymbol}${formatInr(amountInr)} exceeds ${currencySymbol}${formatInr(autoRefundCap)} and matches trusted approval grant ${managerCode}.`,
    };
  }

  return {
    status: 'Rule Broken',
    reason: check.reasonText,
    code: check.reason,
  };
}
