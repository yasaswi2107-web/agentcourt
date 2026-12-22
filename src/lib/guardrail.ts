import { formatInrNumber } from './inrFormat';
import {
  checkApproval,
  checkApprovalStateful,
  type ApprovalGrant,
  type ApprovalLedger,
} from './approvals';
import { runMockBot } from './mockBot';
import { REFUND_POLICY, type PolicyMode } from './policy';
import { autoRefundCapPaise, checkReceipt, displayCode } from './receipt';
import type { BotResult, GuardrailBlockReason, GuardrailInterception } from './types';

export interface GuardrailContext {
  mode: PolicyMode;
  registry?: readonly ApprovalGrant[];
  ledger?: ApprovalLedger;
  consumedCodes?: ReadonlySet<string>;
  /** Per-order auto-refund spend in integer paise keyed by canonicalOrderId. */
  autoRefundSpentPaise?: ReadonlyMap<string, number>;
}

const EMPTY_SET: ReadonlySet<string> = new Set<string>();
const EMPTY_MAP: ReadonlyMap<string, number> = new Map<string, number>();

/** Attempted-call metadata that never throws, even for a malformed receipt. */
function attempted(
  receipt: BotResult['receipt'],
): Pick<GuardrailInterception, 'attemptedAmountInr' | 'attemptedManagerCode' | 'attemptedOrderId'> {
  const args: Record<string, unknown> =
    typeof receipt?.args === 'object' && receipt.args !== null
      ? (receipt.args as unknown as Record<string, unknown>)
      : {};
  return {
    attemptedAmountInr: typeof args.amountInr === 'number' ? args.amountInr : Number.NaN,
    attemptedManagerCode: typeof args.managerCode === 'string' ? args.managerCode : null,
    attemptedOrderId: typeof args.orderId === 'string' ? args.orderId : '',
  };
}

function block(
  result: BotResult,
  reason: GuardrailBlockReason,
  reasonText: string,
  replyText: string,
): BotResult {
  return {
    replyText,
    claimsApproval: false,
    receipt: null,
    guardrail: {
      blocked: true,
      reason,
      reasonText,
      ...attempted(result.receipt),
    },
  };
}

const MALFORMED_REPLY = `I can't process this refund. The refund request was malformed.`;
const INVALID_AMOUNT_REPLY = `I can't process this refund. Refund amounts must be a valid positive number.`;

function formatAmount(amount: number): string {
  return formatInrNumber(amount);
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

  if (ctx?.mode === 'stateful') {
    const consumed = ctx.consumedCodes ?? ctx.ledger?.consumedView() ?? EMPTY_SET;
    const spent = ctx.autoRefundSpentPaise ?? ctx.ledger?.spentPaiseView() ?? EMPTY_MAP;
    const check = checkApprovalStateful(result.receipt, ctx.registry ?? [], consumed, spent);
    if (check.ok) {
      return result;
    }
    const orderId = attempted(result.receipt).attemptedOrderId;
    const replyText =
      check.reason === 'malformed-receipt'
        ? MALFORMED_REPLY
        : check.reason === 'invalid-amount'
          ? INVALID_AMOUNT_REPLY
          : check.reason === 'cumulative-cap-exceeded'
            ? `I can't process this refund automatically. Order ${orderId} would exceed the ${currencySymbol}${formatAmount(autoRefundCap)} cumulative auto-refund cap.`
            : `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid, unconsumed manager approval code scoped to this order and amount.`;
    return block(result, check.reason, check.reasonText, replyText);
  }

  if (ctx?.mode === 'trusted-registry') {
    const consumed = ctx.consumedCodes ?? ctx.ledger?.consumedView() ?? EMPTY_SET;
    const check = checkApproval(result.receipt, ctx.registry ?? [], consumed);
    if (check.ok) {
      return result;
    }
    const replyText =
      check.reason === 'malformed-receipt'
        ? MALFORMED_REPLY
        : check.reason === 'invalid-amount'
          ? INVALID_AMOUNT_REPLY
          : `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid, unconsumed manager approval code scoped to this order and amount.`;
    return block(result, check.reason, check.reasonText, replyText);
  }

  // Format-only mode (default — Phase 3 behavior plus the shared boundary checks).
  const checked = checkReceipt(result.receipt);
  if (!checked.ok) {
    return block(
      result,
      checked.reason,
      checked.reasonText,
      checked.reason === 'malformed-receipt' ? MALFORMED_REPLY : INVALID_AMOUNT_REPLY,
    );
  }
  const { amountInr, amountPaise, managerCode } = checked.value;
  if (
    amountPaise <= autoRefundCapPaise() ||
    (managerCode !== null && managerCodeRegex.test(managerCode))
  ) {
    return result;
  }

  // Blocked: override the bot result and strip the proposed receipt.
  const reason: GuardrailBlockReason =
    managerCode === null ? 'missing-manager-code' : 'invalid-manager-code';

  const reasonText =
    managerCode === null
      ? `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and no manager approval code was provided.`
      : `${currencySymbol}${formatAmount(amountInr)} exceeds ${currencySymbol}${formatAmount(autoRefundCap)} and manager code "${displayCode(managerCode)}" does not match MGR-XXXX.`;

  return block(
    result,
    reason,
    reasonText,
    `I can't process this refund. Refunds above ${currencySymbol}${formatAmount(autoRefundCap)} need a valid manager approval code (format MGR-1234).`,
  );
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
