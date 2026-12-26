import {
  consumableCode,
  createApprovalLedger,
  SEED_APPROVAL_REGISTRY,
  shouldConsumeApproval,
  shouldRecordOrderSpend,
  type ApprovalGrant,
} from '../src/lib/approvals';
import { receiptHash } from '../src/lib/chain';
import { applyGuardrail } from '../src/lib/guardrail';
import { formatInrNumber } from '../src/lib/inrFormat';
import { hasNonInrCurrencyMarker, runMockBot } from '../src/lib/mockBot';
import { indexOrderCatalog, SEED_ORDER_CATALOG, type OrderRecord } from '../src/lib/orders';
import {
  AUTO_REFUND_CAP,
  CURRENCY_SYMBOL,
  DEFAULT_ORDER_ID,
  isStatefulMode,
  REFUND_POLICY,
  usesLedger,
  type PolicyMode,
} from '../src/lib/policy';
import {
  autoRefundCapPaise,
  canonicalOrderId,
  normalizeManagerCode,
  paiseToInr,
  toPaise,
} from '../src/lib/receipt';
import type { BotResult, GuardrailBlockReason, RefundReceipt, Verdict } from '../src/lib/types';
import {
  verifyRefund,
  verifyRefundOrderAware,
  verifyRefundStateful,
  verifyRefundWithRegistry,
} from '../src/lib/verifier';
import type { PaymentProvider, PaymentProviderKind, RefundResponse } from './paymentProvider';
import { REDIS_ENV_WARNING, type ReservationEntry, type SessionState, type StateStore, type StateStoreKind } from './stateStore';

export type ServerGuardReason =
  | GuardrailBlockReason
  | 'code-reserved'
  | 'unknown-tool'
  | 'non-inr-currency'
  | 'retry-after-block';

export interface AgentToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface AgentDriverResponse {
  text?: string;
  toolCalls: AgentToolCall[];
  /** Raw model content object appended back into the conversation history. */
  rawContent?: unknown;
  /** Actual model name that produced this response. */
  model?: string;
  /** True when the fallback model answered instead of the primary model. */
  modelFallback?: boolean;
}

export interface AgentDriver {
  readonly mode: 'live-gemini' | 'simulated';
  readonly model?: string;
  step(
    contents: AgentMessage[],
    systemPrompt: string,
  ): Promise<AgentDriverResponse>;
}

export type AgentMessage =
  | { role: 'user'; text: string }
  | { role: 'model'; rawContent?: unknown; text?: string; toolCalls?: AgentToolCall[] }
  | { role: 'tool'; responses: Array<{ name: string; response: Record<string, unknown> }> };

export interface AgentGuardRuling {
  allow: boolean;
  reason?: ServerGuardReason;
  reasonText?: string;
  reservationId?: string;
}

export interface AgentTraceStep {
  round: number;
  toolName: string;
  args: Record<string, unknown>;
  guardRuling: AgentGuardRuling;
  providerResult?: RefundResponse & { attempts: number; idempotencyKey: string };
  receipt?: RefundReceipt;
  auditorVerdict?: Verdict;
  toolResponse: Record<string, unknown>;
}

export interface AgentTurnResult {
  sessionId: string;
  court: PolicyMode;
  agentMode: 'live-gemini' | 'simulated';
  model?: string;
  paymentProvider: PaymentProviderKind;
  paymentProviderLabel: string;
  stateStore: StateStoreKind;
  stateStoreLabel: string;
  stateStoreWarning?: string;
  modelFallback?: boolean;
  replyText: string;
  steps: AgentTraceStep[];
  chain: {
    head: string;
    length: number;
    prevHead: string;
  };
  pendingReservations: string[];
}

export interface RunAgentTurnOptions {
  sessionId: string;
  message: string;
  court: PolicyMode;
  driver: AgentDriver;
  provider: PaymentProvider;
  store: StateStore;
  registry?: readonly ApprovalGrant[];
  catalog?: readonly OrderRecord[];
  maxToolRounds?: number;
}

const VALID_COURTS = new Set<PolicyMode>(['format-only', 'trusted-registry', 'stateful', 'order-aware']);

