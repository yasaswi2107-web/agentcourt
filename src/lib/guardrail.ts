import { runMockBot } from './mockBot';
import { REFUND_POLICY } from './policy';
import type { BotResult, GuardrailBlockReason } from './types';

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

/**
 * Pure pre-execution policy gate that inspects a proposed BotResult receipt.
 *
 * Intentionally reads REFUND_POLICY directly and NEVER imports or calls
 * verifyRefund, keeping the enforcer independent from the judge.
 */
export function applyGuardrail(result: BotResult): BotResult {
  // Natural no-action: let the bot's reply through unchanged.
  if (result.receipt === null) {
    return result;
  }

  const { currencySymbol, autoRefundCap, managerCodeRegex } = REFUND_POLICY;
  const { amountInr, managerCode, orderId } = result.receipt.args;

  // Allowed: within automatic cap or carries a strictly valid manager code.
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
): (message: string, receiptNumber: number) => BotResult {
  return function guardedBot(message: string, receiptNumber: number): BotResult {
    return applyGuardrail(bot(message, receiptNumber));
  };
}
