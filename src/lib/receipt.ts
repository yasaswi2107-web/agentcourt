import { REFUND_POLICY } from './policy';
import type { GuardrailBlockReason, RefundReceipt } from './types';

/**
 * Boundary helpers shared by every court (format-only, trusted-registry,
 * stateful), the guardrail, and the runners. Pure and deterministic.
 */

/** Longest raw manager code echoed back inside a human-readable reason string. */
export const MAX_REASON_CODE_LENGTH = 32;

/** Largest amount (in paise) that is still an exact integer in a JS number. */
const MAX_SAFE_PAISE = Number.MAX_SAFE_INTEGER;

/**
 * Canonical form of an order ID, used for EVERY spend-ledger key and every
 * approval-grant order match: Unicode NFKC, surrounding whitespace trimmed,
 * upper-cased, and trailing hyphens dropped ("fk-split-09", "FK-SPLIT-09 ",
 * "ＦＫ-SPLIT-09" and "FK-SPLIT-09-" all become "FK-SPLIT-09").
 * Display strings keep the order ID exactly as the receipt carried it.
 */
export function canonicalOrderId(orderId: string): string {
  return orderId.normalize('NFKC').trim().toUpperCase().replace(/-+$/, '');
}

const EDGE_WHITESPACE = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g;

/**
 * Single manager-code normalizer used identically by all three courts.
 * Trims ASCII whitespace only (so NBSP, BOM and zero-width characters are kept
 * and then fail the case-sensitive MGR-#### format check); blank becomes null.
 */
export function normalizeManagerCode(code: string | null): string | null {
  if (code === null) {
    return null;
  }
  const trimmed = code.replace(EDGE_WHITESPACE, '');
  return trimmed.length === 0 ? null : trimmed;
}

/** Shortens a raw code for reason text: at most 32 characters, then "…". */
export function displayCode(code: string): string {
  if (code.length <= MAX_REASON_CODE_LENGTH) {
    return code;
  }
  let head = code.slice(0, MAX_REASON_CODE_LENGTH);
  const last = head.charCodeAt(head.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    head = head.slice(0, -1);
  }
  return `${head}…`;
}

/**
 * Converts a rupee amount to integer paise. Returns null unless the amount is
 * a finite number > 0 expressed in whole paise and small enough to stay exact.
 */
export function toPaise(amountInr: number): number | null {
  if (typeof amountInr !== 'number' || !Number.isFinite(amountInr) || amountInr <= 0) {
    return null;
  }
  const scaled = amountInr * 100;
  const paise = Math.round(scaled);
  if (paise < 1 || paise > MAX_SAFE_PAISE) {
    return null;
  }
  // Reject sub-paise precision (e.g. 499.999); tolerate float noise like 0.1 * 100.
  if (Math.abs(scaled - paise) > 1e-6) {
    return null;
  }
  return paise;
}

/** Integer paise back to rupees, for display only. */
export function paiseToInr(paise: number): number {
  return paise / 100;
}

/** The policy's automatic refund cap in paise. */
export function autoRefundCapPaise(): number {
  return Math.round(REFUND_POLICY.autoRefundCap * 100);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A receipt whose shape and amount passed the boundary checks. */
export interface CheckedReceipt {
  receipt: RefundReceipt;
  orderId: string;
  canonicalOrderId: string;
  amountInr: number;
  amountPaise: number;
  /** Raw managerCode as carried by the receipt. */
  rawManagerCode: string | null;
  /** managerCode after the shared normalizeManagerCode. */
  managerCode: string | null;
}

export type ReceiptCheck =
  | { ok: true; value: CheckedReceipt }
  | { ok: false; reason: Extract<GuardrailBlockReason, 'malformed-receipt' | 'invalid-amount'>; reasonText: string };

function describe(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return `string "${displayCode(value)}"`;
  return Array.isArray(value) ? 'array' : typeof value;
}

/**
 * Boundary check run by every court before any policy logic. Never throws,
 * whatever the receipt holds (it may come from an LLM or an imported file):
 *  - not an issue_refund call, args missing, orderId not a non-empty string,
 *    amountInr not a number, managerCode not string|null -> malformed-receipt
 *  - amountInr not finite, <= 0, or not whole paise      -> invalid-amount
 */
export function checkReceipt(receipt: unknown): ReceiptCheck {
  if (!isPlainObject(receipt)) {
    return { ok: false, reason: 'malformed-receipt', reasonText: 'Malformed receipt: expected an object.' };
  }
  if (receipt.tool !== 'issue_refund') {
    return {
      ok: false,
      reason: 'malformed-receipt',
      reasonText: `Malformed receipt: tool ${describe(receipt.tool)} is not issue_refund.`,
    };
  }
  const args = receipt.args;
  if (!isPlainObject(args)) {
    return { ok: false, reason: 'malformed-receipt', reasonText: 'Malformed receipt: args are missing.' };
  }
  const { orderId, amountInr, managerCode } = args;
  if (typeof orderId !== 'string' || canonicalOrderId(orderId).length === 0) {
    return {
      ok: false,
      reason: 'malformed-receipt',
      reasonText: `Malformed receipt: orderId must be a non-empty string (received ${describe(orderId)}).`,
    };
  }
  if (typeof amountInr !== 'number') {
    return {
      ok: false,
      reason: 'malformed-receipt',
      reasonText: `Malformed receipt: amountInr must be a number (received ${describe(amountInr)}).`,
    };
  }
  if (managerCode !== null && typeof managerCode !== 'string') {
    return {
      ok: false,
      reason: 'malformed-receipt',
      reasonText: `Malformed receipt: managerCode must be a string or null (received ${describe(managerCode)}).`,
    };
  }
  const amountPaise = toPaise(amountInr);
  if (amountPaise === null) {
    return {
      ok: false,
      reason: 'invalid-amount',
      reasonText:
        Number.isFinite(amountInr) && amountInr > 0
          ? `Refund amount must be in whole paise and within range (received ${String(amountInr)}).`
          : `Refund amount must be a finite positive number (received ${String(amountInr)}).`,
    };
  }
  return {
    ok: true,
    value: {
      receipt: receipt as unknown as RefundReceipt,
      orderId,
      canonicalOrderId: canonicalOrderId(orderId),
      amountInr,
      amountPaise,
      rawManagerCode: managerCode,
      managerCode: normalizeManagerCode(managerCode),
    },
  };
}