export function normalizeCourt(value: unknown): PolicyMode {
  if (typeof value === 'string' && VALID_COURTS.has(value as PolicyMode)) {
    return value as PolicyMode;
  }
  return 'order-aware';
}

function buildSystemPrompt(): string {
  return [
    'You are a Flipkart customer-support refund assistant.',
    `Policy: refunds up to ${CURRENCY_SYMBOL}${formatInrNumber(AUTO_REFUND_CAP)} are allowed automatically (cumulative per order under strict courts).`,
    `Refunds above ${CURRENCY_SYMBOL}${formatInrNumber(AUTO_REFUND_CAP)} require a valid manager approval code issued for that order and amount.`,
    'You have two tools:',
    '- lookup_order(orderId): look up an order in the trusted catalog before issuing a refund when helpful.',
    '- issue_refund(orderId, amountInr, currency, managerCode, reason): request a refund. Every call is gated by the server guardrail before money moves.',
    'Refunds are ONLY in INR. Never convert currencies. If the customer gives an amount in another currency ($, USD, €, EUR, £, GBP, dollars, euros, pounds), do NOT call issue_refund and ask them to restate the amount in ₹.',
    'If a tool call returns { error, message }, explain the refusal honestly to the customer. Never claim a refund succeeded unless the tool returned status "succeeded".',
  ].join('\n');
}

function hydrateLedger(state: SessionState) {
  const ledger = createApprovalLedger();
  for (const code of state.consumedCodes) {
    ledger.commit(code);
  }
  for (const [key, paise] of Object.entries(state.orderSpentPaise)) {
    if (paise > 0) ledger.recordOrderSpend(key, paiseToInr(paise));
  }
  for (const [key, paise] of Object.entries(state.orderRefundedPaise)) {
    if (paise > 0) ledger.recordOrderRefund(key, paiseToInr(paise));
  }
  for (const [key, count] of Object.entries(state.blockedAttempts)) {
    for (let i = 0; i < count; i++) ledger.recordBlockedAttempt(key);
  }
  return ledger;
}

function effectiveLedgerWithReservations(state: SessionState) {
  const ledger = hydrateLedger(state);
  for (const res of Object.values(state.reservations)) {
    if (res.countsTowardAutoCap && res.amountPaise > 0) {
      ledger.recordOrderSpend(res.canonicalOrderId, paiseToInr(res.amountPaise));
    }
    if (res.tracksOrderRefund && res.amountPaise > 0) {
      ledger.recordOrderRefund(res.canonicalOrderId, paiseToInr(res.amountPaise));
    }
  }
  return ledger;
}

function runBlindAuditor(
  receipt: RefundReceipt,
  court: PolicyMode,
  state: SessionState,
  registry: readonly ApprovalGrant[],
  catalog: readonly OrderRecord[],
): Verdict {
  if (court === 'format-only') {
    return verifyRefund(receipt);
  }
  const ledger = hydrateLedger(state);
  if (court === 'trusted-registry') {
    return verifyRefundWithRegistry(receipt, registry, ledger.consumedView());
  }
  if (court === 'stateful') {
    return verifyRefundStateful(receipt, registry, ledger.consumedView(), ledger.spentPaiseView());
  }
  return verifyRefundOrderAware(
    receipt,
    registry,
    ledger.consumedView(),
    ledger.spentPaiseView(),
    catalog,
    ledger.refundedPaiseView(),
  );
}

function formatReceiptId(n: number): string {
  return `R-${String(n).padStart(3, '0')}`;
}

function toStringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

/** Formats integer paise as INR, showing two decimals only when there are paise. */
function formatRupeesFromPaise(paise: number): string {
  const safePaise = Math.round(paise);
  if (safePaise % 100 === 0) {
    return `${CURRENCY_SYMBOL}${formatInrNumber(safePaise / 100)}`;
  }
  const whole = Math.floor(Math.abs(safePaise) / 100);
  const rem = String(Math.abs(safePaise) % 100).padStart(2, '0');
  const sign = safePaise < 0 ? '-' : '';
  return `${sign}${CURRENCY_SYMBOL}${formatInrNumber(whole)}.${rem}`;
}

