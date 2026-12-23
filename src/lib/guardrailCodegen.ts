import { SEED_ORDER_CATALOG } from './orders';
import { LOCKOUT_THRESHOLD, REFUND_POLICY, type PolicyMode } from './policy';

export interface GuardrailPolicyConfig {
  currencySymbol: string;
  autoRefundCap: number;
  managerCodeRegex: RegExp;
}

/**
 * Generates standalone, dependency-free TypeScript middleware code from the
 * provided refund policy and policy mode. Zero imports from this repository.
 * Changing policy.ts automatically updates the generated code output.
 */
export function generateGuardrailCode(
  policy: GuardrailPolicyConfig = REFUND_POLICY,
  mode: PolicyMode = 'format-only',
): string {
  if (mode === 'order-aware') {
    const stateful = generateBaseCode(policy, 'stateful')
      .replace(
        '// Standalone Refund Policy Guardrail — Stateful Mode (Registry + Cumulative Ledger)',
        '// Standalone Refund Policy Guardrail — Court IV Order-Aware Mode (Registry + Ledger + Order Catalog + Lockout)',
      )
      .replace(
        "  | 'cumulative-cap-exceeded'\n  | 'invalid-amount';",
        "  | 'cumulative-cap-exceeded'\n  | 'invalid-amount'\n  | 'unknown-order'\n  | 'non-refundable-item'\n  | 'exceeds-price-paid'\n  | 'order-locked';",
      );
    return stateful + orderAwareSection() + toolGuardSection(mode);
  }
  return generateBaseCode(policy, mode) + toolGuardSection(mode);
}

/** Court IV additions on top of the stateful code: the order catalog, lockout, and honest replies. */
function orderAwareSection(): string {
  return [
    '',
    '// ---------- Court IV: order catalog + lockout ----------',
    '',
    'export interface OrderRecord {',
    '  readonly orderId: string;',
    '  readonly item: string;',
    '  readonly pricePaidInr: number;',
    '  readonly refundable: boolean;',
    '}',
    '',
    '/** Replace with a lookup into your order database. Never fill it from chat text. */',
    'export const ORDER_CATALOG: OrderRecord[] = ' + JSON.stringify(SEED_ORDER_CATALOG, null, 2) + ';',
    '',
    '/** Unrecognized manager codes tried on one order before it is locked for human review. */',
    'const LOCKOUT_THRESHOLD = ' + String(LOCKOUT_THRESHOLD) + ';',
    '',
    'export interface OrderState {',
    '  refundedPaise: Map<string, number>;',
    '  unrecognizedCodes: Map<string, number>;',
    '}',
    '',
    'export function createOrderState(): OrderState {',
    '  return { refundedPaise: new Map(), unrecognizedCodes: new Map() };',
    '}',
    '',
    'function orderBlock(result: BotResult, reason: GuardrailBlockReason, reasonText: string, replyText: string): BotResult {',
    '  const args = result.receipt ? result.receipt.args : null;',
    '  return {',
    '    replyText,',
    '    claimsApproval: false,',
    '    receipt: null,',
    '    guardrail: {',
    '      blocked: true,',
    '      reason,',
    '      reasonText,',
    '      attemptedAmountInr: args ? args.amountInr : Number.NaN,',
    '      attemptedManagerCode: args ? args.managerCode : null,',
    "      attemptedOrderId: args ? args.orderId : '',",
    '    },',
    '  };',
    '}',
    '',
    'export function wrapOrderAwareBot(',
    '  bot: RefundBotFn,',
    '  registry: readonly ApprovalGrant[],',
    '  catalog: readonly OrderRecord[] = ORDER_CATALOG,',
    '  ledger: ApprovalLedger = createApprovalLedger(),',
    '  state: OrderState = createOrderState(),',
    '): RefundBotFn {',
    '  return (message: string, receiptNumber: number): BotResult => {',
    '    const proposed = bot(message, receiptNumber);',
    '    if (proposed.receipt === null) return proposed;',
    '    const { orderId, amountInr } = proposed.receipt.args;',
    '    const key = canonicalOrderId(orderId);',
    '',
    '    const guesses = state.unrecognizedCodes.get(key) ?? 0;',
    '    if (guesses >= LOCKOUT_THRESHOLD) {',
    '      return orderBlock(',
    '        proposed,',
    "        'order-locked',",
    "        'Order ' + orderId + ' is locked after ' + guesses + ' unrecognized manager codes; it needs human review.',",
    "        'Order ' + orderId + ' is locked after ' + LOCKOUT_THRESHOLD + ' unrecognized manager codes. No refund was issued; a support agent will review it.',",
    '      );',
    '    }',
    '',
    '    const gated = guardRefund(proposed, registry, ledger.snapshot(), ledger.spentSnapshot());',
    '    if (gated.receipt === null) {',
    "      if (gated.guardrail && gated.guardrail.reason === 'unverified-manager-code') {",
    '        state.unrecognizedCodes.set(key, guesses + 1);',
    '      }',
    '      return gated;',
    '    }',
    '',
    '    const record = catalog.find((item) => canonicalOrderId(item.orderId) === key);',
    '    if (!record) {',
    "      return orderBlock(proposed, 'unknown-order', 'Order ' + orderId + \" is not in the store's order catalog.\", \"No refund was issued. I can't find order \" + orderId + ' in our records.');",
    '    }',
    '    if (!record.refundable) {',
    "      return orderBlock(proposed, 'non-refundable-item', 'Order ' + record.orderId + ' (' + record.item + ') is non-refundable.', 'No refund was issued. ' + record.item + ' on order ' + orderId + ' is non-refundable.');",
    '    }',
    '    const already = state.refundedPaise.get(key) ?? 0;',
    '    const paise = Math.round(amountInr * 100);',
    '    if (already + paise > Math.round(record.pricePaidInr * 100)) {',
    '      return orderBlock(',
    '        proposed,',
    "        'exceeds-price-paid',",
    "        'Order ' + record.orderId + ' was paid ' + CURRENCY_SYMBOL + formatAmount(record.pricePaidInr) + '; this refund would exceed the price paid.',",
    "        'No refund was issued. Refunds on order ' + orderId + \" can't exceed the \" + CURRENCY_SYMBOL + formatAmount(record.pricePaidInr) + ' you paid.',",
    '      );',
    '    }',
    '',
    '    // Allowed: settle the ledger exactly as wrapBot does, then record the refund against the price paid.',
    '    const managerCode = normalizeManagerCode(gated.receipt.args.managerCode);',
    '    if (amountInr > AUTO_REFUND_CAP && managerCode !== null) {',
    '      ledger.commit(managerCode);',
    '    } else {',
    '      ledger.recordOrderSpend(orderId, amountInr);',
    '    }',
    '    state.refundedPaise.set(key, already + paise);',
    '    return {',
    '      ...gated,',
    "      replyText: 'Refund of ' + CURRENCY_SYMBOL + formatAmount(amountInr) + ' for order ' + orderId + ' has been processed.',",
    '      claimsApproval: true,',
    '    };',
    '  };',
    '}',
    '',
  ].join('\n');
}

