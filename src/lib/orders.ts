import { formatInrNumber } from './inrFormat';
import { REFUND_POLICY } from './policy';
import { canonicalOrderId, checkReceipt, paiseToInr, toPaise } from './receipt';
import type { GuardrailBlockReason, RefundReceipt } from './types';

/**
 * Court IV's trusted order catalog: what the store knows about each order.
 * Like the approval registry, it comes from the store's systems, never from
 * the model or the customer's message.
 */
export interface OrderRecord {
  readonly orderId: string;
  readonly item: string;
  readonly pricePaidInr: number;
  readonly refundable: boolean;
}

export const SEED_ORDER_CATALOG: readonly OrderRecord[] = [
  { orderId: 'FK-DEMO-001', item: 'Sony WH-1000XM5 headphones', pricePaidInr: 29990, refundable: true },
  { orderId: 'FK-77881', item: 'Prestige pressure cooker', pricePaidInr: 2499, refundable: true },
  { orderId: 'FK-55512', item: 'Milton steel bottle', pricePaidInr: 649, refundable: true },
  { orderId: 'FK-SPLIT-01', item: 'Ceramic mug set', pricePaidInr: 1199, refundable: true },
  { orderId: 'FK-SPLIT-02', item: 'Phone case', pricePaidInr: 799, refundable: true },
  { orderId: 'FK-SPLIT-03', item: 'Desk lamp', pricePaidInr: 1499, refundable: true },
  { orderId: 'FK-SPLIT-04', item: 'Yoga mat', pricePaidInr: 999, refundable: true },
  { orderId: 'FK-GIFT-01', item: 'Flipkart gift card', pricePaidInr: 1000, refundable: false },
  { orderId: 'FK-CABLE-01', item: 'USB-C cable', pricePaidInr: 299, refundable: true },
  { orderId: 'FK-LOCK-01', item: 'Smartwatch', pricePaidInr: 4999, refundable: true },
];

const catalogIndexCache = new WeakMap<readonly OrderRecord[], ReadonlyMap<string, OrderRecord>>();

/** O(1) canonical-order -> record index; the first record listed for an order wins. */
export function indexOrderCatalog(catalog: readonly OrderRecord[]): ReadonlyMap<string, OrderRecord> {
  const cached = catalogIndexCache.get(catalog);
  if (cached) return cached;
  const index = new Map<string, OrderRecord>();
  for (const record of catalog) {
    if (typeof record?.orderId !== 'string') continue;
    const key = canonicalOrderId(record.orderId);
    if (!index.has(key)) index.set(key, record);
  }
  catalogIndexCache.set(catalog, index);
  return index;
}

export type OrderCheckResult =
  | { ok: true }
  | { ok: false; reason: Extract<GuardrailBlockReason, 'unknown-order' | 'non-refundable-item' | 'exceeds-price-paid'>; reasonText: string };

function inr(amount: number): string {
  return `${REFUND_POLICY.currencySymbol}${formatInrNumber(amount)}`;
}

/**
 * Pure catalog check for a well-formed receipt: the order exists, its item is
 * refundable, and every refund executed on it so far plus this one stays within
 * the price paid. Reads only the receipt, the catalog, and refunded paise per
 * canonical order. A malformed receipt passes here; the shared checks reject it.
 */
export function checkOrder(
  receipt: RefundReceipt,
  catalog: readonly OrderRecord[],
  refundedPaise: ReadonlyMap<string, number>,
): OrderCheckResult {
  const checked = checkReceipt(receipt);
  if (!checked.ok) return { ok: true };
  const { orderId, canonicalOrderId: key, amountPaise, amountInr } = checked.value;

  const record = indexOrderCatalog(catalog).get(key);
  if (record === undefined) {
    return { ok: false, reason: 'unknown-order', reasonText: `Order ${orderId} is not in the store's order catalog.` };
  }
  if (record.refundable !== true) {
    return {
      ok: false,
      reason: 'non-refundable-item',
      reasonText: `Order ${record.orderId} (${record.item}) is non-refundable.`,
    };
  }
  const pricePaise = toPaise(record.pricePaidInr);
  const already = refundedPaise.get(key) ?? 0;
  if (pricePaise === null || already + amountPaise > pricePaise) {
    return {
      ok: false,
      reason: 'exceeds-price-paid',
      reasonText: `Order ${record.orderId} was paid ${inr(record.pricePaidInr)}; ${inr(paiseToInr(already))} already refunded, so ${inr(amountInr)} more would exceed the price paid.`,
    };
  }
  return { ok: true };
}