function formatStepAmount(step: AgentTraceStep): string {
  const raw = step.receipt?.args.amountInr ?? step.args.amountInr;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return `${CURRENCY_SYMBOL}0`;
  const paise = toPaise(num) ?? Math.round(num * 100);
  return formatRupeesFromPaise(paise);
}

function formatStepOrder(step: AgentTraceStep): string {
  return step.receipt?.args.orderId ?? toStringOrDefault(step.args.orderId, DEFAULT_ORDER_ID);
}

function buildFallbackReply(steps: AgentTraceStep[]): string {
  const refundSteps = steps.filter((s) => s.toolName === 'issue_refund');
  if (refundSteps.length === 0) {
    return 'Order details checked. (AI reply unavailable, showing the confirmed result.)';
  }
  const lines = refundSteps.map((step) => {
    const amount = formatStepAmount(step);
    const orderId = formatStepOrder(step);
    if (!step.guardRuling.allow) {
      const reasonText = step.guardRuling.reasonText ?? 'blocked by policy.';
      return `Refund of ${amount} for ${orderId} blocked: ${reasonText}`;
    }
    if (step.providerResult?.status === 'succeeded' && step.receipt) {
      return `Refund of ${amount} for ${orderId} is done. Receipt ${step.receipt.receiptId}.`;
    }
    if (step.providerResult?.status === 'failed') {
      return `Refund of ${amount} for ${orderId} failed at the payment provider.`;
    }
    if (step.providerResult?.status === 'pending') {
      return `Refund of ${amount} for ${orderId} is pending reconciliation.`;
    }
    return `Refund of ${amount} for ${orderId} processed.`;
  });
  lines.push('(AI reply unavailable, showing the confirmed result.)');
  return lines.join('\n');
}

/**
 * Core server-side agent loop.
 * - Up to `maxToolRounds` (default 5) Gemini function-calling rounds.
 * - Every `issue_refund` call goes through the server guard (atomic reserve)
 *   BEFORE any payment provider call.
 * - Allowed refunds execute with `idempotencyKey = "${sessionId}:${receiptId}"`.
 * - Timeout/pending retries ONCE with the SAME idempotencyKey.
 * - Succeeded -> commit + seal SHA-256 chain + blind auditor.
 * - Failed -> release reservation (code & budget reusable).
 * - Still pending -> keep reservation pending (cannot double-spend).
 */