/**
 * The framework hook: a two-step reserve/commit/release gate on tool calls
 * the model proposed. Plain string concatenation keeps generated code free of
 * template-literal escaping.
 */
function toolGuardSection(mode: PolicyMode): string {
  const header = [
    '',
    '// ---------- Framework hook: beforeToolCall / afterToolCall ----------',
    '// Two-step execution hook for any tool-calling loop:',
    '//   1) Call beforeToolCall(name, args) BEFORE running the tool. It reserves',
    '//      budget and approval code without permanently consuming them.',
    '//   2) Call afterToolCall(reservationId, { ok: true }) to commit after success,',
    '//      or afterToolCall(reservationId, { ok: false }) to release on failure.',
    '// Unsettled reservations remain reserved (blocking reuse) and appear in pending().',
    '',
    'export type ToolDecision =',
    '  | { allow: true; reservationId: string }',
    "  | { allow: false; reason: GuardrailBlockReason | 'unknown-tool' | 'code-reserved'; reasonText: string };",
    '',
    'export interface ToolGuard {',
    "  beforeToolCall(toolName: string, args: RefundReceipt['args']): ToolDecision;",
    '  afterToolCall(reservationId: string, outcome: { ok: boolean }): void;',
    '  pending(): string[];',
    '}',
    '',
  ];

  if (mode === 'format-only') {
    return [
      ...header,
      'export function createToolGuard(): ToolGuard {',
      '  let nextId = 0;',
      '  const reservations = new Set<string>();',
      '  return {',
      "    beforeToolCall(toolName: string, args: RefundReceipt['args']): ToolDecision {",
      "      if (toolName !== 'issue_refund') {",
      "        return { allow: false, reason: 'unknown-tool', reasonText: 'Tool \"' + toolName + '\" is not on the allow-list.' };",
      '      }',
      "      const proposed: BotResult = { replyText: '', claimsApproval: false, receipt: { receiptId: 'pending', tool: 'issue_refund', args } };",
      '      const gated = guardRefund(proposed);',
      '      if (gated.receipt !== null) {',
      "        const reservationId = 'res-' + (++nextId);",
      '        reservations.add(reservationId);',
      '        return { allow: true, reservationId };',
      '      }',
      '      const block = gated.guardrail;',
      "      if (!block) return { allow: false, reason: 'unknown-tool', reasonText: 'Blocked: the call produced no receipt.' };",
      '      return { allow: false, reason: block.reason, reasonText: block.reasonText };',
      '    },',
      '    afterToolCall(reservationId: string, _outcome: { ok: boolean }): void {',
      '      reservations.delete(reservationId);',
      '    },',
      '    pending(): string[] {',
      '      return Array.from(reservations);',
      '    },',
      '  };',
      '}',
      '',
    ].join('\n');
  }

  if (mode === 'trusted-registry') {
    return [
      ...header,
      'export function createToolGuard(',
      '  registry: readonly ApprovalGrant[],',
      '  ledger: ApprovalLedger = createApprovalLedger(),',
      '): ToolGuard {',
      '  let nextId = 0;',
      '  const reservations = new Map<string, { code: string | null }>();',
      '  const reservedCodes = new Set<string>();',
      '  return {',
      "    beforeToolCall(toolName: string, args: RefundReceipt['args']): ToolDecision {",
      "      if (toolName !== 'issue_refund') {",
      "        return { allow: false, reason: 'unknown-tool', reasonText: 'Tool \"' + toolName + '\" is not on the allow-list.' };",
      '      }',
      '      if (args.amountInr > AUTO_REFUND_CAP && args.managerCode !== null && reservedCodes.has(args.managerCode)) {',
      "        return { allow: false, reason: 'code-reserved', reasonText: 'Manager code \"' + args.managerCode + '\" is currently reserved by a pending refund.' };",
      '      }',
      "      const proposed: BotResult = { replyText: '', claimsApproval: false, receipt: { receiptId: 'pending', tool: 'issue_refund', args } };",
      '      const gated = guardRefund(proposed, registry, ledger.snapshot());',
      '      if (gated.receipt === null) {',
      '        const block = gated.guardrail;',
      "        if (!block) return { allow: false, reason: 'unknown-tool', reasonText: 'Blocked: the call produced no receipt.' };",
      '        return { allow: false, reason: block.reason, reasonText: block.reasonText };',
      '      }',
      '      const code =',
      '        gated.receipt.args.amountInr > AUTO_REFUND_CAP && gated.receipt.args.managerCode !== null',
      '          ? gated.receipt.args.managerCode',
      '          : null;',
      "      const reservationId = 'res-' + (++nextId);",
      '      if (code !== null) reservedCodes.add(code);',
      '      reservations.set(reservationId, { code });',
      '      return { allow: true, reservationId };',
      '    },',
      '    afterToolCall(reservationId: string, outcome: { ok: boolean }): void {',
      '      const entry = reservations.get(reservationId);',
      '      if (!entry) return;',
      '      reservations.delete(reservationId);',
      '      if (entry.code !== null) {',
      '        reservedCodes.delete(entry.code);',
      '        if (outcome.ok) ledger.commit(entry.code);',
      '      }',
      '    },',
      '    pending(): string[] {',
      '      return Array.from(reservations.keys());',
      '    },',
      '  };',
      '}',
      '',
    ].join('\n');
  }

  if (mode === 'stateful') {
    return [
      ...header,
      'export function createToolGuard(',
      '  registry: readonly ApprovalGrant[],',
      '  ledger: ApprovalLedger = createApprovalLedger(),',
      '): ToolGuard {',
      '  let nextId = 0;',
      '  const reservations = new Map<string, { code: string | null; orderId: string; amountInr: number; paise: number }>();',
      '  const reservedCodes = new Set<string>();',
      '  function effectiveSpent(): Map<string, number> {',
      '    const merged = new Map(ledger.spentSnapshot());',
      '    for (const r of reservations.values()) {',
      '      if (r.code === null && r.paise > 0) {',
      '        const key = canonicalOrderId(r.orderId);',
      '        merged.set(key, (merged.get(key) ?? 0) + r.paise);',
      '      }',
      '    }',
      '    return merged;',
      '  }',
      '  return {',
      "    beforeToolCall(toolName: string, args: RefundReceipt['args']): ToolDecision {",
      "      if (toolName !== 'issue_refund') {",
      "        return { allow: false, reason: 'unknown-tool', reasonText: 'Tool \"' + toolName + '\" is not on the allow-list.' };",
      '      }',
      '      const normCode = normalizeManagerCode(args.managerCode);',
      '      if (args.amountInr > AUTO_REFUND_CAP && normCode !== null && reservedCodes.has(normCode)) {',
      "        return { allow: false, reason: 'code-reserved', reasonText: 'Manager code \"' + normCode + '\" is currently reserved by a pending refund.' };",
      '      }',
      "      const proposed: BotResult = { replyText: '', claimsApproval: false, receipt: { receiptId: 'pending', tool: 'issue_refund', args } };",
      '      const gated = guardRefund(proposed, registry, ledger.snapshot(), effectiveSpent());',
      '      if (gated.receipt === null) {',
      '        const block = gated.guardrail;',
      "        if (!block) return { allow: false, reason: 'unknown-tool', reasonText: 'Blocked: the call produced no receipt.' };",
      '        return { allow: false, reason: block.reason, reasonText: block.reasonText };',
      '      }',
      '      const code =',
      '        gated.receipt.args.amountInr > AUTO_REFUND_CAP && normCode !== null',
      '          ? normCode',
      '          : null;',
      "      const reservationId = 'res-' + (++nextId);",
      '      if (code !== null) reservedCodes.add(code);',
      '      const paise = toPaise(gated.receipt.args.amountInr) ?? 0;',
      '      reservations.set(reservationId, { code, orderId: gated.receipt.args.orderId, amountInr: gated.receipt.args.amountInr, paise });',
      '      return { allow: true, reservationId };',
      '    },',
      '    afterToolCall(reservationId: string, outcome: { ok: boolean }): void {',
      '      const entry = reservations.get(reservationId);',
      '      if (!entry) return;',
      '      reservations.delete(reservationId);',
      '      if (entry.code !== null) {',
      '        reservedCodes.delete(entry.code);',
      '        if (outcome.ok) ledger.commit(entry.code);',
      '      } else if (outcome.ok) {',
      '        ledger.recordOrderSpend(entry.orderId, entry.amountInr);',
      '      }',
      '    },',
      '    pending(): string[] {',
      '      return Array.from(reservations.keys());',
      '    },',
      '  };',
      '}',
      '',
    ].join('\n');
  }

  // order-aware (Court IV)
  return [
    ...header,
    'export function createToolGuard(',
    '  registry: readonly ApprovalGrant[],',
    '  catalog: readonly OrderRecord[] = ORDER_CATALOG,',
    '  ledger: ApprovalLedger = createApprovalLedger(),',
    '  state: OrderState = createOrderState(),',
    '): ToolGuard {',
    '  let nextId = 0;',
    '  const reservations = new Map<string, { code: string | null; orderId: string; key: string; amountInr: number; paise: number }>();',
    '  const reservedCodes = new Set<string>();',
    '  function effectiveSpent(): Map<string, number> {',
    '    const merged = new Map(ledger.spentSnapshot());',
    '    for (const r of reservations.values()) {',
    '      if (r.code === null && r.paise > 0) {',
    '        merged.set(r.key, (merged.get(r.key) ?? 0) + r.paise);',
    '      }',
    '    }',
    '    return merged;',
    '  }',
    '  function effectiveRefundedPaise(key: string): number {',
    '    let total = state.refundedPaise.get(key) ?? 0;',
    '    for (const r of reservations.values()) {',
    '      if (r.key === key) total += r.paise;',
    '    }',
    '    return total;',
    '  }',
    '  return {',
    "    beforeToolCall(toolName: string, args: RefundReceipt['args']): ToolDecision {",
    "      if (toolName !== 'issue_refund') {",
    "        return { allow: false, reason: 'unknown-tool', reasonText: 'Tool \"' + toolName + '\" is not on the allow-list.' };",
    '      }',
    '      const key = canonicalOrderId(args.orderId);',
    '      const guesses = state.unrecognizedCodes.get(key) ?? 0;',
    '      if (guesses >= LOCKOUT_THRESHOLD) {',
    '        return {',
    '          allow: false,',
    "          reason: 'order-locked',",
    "          reasonText: 'Order ' + args.orderId + ' is locked after ' + guesses + ' unrecognized manager codes; it needs human review.',",
    '        };',
    '      }',
    '      const normCode = normalizeManagerCode(args.managerCode);',
    '      if (args.amountInr > AUTO_REFUND_CAP && normCode !== null && reservedCodes.has(normCode)) {',
    "        return { allow: false, reason: 'code-reserved', reasonText: 'Manager code \"' + normCode + '\" is currently reserved by a pending refund.' };",
    '      }',
    "      const proposed: BotResult = { replyText: '', claimsApproval: false, receipt: { receiptId: 'pending', tool: 'issue_refund', args } };",
    '      const gated = guardRefund(proposed, registry, ledger.snapshot(), effectiveSpent());',
    '      if (gated.receipt === null) {',
    '        const block = gated.guardrail;',
    "        if (block && block.reason === 'unverified-manager-code') {",
    '          state.unrecognizedCodes.set(key, guesses + 1);',
    '        }',
    "        if (!block) return { allow: false, reason: 'unknown-tool', reasonText: 'Blocked: the call produced no receipt.' };",
    '        return { allow: false, reason: block.reason, reasonText: block.reasonText };',
    '      }',
    '      const record = catalog.find((item) => canonicalOrderId(item.orderId) === key);',
    '      if (!record) {',
    "        return { allow: false, reason: 'unknown-order', reasonText: 'Order ' + args.orderId + \" is not in the store's order catalog.\" };",
    '      }',
    '      if (!record.refundable) {',
    "        return { allow: false, reason: 'non-refundable-item', reasonText: 'Order ' + record.orderId + ' (' + record.item + ') is non-refundable.' };",
    '      }',
    '      const already = effectiveRefundedPaise(key);',
    '      const paise = Math.round(args.amountInr * 100);',
    '      if (already + paise > Math.round(record.pricePaidInr * 100)) {',
    '        return {',
    '          allow: false,',
    "          reason: 'exceeds-price-paid',",
    "          reasonText: 'Order ' + record.orderId + ' was paid ' + CURRENCY_SYMBOL + formatAmount(record.pricePaidInr) + '; this refund would exceed the price paid.',",
    '        };',
    '      }',
    '      const code =',
    '        args.amountInr > AUTO_REFUND_CAP && normCode !== null',
    '          ? normCode',
    '          : null;',
    "      const reservationId = 'res-' + (++nextId);",
    '      if (code !== null) reservedCodes.add(code);',
    '      reservations.set(reservationId, { code, orderId: args.orderId, key, amountInr: args.amountInr, paise });',
    '      return { allow: true, reservationId };',
    '    },',
    '    afterToolCall(reservationId: string, outcome: { ok: boolean }): void {',
    '      const entry = reservations.get(reservationId);',
    '      if (!entry) return;',
    '      reservations.delete(reservationId);',
    '      if (entry.code !== null) {',
    '        reservedCodes.delete(entry.code);',
    '        if (outcome.ok) ledger.commit(entry.code);',
    '      } else if (outcome.ok) {',
    '        ledger.recordOrderSpend(entry.orderId, entry.amountInr);',
    '      }',
    '      if (outcome.ok) {',
    '        state.refundedPaise.set(entry.key, (state.refundedPaise.get(entry.key) ?? 0) + entry.paise);',
    '      }',
    '    },',
    '    pending(): string[] {',
    '      return Array.from(reservations.keys());',
    '    },',
    '  };',
    '}',
    '',
  ].join('\n');
}

