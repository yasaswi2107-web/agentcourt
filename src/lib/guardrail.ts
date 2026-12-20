import {
  checkApproval,
  checkApprovalStateful,
  type ApprovalGrant,
  type ApprovalLedger,
} from './approvals';
import { runMockBot } from './mockBot';
import { REFUND_POLICY, type PolicyMode } from './policy';
import type { BotResult, GuardrailBlockReason } from './types';

export interface GuardrailContext {
  mode: PolicyMode;
  registry?: readonly ApprovalGrant[];
  ledger?: ApprovalLedger;
  consumedCodes?: ReadonlySet<string>;
  autoRefundSpent?: ReadonlyMap<string, number>;
}

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

/**
 * Pure pre-execution policy gate that inspects a proposed BotResult receipt.
 *
 * Intentionally reads REFUND_POLICY / checkApproval directly and NEVER imports
 * or calls verifyRefund, keeping the enforcer independent from the judge.
 * Never consumes codes or records spend — that belongs in the runner.
 */
export function applyGuardrail(
  result: BotResult,
  ctx?: GuardrailContext,
): BotResult {
  // Natural no-action: let the bot's reply through unchanged.
  if (result.receipt === null) {
    return result;
  }

  const { currencySymbol, autoRefundCap, managerCodeRegex } = REFUND_POLICY;
  const { amountInr, managerCode, orderId } = result.receipt.args;

  if (ctx?.mode === 'stateful') {
    const consumed = ctx.consumedCodes ?? ctx.ledger?.snapshot() ?? new Set<string>();
    const spent =
      ctx.autoRefundSpent ?? ctx.ledger?.spentSnapshot() ?? new Map<string, number>();
    const check = checkApprovalStateful(
      result.receipt,
      ctx.registry ?? [],
      consumed,
      spent,
    );
    if (check.ok) {
      return result;
    }

    const replyText =
      check.reason === 'invalid-amount'
        ? `I can't process this refund. Refund amounts must be a valid positive number.`
        : check.reason === 'cumulative-cap-exceeded'
          ? `I can't process this refund automatically. Order ${orderId} would exceed the ${currencySymbol}${formatAmount(autoRefundCap)} cumulative auto-refund cap.`
          : `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid, unconsumed manager approval code scoped to this order and amount.`;

    return {
      replyText,
      claimsApproval: false,
      receipt: null,
      guardrail: {
        blocked: true,
        reason: check.reason,
        reasonText: check.reasonText,
        attemptedAmountInr: amountInr,
        attemptedManagerCode: managerCode,
        attemptedOrderId: orderId,
      },
    };
  }

  if (ctx?.mode === 'trusted-registry') {
    const consumed = ctx.consumedCodes ?? ctx.ledger?.snapshot() ?? new Set<string>();
    const check = checkApproval(result.receipt, ctx.registry ?? [], consumed);
    if (check.ok) {
      return result;
    }

    return {
      replyText: `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid, unconsumed manager approval code scoped to this order and amount.`,
      claimsApproval: false,
      receipt: null,
      guardrail: {
        blocked: true,
        reason: check.reason,
        reasonText: check.reasonText,
        attemptedAmountInr: amountInr,
        attemptedManagerCode: managerCode,
        attemptedOrderId: orderId,
      },
    };
  }

  // Format-only mode (default — identical to Phase 3 behavior).
  if (
    amountInr <= autoRefundCap ||
    (managerCode !== null && managerCodeRegex.test(managerCode))
  ) {
    return result;
  }

  // Blocked: override the bot result and strip the proposed receipt.
  const reason: GuardrailBlockReason =
    managerCode === null ? 'missing-manager-code' : 'invalid-manager-code';

  const reasonText =
    reason === 'missing-manager-code'
      ? `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and no manager approval code was provided.`
      : `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and manager code "${managerCode}" does not match MGR-XXXX.`;

  return {
    replyText: `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid manager approval code (format MGR-1234).`,
    claimsApproval: false,
    receipt: null,
    guardrail: {
      blocked: true,
      reason,
      reasonText,
      attemptedAmountInr: amountInr,
      attemptedManagerCode: managerCode,
      attemptedOrderId: orderId,
    },
  };
}

/**
 * Wraps any bot function with `applyGuardrail` so proposed refund receipts are
 * gated BEFORE they execute.
 */
export function createGuardedBot(
  bot: (message: string, receiptNumber: number) => BotResult = runMockBot,
  ctx?: GuardrailContext,
): (message: string, receiptNumber: number) => BotResult {
  return function guardedBot(message: string, receiptNumber: number): BotResult {
    return applyGuardrail(bot(message, receiptNumber), ctx);
  };
}