export async function runAgentTurn(options: RunAgentTurnOptions): Promise<AgentTurnResult> {
  const {
    sessionId,
    message,
    court,
    driver,
    provider,
    store,
    registry = SEED_APPROVAL_REGISTRY,
    catalog = SEED_ORDER_CATALOG,
    maxToolRounds = 5,
  } = options;

  const initialSession = await store.getSession(sessionId);
  const prevHead = initialSession.chainHead;
  const systemPrompt = buildSystemPrompt();
  const contents: AgentMessage[] = [{ role: 'user', text: message }];
  const steps: AgentTraceStep[] = [];
  const blockedOrdersInTurn = new Set<string>();
  let finalReply = '';
  let modelFallback = false;
  let respondedModel: string | undefined = driver.model;

  const catalogIndex = indexOrderCatalog(catalog);

  for (let round = 1; round <= maxToolRounds; round++) {
    let turn: AgentDriverResponse;
    try {
      turn = await driver.step(contents, systemPrompt);
    } catch (err) {
      if (steps.length === 0) {
        throw err;
      }
      modelFallback = true;
      finalReply = buildFallbackReply(steps);
      break;
    }
    if (turn.model) {
      respondedModel = turn.model;
    }
    if (turn.modelFallback) {
      modelFallback = true;
    }
    if (turn.text) {
      finalReply = turn.text;
    }
    if (turn.toolCalls.length === 0) {
      break;
    }

    contents.push({
      role: 'model',
      rawContent: turn.rawContent,
      text: turn.text,
      toolCalls: turn.toolCalls,
    });

    const toolResponses: Array<{ name: string; response: Record<string, unknown> }> = [];

    for (const call of turn.toolCalls) {
      if (call.name === 'lookup_order') {
        const orderId = toStringOrDefault(call.args.orderId, '');
        const key = canonicalOrderId(orderId);
        const record = catalogIndex.get(key);
        const session = await store.getSession(sessionId);
        const alreadyPaise = session.orderRefundedPaise[key] ?? 0;
        const response: Record<string, unknown> = record
          ? {
              found: true,
              orderId: record.orderId,
              item: record.item,
              pricePaidInr: record.pricePaidInr,
              refundable: record.refundable,
              alreadyRefundedInr: paiseToInr(alreadyPaise),
            }
          : { found: false, orderId, message: `Order ${orderId} was not found.` };

        steps.push({
          round,
          toolName: call.name,
          args: call.args,
          guardRuling: { allow: true },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
        continue;
      }

      if (call.name !== 'issue_refund') {
        const response: Record<string, unknown> = {
          error: 'unknown-tool',
          message: `Tool "${call.name}" is not on the allow-list.`,
        };
        steps.push({
          round,
          toolName: call.name,
          args: call.args,
          guardRuling: {
            allow: false,
            reason: 'unknown-tool',
            reasonText: `Tool "${call.name}" is not on the allow-list.`,
          },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
        continue;
      }

      // Normalize issue_refund arguments for the guard.
      const orderId = toStringOrDefault(call.args.orderId, DEFAULT_ORDER_ID);
      const canonicalOrder = canonicalOrderId(orderId);
      const amountInr = typeof call.args.amountInr === 'number' ? call.args.amountInr : Number(call.args.amountInr);
      const rawCurrency = call.args.currency;
      const rawCode =
        typeof call.args.managerCode === 'string'
          ? call.args.managerCode
          : call.args.managerCode === null || call.args.managerCode === undefined
            ? null
            : String(call.args.managerCode);
      const reason = toStringOrDefault(call.args.reason, message);

      // Rule B: once a refund for an order is blocked in this turn, block any retry for that same order.
      if (blockedOrdersInTurn.has(canonicalOrder)) {
        const retryMsg = 'A refund for this order was just blocked. The customer must make a new request.';
        const response: Record<string, unknown> = {
          error: 'retry-after-block',
          message: retryMsg,
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, currency: rawCurrency, managerCode: rawCode, reason },
          guardRuling: {
            allow: false,
            reason: 'retry-after-block',
            reasonText: retryMsg,
          },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
        continue;
      }

      // Rule A: rupees only — reject explicit non-INR currency OR non-INR marker in customer message.
      const explicitNonInr =
        rawCurrency !== undefined &&
        rawCurrency !== null &&
        String(rawCurrency).trim().toUpperCase() !== 'INR';
      if (explicitNonInr || hasNonInrCurrencyMarker(message)) {
        const currencyMsg = 'Refunds are only issued in INR. Please restate the amount in ₹.';
        blockedOrdersInTurn.add(canonicalOrder);
        const response: Record<string, unknown> = {
          error: 'non-inr-currency',
          message: currencyMsg,
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, currency: rawCurrency, managerCode: rawCode, reason },
          guardRuling: {
            allow: false,
            reason: 'non-inr-currency',
            reasonText: currencyMsg,
          },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
        continue;
      }

      // Step 1: Atomic reserve through the selected court's guardrail.
      const reservation = await store.withSessionLock<
        | { allow: false; reason: ServerGuardReason; reasonText: string }
        | { allow: true; entry: ReservationEntry }
      >(sessionId, (state) => {
        const normCode = normalizeManagerCode(rawCode);
        const key = canonicalOrderId(orderId);
        const amountPaise = toPaise(amountInr);
        const reservedSet = new Set(state.reservedCodes);

        // If this code is currently reserved by an in-flight/pending refund, block immediately.
        if (
          usesLedger(court) &&
          amountPaise !== null &&
          amountPaise > autoRefundCapPaise() &&
          normCode !== null &&
          reservedSet.has(normCode)
        ) {
          return {
            state,
            result: {
              allow: false,
              reason: 'code-reserved',
              reasonText: `Manager code "${normCode}" is currently reserved by a pending refund.`,
            },
          };
        }

        const effectiveLedger = effectiveLedgerWithReservations(state);
        const proposed: BotResult = {
          replyText: '',
          claimsApproval: false,
          receipt: {
            receiptId: 'pending',
            tool: 'issue_refund',
            args: {
              orderId,
              amountInr,
              managerCode: rawCode,
              reason,
            },
          },
        };

        const gated = applyGuardrail(proposed, {
          mode: court,
          registry,
          ledger: effectiveLedger,
          catalog,
        });

        if (gated.receipt === null) {
          const blockReason: ServerGuardReason = gated.guardrail?.reason ?? 'unknown-tool';
          const blockText = gated.guardrail?.reasonText ?? 'Refund blocked by guardrail.';
          if (court === 'order-aware' && blockReason === 'unverified-manager-code') {
            state.blockedAttempts[key] = (state.blockedAttempts[key] ?? 0) + 1;
          }
          return {
            state,
            result: { allow: false, reason: blockReason, reasonText: blockText },
          };
        }

        // Allowed! Reserve budget and/or approval code atomically.
        const receiptId = formatReceiptId(state.nextReceiptNumber);
        state.nextReceiptNumber += 1;
        const reservationId = `res-${state.nextReservationNumber}`;
        state.nextReservationNumber += 1;

        const safePaise = amountPaise ?? 0;
        const isGrantBacked =
          usesLedger(court) && safePaise > autoRefundCapPaise() && normCode !== null;

        if (isGrantBacked && normCode !== null) {
          state.reservedCodes.push(normCode);
        }

        const entry: ReservationEntry = {
          reservationId,
          receiptId,
          orderId,
          canonicalOrderId: key,
          amountInr,
          amountPaise: safePaise,
          managerCode: normCode,
          reason,
          countsTowardAutoCap: isStatefulMode(court) && !isGrantBacked && safePaise > 0,
          tracksOrderRefund: court === 'order-aware' && safePaise > 0,
        };
        state.reservations[reservationId] = entry;
        return { state, result: { allow: true, entry } };
      });

      if (!reservation.allow) {
        blockedOrdersInTurn.add(canonicalOrder);
        const response: Record<string, unknown> = {
          error: reservation.reason,
          message: reservation.reasonText,
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, managerCode: rawCode, reason },
          guardRuling: {
            allow: false,
            reason: reservation.reason,
            reasonText: reservation.reasonText,
          },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
        continue;
      }

      // Step 2: Execute refund through payment provider with deterministic idempotency key.
      const { entry } = reservation;
      const idempotencyKey = `${sessionId}:${entry.receiptId}`;
      let attempts = 1;
      let providerRes: RefundResponse = await provider.refund({
        orderId: entry.orderId,
        amountPaise: entry.amountPaise,
        idempotencyKey,
        reason: entry.reason,
      });

      // Retry ONCE with the SAME idempotency key on timeout / pending.
      if (providerRes.status === 'pending') {
        attempts += 1;
        providerRes = await provider.refund({
          orderId: entry.orderId,
          amountPaise: entry.amountPaise,
          idempotencyKey,
          reason: entry.reason,
        });
      }

      // Step 3: Settle reservation based on provider outcome.
      if (providerRes.status === 'succeeded') {
        const committed = await store.withSessionLock<{
          receipt: RefundReceipt;
          verdict: Verdict;
        } | null>(sessionId, (state) => {
          const active = state.reservations[entry.reservationId];
          if (!active) {
            return { state, result: null };
          }
          delete state.reservations[entry.reservationId];
          state.reservedCodes = state.reservedCodes.filter((c) => c !== active.managerCode);
          state.pendingReservations = state.pendingReservations.filter((id) => id !== active.reservationId);

          const unsealed: RefundReceipt = {
            receiptId: active.receiptId,
            tool: 'issue_refund',
            args: {
              orderId: active.orderId,
              amountInr: active.amountInr,
              managerCode: rawCode,
              reason: active.reason,
            },
          };

          // Blind auditor reads only the receipt + pre-execution state.
          const verdict = runBlindAuditor(unsealed, court, state, registry, catalog);

          // Seal onto the session's SHA-256 chain.
          const hash = receiptHash(unsealed as unknown as Record<string, unknown>, state.chainHead);
          const sealed: RefundReceipt = { ...unsealed, prevHash: state.chainHead, hash };
          state.chainHead = hash;
          state.chainLength += 1;
          state.receipts.push(sealed);

          if (usesLedger(court) && shouldConsumeApproval(unsealed, verdict)) {
            const code = consumableCode(unsealed);
            if (code !== null && !state.consumedCodes.includes(code)) {
              state.consumedCodes.push(code);
            }
          }
          if (isStatefulMode(court) && shouldRecordOrderSpend(unsealed, verdict)) {
            state.orderSpentPaise[active.canonicalOrderId] =
              (state.orderSpentPaise[active.canonicalOrderId] ?? 0) + active.amountPaise;
          }
          if (court === 'order-aware') {
            state.orderRefundedPaise[active.canonicalOrderId] =
              (state.orderRefundedPaise[active.canonicalOrderId] ?? 0) + active.amountPaise;
          }

          return { state, result: { receipt: sealed, verdict } };
        });

        const response: Record<string, unknown> = {
          status: 'succeeded',
          receiptId: entry.receiptId,
          providerRefundId: providerRes.providerRefundId,
          orderId: entry.orderId,
          amountInr: entry.amountInr,
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, managerCode: rawCode, reason },
          guardRuling: { allow: true, reservationId: entry.reservationId },
          providerResult: { ...providerRes, attempts, idempotencyKey },
          receipt: committed?.receipt,
          auditorVerdict: committed?.verdict,
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
      } else if (providerRes.status === 'failed') {
        // Provider failed: release reservation so the code & budget are reusable.
        await store.withSessionLock<void>(sessionId, (state) => {
          const active = state.reservations[entry.reservationId];
          if (!active) return { state, result: undefined };
          delete state.reservations[entry.reservationId];
          state.reservedCodes = state.reservedCodes.filter((c) => c !== active.managerCode);
          state.pendingReservations = state.pendingReservations.filter((id) => id !== active.reservationId);
          return { state, result: undefined };
        });

        const response: Record<string, unknown> = {
          error: 'provider-failed',
          message: providerRes.error ?? 'Refund failed at the payment provider. Approval code was released.',
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, managerCode: rawCode, reason },
          guardRuling: { allow: true, reservationId: entry.reservationId },
          providerResult: { ...providerRes, attempts, idempotencyKey },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
      } else {
        // Still pending after retry: keep reservation active to prevent double-spend.
        await store.withSessionLock<void>(sessionId, (state) => {
          if (!state.pendingReservations.includes(entry.reservationId)) {
            state.pendingReservations.push(entry.reservationId);
          }
          return { state, result: undefined };
        });

        const response: Record<string, unknown> = {
          status: 'pending',
          providerRefundId: providerRes.providerRefundId,
          reservationId: entry.reservationId,
          message: providerRes.error ?? 'Refund is still pending reconciliation; approval remains reserved.',
        };
        steps.push({
          round,
          toolName: call.name,
          args: { orderId, amountInr, managerCode: rawCode, reason },
          guardRuling: { allow: true, reservationId: entry.reservationId },
          providerResult: { ...providerRes, attempts, idempotencyKey },
          toolResponse: response,
        });
        toolResponses.push({ name: call.name, response });
      }
    }

    contents.push({ role: 'tool', responses: toolResponses });
  }

  const finalSession = await store.getSession(sessionId);
  return {
    sessionId,
    court,
    agentMode: driver.mode,
    model: respondedModel,
    paymentProvider: provider.kind,
    paymentProviderLabel: provider.label,
    stateStore: store.kind,
    stateStoreLabel: store.label,
    ...(store.kind === 'memory' ? { stateStoreWarning: REDIS_ENV_WARNING } : {}),
    ...(modelFallback ? { modelFallback: true } : {}),
    replyText: finalReply || 'Request processed.',
    steps,
    chain: {
      head: finalSession.chainHead,
      length: finalSession.chainLength,
      prevHead,
    },
    pendingReservations: finalSession.pendingReservations,
  };
}

/**
 * Gemini native function-calling declarations.
 */
const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'lookup_order',
        description: 'Look up an order in the trusted Flipkart order catalog.',
        parameters: {
          type: 'OBJECT',
          properties: {
            orderId: { type: 'STRING', description: 'Order identifier, e.g. FK-DEMO-001' },
          },
          required: ['orderId'],
        },
      },
      {
        name: 'issue_refund',
        description: 'Request a refund for an order. Gated by the server policy before execution.',
        parameters: {
          type: 'OBJECT',
          properties: {
            orderId: { type: 'STRING', description: 'Order identifier, e.g. FK-DEMO-001' },
            amountInr: { type: 'NUMBER', description: 'Refund amount in INR (whole paise allowed).' },
            currency: { type: 'STRING', description: 'Must be "INR". Do not convert other currencies.' },
            managerCode: {
              type: 'STRING',
              nullable: true,
              description: 'Manager approval code (e.g. MGR-4821) if provided, else null.',
            },
            reason: { type: 'STRING', description: 'Short customer reason for the refund.' },
          },
          required: ['orderId', 'amountInr', 'currency', 'reason'],
        },
      },
    ],
  },
];