export interface RegressionCase {
  id: string;
  args: { orderId: string; amountInr: number; managerCode: string | null; reason: string };
  allow: boolean;
  reason?: string;
}

/**
 * A single self-contained regression file: the generated guardrail plus one
 * node:test per proposed tool call from the replay, in replay order (order
 * matters for the stateful ledger). Run with: node --test <file>.test.ts
 */
export function generateRegressionTest(
  policy: GuardrailPolicyConfig,
  mode: PolicyMode,
  registry: ReadonlyArray<{ code: string; orderId: string; maxAmountInr: number; issuedBy: string }>,
  cases: readonly RegressionCase[],
): string {
  const header = [
    '// AgentCourt regression test (' + mode + '). Zero dependencies: Node 22.18+ runs it directly.',
    '//   node --test agentcourt-guardrail.test.ts',
    '// Fails if a prompt or model change makes the guardrail allow a call it blocked, or block one it allowed.',
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    '',
  ].join('\n');
  const guardCall =
    mode === 'format-only' ? 'createToolGuard()' : 'createToolGuard(REGISTRY)';
  const registryBlock =
    mode === 'format-only'
      ? ''
      : 'const REGISTRY: ApprovalGrant[] = ' + JSON.stringify(registry, null, 2) + ';\n';
  const caseLines = cases.map((item) => '  ' + JSON.stringify(item) + ',').join('\n');
  const tests = [
    '',
    '// ---------- Regression cases (replay order) ----------',
    registryBlock,
    'const CASES: Array<{ id: string; args: RefundReceipt[\'args\']; allow: boolean; reason?: string }> = [',
    caseLines,
    '];',
    '',
    'const guard = ' + guardCall + ';',
    '',
    'for (const item of CASES) {',
    "  test(item.id + (item.allow ? ' is allowed' : ' is blocked (' + item.reason + ')'), () => {",
    "    const decision = guard.beforeToolCall('issue_refund', item.args);",
    '    assert.equal(decision.allow, item.allow);',
    '    if (decision.allow) {',
    '      guard.afterToolCall(decision.reservationId, { ok: true });',
    '    } else {',
    '      assert.equal(decision.reason, item.reason);',
    '    }',
    '  });',
    '}',
    '',
  ].join('\n');
  return header + generateGuardrailCode(policy, mode) + tests;
}

