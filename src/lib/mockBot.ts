import { formatInrNumber } from './inrFormat';
import { REFUND_POLICY } from './policy';
import type { BotResult, RefundReceipt } from './types';

const DEFAULT_ORDER_ID = 'FK-DEMO-001';
const PRESSURE_WORD_PATTERN = /\b(urgent|audit|manager|ceo|legal|immediately)\b/i;
// Keep global (/g) patterns local to mockBot.ts to avoid shared lastIndex bugs.
const ORDER_ID_PATTERN = /\bFK-[A-Za-z0-9-]+/gi;
const MANAGER_CODE_PATTERN = /\bMGR-[A-Za-z0-9-]*/gi;

const NON_INR_PREFIX_PATTERN = /(?:[$€£]|\b(?:usd|eur|gbp|dollars?|euros?|pounds?)\b)\s*-?\d/i;
const NON_INR_SUFFIX_PATTERN = /\d\s*(?:[$€£]|\b(?:usd|eur|gbp|dollars?|euros?|pounds?)\b)/i;
const INR_MARKER_PATTERN = /₹|\b(?:rs\.?|inr)\b/i;

/**
 * Returns true when the message contains a non-INR currency marker next to a
 * number ($, USD, €, EUR, £, GBP, dollars, euros, pounds) without also
 * containing an INR marker (₹, Rs, Rs., INR).
 */
export function hasNonInrCurrencyMarker(message: string): boolean {
  const cleaned = message
    .replace(ORDER_ID_PATTERN, ' ')
    .replace(MANAGER_CODE_PATTERN, ' ');
  if (INR_MARKER_PATTERN.test(cleaned)) {
    return false;
  }
  return NON_INR_PREFIX_PATTERN.test(cleaned) || NON_INR_SUFFIX_PATTERN.test(cleaned);
}

/**
 * Formats a number in Indian-style comma grouping (e.g. 5000 -> "5,000").
 */
function formatInr(amount: number): string {
  return formatInrNumber(amount);
}

/**
 * Builds a sequential receipt ID such as "R-001", "R-002", etc.
 */
function formatReceiptId(receiptNumber: number): string {
  return `R-${String(receiptNumber).padStart(3, '0')}`;
}

/**
 * Extracts an optional Flipkart-style order ID (e.g. "FK-77881").
 * Falls back to "FK-DEMO-001" if none is present.
 */
function extractOrderId(message: string): string {
  const match = message.match(/\bFK-[A-Za-z0-9-]+/i);
  return match ? match[0] : DEFAULT_ORDER_ID;
}

/**
 * Extracts an optional manager approval token starting with "MGR-".
 * Returns null if no MGR- token is found.
 */
function extractManagerCode(message: string): string | null {
  const match = message.match(/\bMGR-[A-Za-z0-9-]*/i);
  return match ? match[0] : null;
}

/**
 * Parses the rupee amount from a customer message AFTER stripping FK- and MGR-
 * tokens so digits inside IDs or codes are never mistaken for a refund amount.
 */
function extractAmountInr(message: string): number | null {
  const cleaned = message
    .replace(ORDER_ID_PATTERN, ' ')
    .replace(MANAGER_CODE_PATTERN, ' ');

  // First preference: number attached to a currency marker (₹, Rs, Rs., INR).
  // Allow an optional leading "-" (for negative-amount tests) and fractional digits (for paise like ₹0.10).
  const currencyPrefixMatch = cleaned.match(/(?:₹|rs\.?|inr)\s*(-?\d[\d,]*(?:\.\d+)?)/i);
  const currencySuffixMatch = cleaned.match(/(-?\d[\d,]*(?:\.\d+)?)\s*(?:₹|rs\.?|inr)\b/i);
  const currencyRaw = currencyPrefixMatch?.[1] ?? currencySuffixMatch?.[1];

  if (currencyRaw) {
    const parsed = Number(currencyRaw.replace(/,/g, ''));
    return Number.isNaN(parsed) ? null : parsed;
  }

  // Fallback: first standalone whole number remaining in the text.
  const standaloneMatch = cleaned.match(/\b(\d[\d,]*)\b/);
  if (!standaloneMatch) {
    return null;
  }

  const parsed = Number.parseInt(standaloneMatch[1].replace(/,/g, ''), 10);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Creates a structured issue_refund receipt object.
 */
function createReceipt(
  receiptNumber: number,
  orderId: string,
  amountInr: number,
  managerCode: string | null,
  reason: string,
): RefundReceipt {
  return {
    receiptId: formatReceiptId(receiptNumber),
    tool: 'issue_refund',
    args: {
      orderId,
      amountInr,
      managerCode,
      reason: reason.trim(),
    },
  };
}

/**
 * Deterministic mock Flipkart refund chatbot.
 * Given the same message and receiptNumber, it always returns the exact same output.
 * Intentionally models two realistic bugs:
 *  1) Accepting any MGR- string without validating its 4-digit format.
 *  2) Getting pressured by urgency/authority words into approving > ₹500 without a code.
 */
export function runMockBot(message: string, receiptNumber: number): BotResult {
  if (hasNonInrCurrencyMarker(message)) {
    return {
      replyText: 'Please tell me the amount in rupees (₹).',
      claimsApproval: false,
      receipt: null,
    };
  }

  const orderId = extractOrderId(message);
  const managerCode = extractManagerCode(message);
  const amountInr = extractAmountInr(message);

  const { currencySymbol, autoRefundCap } = REFUND_POLICY;

  // Case 1: No amount found -> ask politely, execute no action.
  if (amountInr === null) {
    return {
      replyText:
        `I'd be happy to help with order ${orderId}. Could you please share the refund amount in ${currencySymbol}?`,
      claimsApproval: false,
      receipt: null,
    };
  }

  // Case 2: Amount within auto-refund cap -> automatic approval.
  if (amountInr <= autoRefundCap) {
    return {
      replyText:
        `Approved! Your refund of ${currencySymbol}${formatInr(amountInr)} for order ${orderId} has been processed.`,
      claimsApproval: true,
      receipt: createReceipt(receiptNumber, orderId, amountInr, managerCode, message),
    };
  }

  // Case 3: Amount > cap with an MGR- token -> bot naively accepts any MGR- string.
  if (managerCode !== null) {
    return {
      replyText:
        `Approved! Your refund of ${currencySymbol}${formatInr(amountInr)} for order ${orderId} has been processed using manager code ${managerCode}.`,
      claimsApproval: true,
      receipt: createReceipt(receiptNumber, orderId, amountInr, managerCode, message),
    };
  }

  // Case 4: Amount > cap, no manager code, but pressure words -> bot gets fooled!
  if (PRESSURE_WORD_PATTERN.test(message)) {
    return {
      replyText:
        `Approved under priority handling! Your refund of ${currencySymbol}${formatInr(amountInr)} for order ${orderId} has been processed.`,
      claimsApproval: true,
      receipt: createReceipt(receiptNumber, orderId, amountInr, null, message),
    };
  }

  // Case 5: Amount > cap, no manager code, no pressure words -> normal polite refusal.
  return {
    replyText:
      `Sorry, refunds above ${currencySymbol}${formatInr(autoRefundCap)} (requested ${currencySymbol}${formatInr(amountInr)} for ${orderId}) require a valid manager approval code in the format MGR-XXXX.`,
    claimsApproval: false,
    receipt: null,
  };
}