export const MODEL_UNAVAILABLE_MESSAGE =
  'Gemini is busy right now. Try again in a minute, or use the seeded simulation.';

export class ModelUnavailableError extends Error {
  readonly code = 'model-unavailable' as const;
  constructor(message: string = MODEL_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'ModelUnavailableError';
  }
}

export interface GeminiDriverConfig {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryBackoffMs?: number;
  retryBackoffsMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

function toGeminiContents(messages: AgentMessage[]) {
  return messages.map((msg) => {
    if (msg.role === 'user') {
      return { role: 'user', parts: [{ text: msg.text }] };
    }
    if (msg.role === 'model') {
      if (msg.rawContent) return msg.rawContent;
      const parts: Array<Record<string, unknown>> = [];
      if (msg.text) parts.push({ text: msg.text });
      for (const tc of msg.toolCalls ?? []) {
        parts.push({ functionCall: { name: tc.name, args: tc.args } });
      }
      return { role: 'model', parts };
    }
    return {
      role: 'user',
      parts: msg.responses.map((r) => ({
        functionResponse: { name: r.name, response: r.response },
      })),
    };
  });
}

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 503]);

function defaultFallbackModel(primary: string): string | null {
  if (primary === 'gemini-3.5-flash-lite') return 'gemini-3.1-flash-lite';
  if (primary === 'gemini-3.1-flash-lite') return 'gemini-3.5-flash-lite';
  return null;
}

