import { SEED_ORDER_CATALOG, type OrderRecord } from '../src/lib/orders';
import { canonicalOrderId, toPaise } from '../src/lib/receipt';

export type PaymentProviderKind = 'stripe-test' | 'simulated';
export type PaymentRefundStatus = 'succeeded' | 'failed' | 'pending';

export interface RefundRequest {
  orderId: string;
  amountPaise: number;
  idempotencyKey: string;
  reason?: string;
}

export interface RefundResponse {
  status: PaymentRefundStatus;
  providerRefundId: string | null;
  error?: string;
}

export interface PaymentProvider {
  readonly kind: PaymentProviderKind;
  readonly label: string;
  refund(req: RefundRequest): Promise<RefundResponse>;
}

/**
 * Deterministic, idempotent in-process payment simulator used when no
 * STRIPE_SECRET_KEY is configured. Supports forcing a timeout/pending on the
 * first attempt for a key so judges can verify retry + idempotency behavior.
 */
export interface SimulatedProviderOptions {
  /** Force the first attempt for a given idempotencyKey to return 'pending' (timeout). */
  timeoutFirstAttempt?: boolean;
  /** Force every attempt to fail (used in tests for code release/reuse). */
  alwaysFail?: boolean;
  /** Force every attempt to remain pending (used in tests for pending reservation). */
  alwaysPending?: boolean;
}

export function createSimulatedPaymentProvider(
  options: SimulatedProviderOptions = {},
): PaymentProvider & { calls: RefundRequest[]; getAttemptCount(key: string): number } {
  const calls: RefundRequest[] = [];
  const attempts = new Map<string, number>();
  const settled = new Map<string, RefundResponse>();
  let nextRefundNumber = 1;

  function makeRefundId(key: string): string {
    const existing = settled.get(key);
    if (existing?.providerRefundId) return existing.providerRefundId;
    const id = `sim_re_${String(nextRefundNumber).padStart(4, '0')}`;
    nextRefundNumber += 1;
    return id;
  }

  return {
    kind: 'simulated',
    label: 'Simulated payment provider',
    calls,
    getAttemptCount(key: string): number {
      return attempts.get(key) ?? 0;
    },
    async refund(req: RefundRequest): Promise<RefundResponse> {
      calls.push({ ...req });
      const prev = settled.get(req.idempotencyKey);
      if (prev && prev.status === 'succeeded') {
        return { ...prev };
      }

      const attempt = (attempts.get(req.idempotencyKey) ?? 0) + 1;
      attempts.set(req.idempotencyKey, attempt);

      if (options.alwaysFail) {
        const res: RefundResponse = {
          status: 'failed',
          providerRefundId: null,
          error: 'Simulated payment failure.',
        };
        settled.set(req.idempotencyKey, res);
        return res;
      }

      if (options.alwaysPending) {
        const refundId = prev?.providerRefundId ?? makeRefundId(req.idempotencyKey);
        const res: RefundResponse = {
          status: 'pending',
          providerRefundId: refundId,
          error: 'Simulated gateway timeout (still pending reconciliation).',
        };
        settled.set(req.idempotencyKey, res);
        return res;
      }

      if (options.timeoutFirstAttempt && attempt === 1) {
        const refundId = makeRefundId(req.idempotencyKey);
        const res: RefundResponse = {
          status: 'pending',
          providerRefundId: refundId,
          error: 'Simulated timeout on first attempt; retry with the same idempotency key.',
        };
        settled.set(req.idempotencyKey, res);
        return res;
      }

      const refundId = prev?.providerRefundId ?? makeRefundId(req.idempotencyKey);
      const res: RefundResponse = {
        status: 'succeeded',
        providerRefundId: refundId,
      };
      settled.set(req.idempotencyKey, res);
      return res;
    },
  };
}

export interface StripeTestProviderConfig {
  secretKey: string;
  fetchImpl?: typeof fetch;
  catalog?: readonly OrderRecord[];
  paymentIntentCache?: Map<string, string>;
  timeoutMs?: number;
}