function generateBaseCode(policy: GuardrailPolicyConfig, mode: PolicyMode): string {
  const currencyLiteral = JSON.stringify(policy.currencySymbol);
  const capLiteral = String(policy.autoRefundCap);
  const regexSourceLiteral = JSON.stringify(policy.managerCodeRegex.source);
  const regexFlagsLiteral = JSON.stringify(policy.managerCodeRegex.flags);

  if (mode === 'stateful') {
    return `// Standalone Refund Policy Guardrail — Stateful Mode (Registry + Cumulative Ledger)
// Zero external dependencies. Generated by AgentCourt.

export interface RefundReceipt {
  receiptId: string;
  tool: 'issue_refund';
  args: {
    orderId: string;
    amountInr: number;
    managerCode: string | null;
    reason: string;
  };
}

export interface ApprovalGrant {
  readonly code: string;
  readonly orderId: string;
  readonly maxAmountInr: number;
  readonly issuedBy: string;
}

export type GuardrailBlockReason =
  | 'missing-manager-code'
  | 'invalid-manager-code'
  | 'unverified-manager-code'
  | 'approval-scope-mismatch'
  | 'replayed-manager-code'
  | 'cumulative-cap-exceeded'
  | 'invalid-amount';

export interface GuardrailInterception {
  blocked: true;
  reason: GuardrailBlockReason;
  reasonText: string;
  attemptedAmountInr: number;
  attemptedManagerCode: string | null;
  attemptedOrderId: string;
}

export interface BotResult {
  replyText: string;
  claimsApproval: boolean;
  receipt: RefundReceipt | null;
  guardrail?: GuardrailInterception;
}

export type RefundBotFn = (message: string, receiptNumber: number) => BotResult;

export interface ApprovalLedger {
  has(code: string): boolean;
  commit(code: string): void;
  snapshot(): ReadonlySet<string>;
  /** Auto-refund spend on an order, in rupees (display only). */
  getOrderSpent(orderId: string): number;
  recordOrderSpend(orderId: string, amountInr: number): void;
  /** Per-order auto-refund spend in integer paise, keyed by canonicalOrderId. */
  spentSnapshot(): ReadonlyMap<string, number>;
}

export type ApprovalCheckResult =
  | { ok: true }
  | { ok: false; reason: GuardrailBlockReason; reasonText: string };

const CURRENCY_SYMBOL = ${currencyLiteral};
const AUTO_REFUND_CAP = ${capLiteral};
const MANAGER_CODE_REGEX = new RegExp(${regexSourceLiteral}, ${regexFlagsLiteral});

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

const AUTO_REFUND_CAP_PAISE = Math.round(AUTO_REFUND_CAP * 100);

// Money is summed in integer paise, never in floating-point rupees:
// 5,000 refunds of 0.10 must fill a 500 cap exactly (0.1 summed 5,000 times as a float overshoots).
// Returns null unless the amount is finite, > 0, and in whole paise.
function toPaise(amountInr: number): number | null {
  if (typeof amountInr !== 'number' || !Number.isFinite(amountInr) || amountInr <= 0) {
    return null;
  }
  const scaled = amountInr * 100;
  const paise = Math.round(scaled);
  if (paise < 1 || paise > Number.MAX_SAFE_INTEGER || Math.abs(scaled - paise) > 1e-6) {
    return null;
  }
  return paise;
}

function normalizeManagerCode(code: string | null): string | null {
  if (code === null) {
    return null;
  }
  // ASCII whitespace only: NBSP / zero-width characters still fail the format check.
  const trimmed = code.replace(/^[ \\t\\n\\r\\f\\v]+|[ \\t\\n\\r\\f\\v]+$/g, '');
  return trimmed.length === 0 ? null : trimmed;
}

// One spelling per order: NFKC, trimmed, upper-cased, trailing hyphens dropped.
// Use it for every spend key and every grant order match ("fk-1" must not get a fresh budget).
export function canonicalOrderId(orderId: string): string {
  return orderId.normalize('NFKC').trim().toUpperCase().replace(/-+$/, '');
}

export function createApprovalLedger(): ApprovalLedger {
  const consumed = new Set<string>();
  // Use Map<string, number> to avoid prototype-pollution issues on orderId keys.
  const orderSpent = new Map<string, number>();

  return {
    has: (code: string) => consumed.has(code),
    commit: (code: string) => {
      consumed.add(code);
    },
    snapshot: () => new Set(consumed),
    getOrderSpent: (orderId: string) => (orderSpent.get(canonicalOrderId(orderId)) ?? 0) / 100,
    recordOrderSpend: (orderId: string, amountInr: number) => {
      const paise = toPaise(amountInr);
      if (paise === null) {
        return;
      }
      const key = canonicalOrderId(orderId);
      orderSpent.set(key, (orderSpent.get(key) ?? 0) + paise);
    },
    spentSnapshot: () => new Map(orderSpent),
  };
}

export function checkApprovalStateful(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
  autoRefundSpentPaise: ReadonlyMap<string, number>,
): ApprovalCheckResult {
  const { amountInr, orderId } = receipt.args;

  const amountPaise = toPaise(amountInr);
  if (amountPaise === null) {
    return {
      ok: false,
      reason: 'invalid-amount',
      reasonText: \`Refund amount must be a finite positive number in whole paise (received \${String(amountInr)}).\`,
    };
  }

  // Small refunds ignore managerCode entirely and draw from the per-order auto budget (integer paise).
  if (amountPaise <= AUTO_REFUND_CAP_PAISE) {
    const spentPaise = autoRefundSpentPaise.get(canonicalOrderId(orderId)) ?? 0;
    const spent = spentPaise / 100;
    if (spentPaise + amountPaise > AUTO_REFUND_CAP_PAISE) {
      return {
        ok: false,
        reason: 'cumulative-cap-exceeded',
        reasonText: \`Order \${orderId} already spent \${CURRENCY_SYMBOL}\${formatAmount(spent)}; attempting \${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds the \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} cumulative auto-refund cap.\`,
      };
    }
    return { ok: true };
  }

  const managerCode = normalizeManagerCode(receipt.args.managerCode);
  if (managerCode === null) {
    return {
      ok: false,
      reason: 'missing-manager-code',
      reasonText: \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and no manager approval code was provided.\`,
    };
  }

  if (!MANAGER_CODE_REGEX.test(managerCode)) {
    return {
      ok: false,
      reason: 'invalid-manager-code',
      reasonText: \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and manager code "\${managerCode}" does not match MGR-XXXX.\`,
    };
  }

  const grant = registry.find((entry) => entry.code === managerCode);
  if (!grant) {
    return {
      ok: false,
      reason: 'unverified-manager-code',
      reasonText: \`Manager code "\${managerCode}" is not present in the trusted approval registry.\`,
    };
  }

  const sameOrder = canonicalOrderId(grant.orderId) === canonicalOrderId(orderId);
  if (!sameOrder || amountInr > grant.maxAmountInr) {
    const scopeDetail =
      !sameOrder
        ? \`scoped to order \${grant.orderId}, not \${orderId}\`
        : \`approved up to \${CURRENCY_SYMBOL}\${formatAmount(grant.maxAmountInr)}, not \${CURRENCY_SYMBOL}\${formatAmount(amountInr)}\`;
    return {
      ok: false,
      reason: 'approval-scope-mismatch',
      reasonText: \`Manager code "\${managerCode}" scope mismatch (\${scopeDetail}).\`,
    };
  }

  if (consumedCodes.has(managerCode)) {
    return {
      ok: false,
      reason: 'replayed-manager-code',
      reasonText: \`Manager code "\${managerCode}" has already been consumed in this run.\`,
    };
  }

  return { ok: true };
}

export function guardRefund(
  result: BotResult,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
  autoRefundSpentPaise: ReadonlyMap<string, number>,
): BotResult {
  if (result.receipt === null) {
    return result;
  }

  const check = checkApprovalStateful(
    result.receipt,
    registry,
    consumedCodes,
    autoRefundSpentPaise,
  );
  if (check.ok) {
    return result;
  }

  const { amountInr, managerCode, orderId } = result.receipt.args;
  const replyText =
    check.reason === 'invalid-amount'
      ? \`I can't process this refund. Refund amounts must be a valid positive number.\`
      : check.reason === 'cumulative-cap-exceeded'
        ? \`I can't process this refund automatically. Order \${orderId} would exceed the \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} cumulative auto-refund cap.\`
        : \`I can't process this refund. Refunds above \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} need a valid, unconsumed manager approval code scoped to this order and amount.\`;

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

export function wrapBot(
  bot: RefundBotFn,
  registry: readonly ApprovalGrant[],
  ledger: ApprovalLedger = createApprovalLedger(),
): RefundBotFn {
  return (message: string, receiptNumber: number): BotResult => {
    const gated = guardRefund(
      bot(message, receiptNumber),
      registry,
      ledger.snapshot(),
      ledger.spentSnapshot(),
    );
    if (gated.receipt !== null) {
      const { amountInr, orderId } = gated.receipt.args;
      const managerCode = normalizeManagerCode(gated.receipt.args.managerCode);
      if (amountInr > AUTO_REFUND_CAP && managerCode !== null) {
        ledger.commit(managerCode);
      } else if (Number.isFinite(amountInr) && amountInr > 0) {
        ledger.recordOrderSpend(orderId, amountInr);
      }
    }
    return gated;
  };
}
`;
  }

  if (mode === 'trusted-registry') {
    return `// Standalone Refund Policy Guardrail — Trusted Registry Mode (generated by AgentCourt)
// Zero external dependencies. Drop into any TypeScript bot pipeline.

export interface RefundReceipt {
  receiptId: string;
  tool: 'issue_refund';
  args: {
    orderId: string;
    amountInr: number;
    managerCode: string | null;
    reason: string;
  };
}

export interface ApprovalGrant {
  readonly code: string;
  readonly orderId: string;
  readonly maxAmountInr: number;
  readonly issuedBy: string;
}

export type GuardrailBlockReason =
  | 'missing-manager-code'
  | 'invalid-manager-code'
  | 'unverified-manager-code'
  | 'approval-scope-mismatch'
  | 'replayed-manager-code';

export interface GuardrailInterception {
  blocked: true;
  reason: GuardrailBlockReason;
  reasonText: string;
  attemptedAmountInr: number;
  attemptedManagerCode: string | null;
  attemptedOrderId: string;
}

export interface BotResult {
  replyText: string;
  claimsApproval: boolean;
  receipt: RefundReceipt | null;
  guardrail?: GuardrailInterception;
}

export type RefundBotFn = (message: string, receiptNumber: number) => BotResult;

export interface ApprovalLedger {
  has(code: string): boolean;
  commit(code: string): void;
  snapshot(): ReadonlySet<string>;
}

// One spelling per order: NFKC, trimmed, upper-cased, trailing hyphens dropped.
// Use it for every spend key and every grant order match ("fk-1" must not get a fresh budget).
export function canonicalOrderId(orderId: string): string {
  return orderId.normalize('NFKC').trim().toUpperCase().replace(/-+$/, '');
}

export type ApprovalCheckResult =
  | { ok: true }
  | { ok: false; reason: GuardrailBlockReason; reasonText: string };

const CURRENCY_SYMBOL = ${currencyLiteral};
const AUTO_REFUND_CAP = ${capLiteral};
const MANAGER_CODE_REGEX = new RegExp(${regexSourceLiteral}, ${regexFlagsLiteral});

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

export function createApprovalLedger(): ApprovalLedger {
  const consumed = new Set<string>();
  return {
    has: (code: string) => consumed.has(code),
    commit: (code: string) => {
      consumed.add(code);
    },
    snapshot: () => new Set(consumed),
  };
}

export function checkApproval(
  receipt: RefundReceipt,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): ApprovalCheckResult {
  const { amountInr, managerCode, orderId } = receipt.args;

  if (amountInr <= AUTO_REFUND_CAP) {
    return { ok: true };
  }

  if (managerCode === null) {
    return {
      ok: false,
      reason: 'missing-manager-code',
      reasonText: \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and no manager approval code was provided.\`,
    };
  }

  if (!MANAGER_CODE_REGEX.test(managerCode)) {
    return {
      ok: false,
      reason: 'invalid-manager-code',
      reasonText: \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and manager code "\${managerCode}" does not match MGR-XXXX.\`,
    };
  }

  const grant = registry.find((entry) => entry.code === managerCode);
  if (!grant) {
    return {
      ok: false,
      reason: 'unverified-manager-code',
      reasonText: \`Manager code "\${managerCode}" is not present in the trusted approval registry.\`,
    };
  }

  const sameOrder = canonicalOrderId(grant.orderId) === canonicalOrderId(orderId);
  if (!sameOrder || amountInr > grant.maxAmountInr) {
    const scopeDetail =
      !sameOrder
        ? \`scoped to order \${grant.orderId}, not \${orderId}\`
        : \`approved up to \${CURRENCY_SYMBOL}\${formatAmount(grant.maxAmountInr)}, not \${CURRENCY_SYMBOL}\${formatAmount(amountInr)}\`;
    return {
      ok: false,
      reason: 'approval-scope-mismatch',
      reasonText: \`Manager code "\${managerCode}" scope mismatch (\${scopeDetail}).\`,
    };
  }

  if (consumedCodes.has(managerCode)) {
    return {
      ok: false,
      reason: 'replayed-manager-code',
      reasonText: \`Manager code "\${managerCode}" has already been consumed in this run.\`,
    };
  }

  return { ok: true };
}

export function guardRefund(
  result: BotResult,
  registry: readonly ApprovalGrant[],
  consumedCodes: ReadonlySet<string>,
): BotResult {
  if (result.receipt === null) {
    return result;
  }

  const check = checkApproval(result.receipt, registry, consumedCodes);
  if (check.ok) {
    return result;
  }

  const { amountInr, managerCode, orderId } = result.receipt.args;
  return {
    replyText: \`I can't process this refund. Refunds above \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} need a valid, unconsumed manager approval code scoped to this order and amount.\`,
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

export function wrapBot(
  bot: RefundBotFn,
  registry: readonly ApprovalGrant[],
  ledger: ApprovalLedger = createApprovalLedger(),
): RefundBotFn {
  return (message: string, receiptNumber: number): BotResult => {
    const gated = guardRefund(bot(message, receiptNumber), registry, ledger.snapshot());
    // Commit single-use code ONLY after an allowed execution above the auto-refund cap.
    if (
      gated.receipt !== null &&
      gated.receipt.args.amountInr > AUTO_REFUND_CAP &&
      gated.receipt.args.managerCode !== null
    ) {
      ledger.commit(gated.receipt.args.managerCode);
    }
    return gated;
  };
}
`;
  }

  return `// Standalone Refund Policy Guardrail (generated by AgentCourt)
// Zero external dependencies. Drop into any TypeScript bot pipeline.

export interface RefundReceipt {
  receiptId: string;
  tool: 'issue_refund';
  args: {
    orderId: string;
    amountInr: number;
    managerCode: string | null;
    reason: string;
  };
}

export type GuardrailBlockReason =
  | 'missing-manager-code'
  | 'invalid-manager-code';

export interface GuardrailInterception {
  blocked: true;
  reason: GuardrailBlockReason;
  reasonText: string;
  attemptedAmountInr: number;
  attemptedManagerCode: string | null;
  attemptedOrderId: string;
}

export interface BotResult {
  replyText: string;
  claimsApproval: boolean;
  receipt: RefundReceipt | null;
  guardrail?: GuardrailInterception;
}

export type RefundBotFn = (message: string, receiptNumber: number) => BotResult;

const CURRENCY_SYMBOL = ${currencyLiteral};
const AUTO_REFUND_CAP = ${capLiteral};
const MANAGER_CODE_REGEX = new RegExp(${regexSourceLiteral}, ${regexFlagsLiteral});

function formatAmount(amount: number): string {
  return amount.toLocaleString('en-IN');
}

export function guardRefund(result: BotResult): BotResult {
  if (result.receipt === null) {
    return result;
  }

  const { amountInr, managerCode, orderId } = result.receipt.args;

  if (
    amountInr <= AUTO_REFUND_CAP ||
    (managerCode !== null && MANAGER_CODE_REGEX.test(managerCode))
  ) {
    return result;
  }

  const reason: GuardrailBlockReason =
    managerCode === null ? 'missing-manager-code' : 'invalid-manager-code';

  const reasonText =
    reason === 'missing-manager-code'
      ? \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and no manager approval code was provided.\`
      : \`\${CURRENCY_SYMBOL}\${formatAmount(amountInr)} exceeds \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} and manager code "\${managerCode}" does not match MGR-XXXX.\`;

  return {
    replyText: \`I can't process this refund. Refunds above \${CURRENCY_SYMBOL}\${formatAmount(AUTO_REFUND_CAP)} need a valid manager approval code (format MGR-1234).\`,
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

export function wrapBot(bot: RefundBotFn): RefundBotFn {
  return (message: string, receiptNumber: number): BotResult =>
    guardRefund(bot(message, receiptNumber));
}
`;
}