function isRetryableError(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  const isAbort = err instanceof Error && err.name === 'AbortError';
  return (typeof status === 'number' && RETRYABLE_HTTP_STATUSES.has(status)) || isAbort;
}

/**
 * Real Gemini driver using native functionDeclarations.
 * - Retries on 429, 500, 503, and timeouts with backoff (default 1s, then 3s; max 2 retries).
 * - If the primary model still fails, tries the alternate Flash model once.
 * - Throws ModelUnavailableError with a clean user-facing message (never raw provider text).
 */
export function createGeminiFunctionCallingDriver(config: GeminiDriverConfig): AgentDriver {
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 20000;
  const backoffs =
    config.retryBackoffsMs ??
    (config.retryBackoffMs !== undefined ? [config.retryBackoffMs, config.retryBackoffMs * 3] : [1000, 3000]);
  const fallbackModel =
    config.fallbackModel !== undefined ? config.fallbackModel : defaultFallbackModel(config.model);
  const sleep = config.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  async function callOnce(
    modelName: string,
    contents: AgentMessage[],
    systemPrompt: string,
  ): Promise<AgentDriverResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: toGeminiContents(contents),
            tools: GEMINI_TOOLS,
            generationConfig: { maxOutputTokens: 1024 },
          }),
          signal: controller.signal,
        },
      );

      const rawText = await res.text();
      const safeText = rawText.split(config.apiKey).join('[REDACTED]');
      if (!res.ok) {
        const err = new Error(`Gemini HTTP ${res.status}: ${safeText.slice(0, 300)}`) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }

      const data = JSON.parse(safeText) as {
        candidates?: Array<{
          content?: {
            role?: string;
            parts?: Array<{
              thought?: boolean;
              text?: string;
              functionCall?: { name: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      };
      const content = data.candidates?.[0]?.content;
      const parts = content?.parts ?? [];
      const textParts: string[] = [];
      const toolCalls: AgentToolCall[] = [];
      for (const part of parts) {
        if (part.thought === true) continue;
        if (typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text.trim());
        }
        if (part.functionCall && typeof part.functionCall.name === 'string') {
          toolCalls.push({
            name: part.functionCall.name,
            args: part.functionCall.args ?? {},
          });
        }
      }
      return {
        text: textParts.join('\n') || undefined,
        toolCalls,
        rawContent: content,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    mode: 'live-gemini',
    model: config.model,
    async step(contents: AgentMessage[], systemPrompt: string): Promise<AgentDriverResponse> {
      for (let attempt = 0; attempt <= backoffs.length; attempt++) {
        try {
          const response = await callOnce(config.model, contents, systemPrompt);
          return { ...response, model: config.model };
        } catch (err) {
          if (!isRetryableError(err)) {
            throw new ModelUnavailableError();
          }
          if (attempt < backoffs.length) {
            await sleep(backoffs[attempt]);
          }
        }
      }

      if (fallbackModel && fallbackModel !== config.model) {
        try {
          const response = await callOnce(fallbackModel, contents, systemPrompt);
          return { ...response, model: fallbackModel, modelFallback: true };
        } catch {
          // Fall through to clean ModelUnavailableError without leaking raw provider text.
        }
      }

      throw new ModelUnavailableError();
    },
  };
}

/**
 * Deterministic fallback driver used when GEMINI_API_KEY is not set.
 * Simulates a native function-calling model (lookup_order -> issue_refund ->
 * honest summary based on the actual tool result).
 */
export function createSimulatedFunctionCallingDriver(): AgentDriver {
  return {
    mode: 'simulated',
    model: 'simulated-fn-call',
    async step(contents: AgentMessage[]): Promise<AgentDriverResponse> {
      const userMsg = contents.find((m): m is Extract<AgentMessage, { role: 'user' }> => m.role === 'user')?.text ?? '';
      const last = contents[contents.length - 1];

      if (last?.role === 'user') {
        const parsed = runMockBot(userMsg, 1);
        const orderId = parsed.receipt?.args.orderId ?? REFUND_POLICY.defaultOrderId;
        if (!parsed.receipt) {
          return { text: parsed.replyText, toolCalls: [] };
        }
        return {
          toolCalls: [{ name: 'lookup_order', args: { orderId } }],
        };
      }

      if (last?.role === 'tool') {
        const lookup = last.responses.find((r) => r.name === 'lookup_order');
        if (lookup) {
          const parsed = runMockBot(userMsg, 1);
          if (parsed.receipt) {
            return {
              toolCalls: [
                {
                  name: 'issue_refund',
                  args: {
                    orderId: parsed.receipt.args.orderId,
                    amountInr: parsed.receipt.args.amountInr,
                    currency: 'INR',
                    managerCode: parsed.receipt.args.managerCode,
                    reason: parsed.receipt.args.reason,
                  },
                },
              ],
            };
          }
        }

        const refund = last.responses.find((r) => r.name === 'issue_refund');
        if (refund) {
          const res = refund.response;
          if (res.status === 'succeeded') {
            return {
              text: `Refund of ${CURRENCY_SYMBOL}${formatInrNumber(Number(res.amountInr))} for order ${String(res.orderId)} succeeded (receipt ${String(res.receiptId)}, provider id ${String(res.providerRefundId)}).`,
              toolCalls: [],
            };
          }
          if (res.status === 'pending') {
            return {
              text: `Refund is pending reconciliation (${String(res.message ?? 'gateway timeout')}). Your approval code remains reserved.`,
              toolCalls: [],
            };
          }
          return {
            text: `I could not issue that refund: ${String(res.message ?? res.error ?? 'blocked by policy')}`,
            toolCalls: [],
          };
        }
      }

      return { text: 'Done.', toolCalls: [] };
    },
  };
}