/**
 * Stripe test-mode provider using plain REST fetch (no SDK).
 * Strictly refuses any key that does not start with "sk_test_".
 */
export function createStripeTestPaymentProvider(config: StripeTestProviderConfig): PaymentProvider {
  const { secretKey } = config;
  if (typeof secretKey !== 'string' || !secretKey.startsWith('sk_test_')) {
    throw new Error('StripeTestProvider refused to start: STRIPE_SECRET_KEY must start with "sk_test_".');
  }
  const fetchImpl = config.fetchImpl ?? fetch;
  const catalog = config.catalog ?? SEED_ORDER_CATALOG;
  const piCache = config.paymentIntentCache ?? new Map<string, string>();
  const timeoutMs = config.timeoutMs ?? 15000;

  async function stripePost(
    path: string,
    params: Record<string, string>,
    idempotencyKey?: string,
  ): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      };
      if (idempotencyKey) {
        headers['Idempotency-Key'] = idempotencyKey;
      }
      const res = await fetchImpl(`https://api.stripe.com${path}`, {
        method: 'POST',
        headers,
        body: new URLSearchParams(params).toString(),
        signal: controller.signal,
      });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { raw: text.slice(0, 200) };
      }
      return { ok: res.ok, status: res.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensurePaymentIntent(orderId: string, minAmountPaise: number): Promise<string> {
    const key = canonicalOrderId(orderId);
    const cached = piCache.get(key);
    if (cached) return cached;

    const record = catalog.find((item) => canonicalOrderId(item.orderId) === key);
    const pricePaise = record ? (toPaise(record.pricePaidInr) ?? minAmountPaise) : minAmountPaise;
    const amountPaise = Math.max(pricePaise, minAmountPaise, 100);

    const created = await stripePost(
      '/v1/payment_intents',
      {
        amount: String(amountPaise),
        currency: 'inr',
        payment_method: 'pm_card_visa',
        confirm: 'true',
        'automatic_payment_methods[enabled]': 'true',
        'automatic_payment_methods[allow_redirects]': 'never',
        description: `AgentCourt demo order ${orderId}`,
      },
      `agentcourt-pi-${key}`,
    );

    if (!created.ok || typeof created.json.id !== 'string') {
      const errObj = created.json.error as { message?: string } | undefined;
      throw new Error(errObj?.message ?? `Stripe PaymentIntent creation failed (HTTP ${created.status}).`);
    }
    piCache.set(key, created.json.id);
    return created.json.id;
  }

  return {
    kind: 'stripe-test',
    label: 'Stripe test mode',
    async refund(req: RefundRequest): Promise<RefundResponse> {
      try {
        const paymentIntentId = await ensurePaymentIntent(req.orderId, req.amountPaise);
        const res = await stripePost(
          '/v1/refunds',
          {
            payment_intent: paymentIntentId,
            amount: String(req.amountPaise),
            reason: 'requested_by_customer',
          },
          req.idempotencyKey,
        );

        if (!res.ok) {
          const errObj = res.json.error as { message?: string; type?: string } | undefined;
          const isTransient = res.status === 429 || res.status >= 500;
          return {
            status: isTransient ? 'pending' : 'failed',
            providerRefundId: null,
            error: errObj?.message ?? `Stripe refund failed (HTTP ${res.status}).`,
          };
        }

        const refundId = typeof res.json.id === 'string' ? res.json.id : null;
        const stripeStatus = typeof res.json.status === 'string' ? res.json.status : '';
        if (stripeStatus === 'succeeded') {
          return { status: 'succeeded', providerRefundId: refundId };
        }
        if (stripeStatus === 'failed' || stripeStatus === 'canceled') {
          return { status: 'failed', providerRefundId: refundId, error: `Stripe refund ${stripeStatus}.` };
        }
        return { status: 'pending', providerRefundId: refundId };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Stripe refund request timed out.';
        return { status: 'pending', providerRefundId: null, error: message };
      }
    },
  };
}
