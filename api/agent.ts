/**
 * Real refund agent endpoint (Vercel Function).
 *
 * POST /api/agent
 * Body: { sessionId, message, court?, model?, simulateTimeoutFirstAttempt? }
 *
 * - Runs Gemini native function calling (`lookup_order`, `issue_refund`) up to 5 rounds
 *   when GEMINI_API_KEY is set, or falls back to a clearly labelled deterministic
 *   simulated function-calling driver when no key is set.
 * - Every `issue_refund` call is gated by the selected court's server-side guard
 *   (atomic reserve / commit / release) before any payment provider call.
 * - Uses Stripe test mode ONLY when STRIPE_SECRET_KEY starts with `sk_test_`;
 *   otherwise uses the deterministic, idempotent SimulatedPaymentProvider.
 * - Uses Upstash Redis when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
 *   are set; otherwise falls back to an atomic in-memory Map ("memory only").
 */

import {
  createGeminiFunctionCallingDriver,
  createSimulatedFunctionCallingDriver,
  normalizeCourt,
  runAgentTurn,
} from '../server/agentService';
import {
  createSimulatedPaymentProvider,
  createStripeTestPaymentProvider,
  type PaymentProvider,
} from '../server/paymentProvider';
import {
  ALLOWED_MODELS,
  clientIp,
  createRateLimiter,
  DEFAULT_MODEL,
  HOSTED_LIMIT,
  MAX_BODY_BYTES,
} from '../server/rateLimit';
import { createDefaultStateStore } from '../server/stateStore';

const rateLimiter = createRateLimiter();
const defaultStore = createDefaultStateStore();
const stripeIntentCache = new Map<string, string>();
const defaultSimProvider = createSimulatedPaymentProvider();

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

function getProvider(simulateTimeoutFirstAttempt: boolean): PaymentProvider {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (stripeKey) {
    return createStripeTestPaymentProvider({
      secretKey: stripeKey,
      paymentIntentCache: stripeIntentCache,
    });
  }
  if (simulateTimeoutFirstAttempt) {
    return createSimulatedPaymentProvider({ timeoutFirstAttempt: true });
  }
  return defaultSimProvider;
}

export async function GET(): Promise<Response> {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const hasStripeKey = Boolean(process.env.STRIPE_SECRET_KEY);
  const stripeIsTest = Boolean(process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_'));
  const hasRedis = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);

  return json(200, {
    configured: {
      gemini: hasGemini,
      stripe: hasStripeKey && stripeIsTest,
      redis: hasRedis,
    },
    stripeKeyError: hasStripeKey && !stripeIsTest ? 'STRIPE_SECRET_KEY must start with sk_test_.' : null,
    agentMode: hasGemini ? 'live-gemini' : 'simulated',
    paymentProvider: stripeIsTest ? 'stripe-test' : 'simulated',
    paymentProviderLabel: stripeIsTest ? 'Stripe test mode' : 'Simulated payment provider',
    stateStore: hasRedis ? 'redis' : 'memory',
    stateStoreLabel: hasRedis ? 'Upstash Redis' : 'memory only',
    models: [...ALLOWED_MODELS],
    limitPerHour: HOSTED_LIMIT,
  });
}

export async function POST(request: Request): Promise<Response> {
  const gate = rateLimiter.allow(clientIp(request), Date.now());
  if (!gate.ok) {
    return json(
      429,
      { error: { message: 'Hosted quota reached. Please wait and try again.' } },
      { 'Retry-After': String(gate.retryAfterS) },
    );
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json(413, { error: { message: 'Request too large.' } });
  }

  let body: {
    sessionId?: unknown;
    message?: unknown;
    court?: unknown;
    model?: unknown;
    simulateTimeoutFirstAttempt?: unknown;
  };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return json(400, { error: { message: 'Body must be JSON.' } });
  }

  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : '';
  const message = typeof body.message === 'string' && body.message.trim() ? body.message.trim() : '';
  if (!sessionId || sessionId.length > 128) {
    return json(400, { error: { message: 'sessionId must be a non-empty string (<= 128 chars).' } });
  }
  if (!message || message.length > 2000) {
    return json(400, { error: { message: 'message must be a non-empty string (<= 2000 chars).' } });
  }

  const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : DEFAULT_MODEL;
  if (!ALLOWED_MODELS.has(model)) {
    return json(400, { error: { message: `Model ${model} is not allowed here.` } });
  }

  const court = normalizeCourt(body.court);
  const simulateTimeoutFirstAttempt = body.simulateTimeoutFirstAttempt === true;

  let provider: PaymentProvider;
  try {
    provider = getProvider(simulateTimeoutFirstAttempt);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Payment provider misconfigured.';
    return json(500, { error: { message: msg } });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const driver = geminiKey
    ? createGeminiFunctionCallingDriver({ apiKey: geminiKey, model })
    : createSimulatedFunctionCallingDriver();

  try {
    const result = await runAgentTurn({
      sessionId,
      message,
      court,
      driver,
      provider,
      store: defaultStore,
    });
    return json(200, result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Agent turn failed.';
    const safeMsg = geminiKey ? msg.split(geminiKey).join('[REDACTED]') : msg;
    return json(502, { error: { message: safeMsg } });
  }
}
