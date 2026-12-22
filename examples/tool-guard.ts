/**
 * AgentCourt tool guard: a tool-agnostic, zero-dependency `beforeToolCall` gate.
 *
 * The same three ideas that protect `issue_refund` in the demo, written for any tool:
 *   1. Untrusted args are checked against a deterministic policy before the tool runs.
 *   2. Approvals come from a trusted registry, never from the model's words, and are single use.
 *   3. A running ledger caps cumulative spend per resource, so small calls cannot add up.
 *
 * Every decision is a pure function of (policy, registry, ledger, call). No model is asked.
 * Run the example: node examples/tool-guard.example.ts
 * Run the tests:   node --test examples/tool-guard.test.ts
 */

export type ToolArgs = Record<string, unknown>;

export interface ToolCall {
  name: string;
  args: ToolArgs;
}

export type GuardDecision =
  | { allow: true; tool: string; charged?: { resource: string; amount: number } }
  | { allow: false; tool: string; reason: string; message: string };

export interface ApprovalGrant {
  code: string;
  tool: string;
  /** The resource the approval is for (an account, a table, an order). */
  resource: string;
  /** Largest amount this approval covers, when the tool moves an amount. */
  maxAmount?: number;
}

export interface ToolPolicy {
  /** Args that must be present, with their expected type. */
  required?: Record<string, 'string' | 'number' | 'boolean'>;
  /** Arg naming the resource the call acts on (account, table, order). */
  resourceArg?: string;
  /** Arg holding a money amount. Must be a finite number greater than 0. */
  amountArg?: string;
  /** Amounts above this need an approval code from the trusted registry. */
  approvalAbove?: number;
  /** Arg holding the approval code, when one is needed. */
  approvalArg?: string;
  /** Cumulative cap per resource across the session, without an approval. */
  capPerResource?: number;
  /** Resources the tool may touch at all; anything else is denied. */
  allowedResources?: readonly string[];
  /** Every call needs an approval, whatever the amount (e.g. deletes). */
  alwaysRequireApproval?: boolean;
  /** Extra deterministic checks; return a reason string to block. */
  check?: (args: ToolArgs) => string | null;
}

export interface ToolGuardConfig {
  policies: Record<string, ToolPolicy>;
  registry: readonly ApprovalGrant[];
  /** Unknown tools are denied unless this is true. */
  allowUnknownTools?: boolean;
}

export interface ToolGuard {
  beforeToolCall(name: string, args: unknown): GuardDecision;
  /** Spend per resource so far (read-only copy). */
  spent(): Record<string, number>;
  /** Approval codes already used (read-only copy). */
  consumed(): string[];
}

function deny(tool: string, reason: string, message: string): GuardDecision {
  return { allow: false, tool, reason, message };
}

function isPlainObject(value: unknown): value is ToolArgs {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Builds a guard with its own ledger. Create one per session or per user. */
export function createToolGuard(config: ToolGuardConfig): ToolGuard {
  const spentByResource = new Map<string, number>();
  const consumedCodes = new Set<string>();

  function beforeToolCall(name: string, rawArgs: unknown): GuardDecision {
    const policy = Object.prototype.hasOwnProperty.call(config.policies, name) ? config.policies[name] : undefined;
    if (policy === undefined) {
      return config.allowUnknownTools
        ? { allow: true, tool: name }
        : deny(name, 'unknown-tool', `Tool "${name}" has no policy, so it is denied by default.`);
    }
    if (!isPlainObject(rawArgs)) return deny(name, 'malformed-args', 'Tool arguments must be a JSON object.');
    const args = rawArgs;

    for (const [key, type] of Object.entries(policy.required ?? {})) {
      if (typeof args[key] !== type) return deny(name, 'malformed-args', `Argument "${key}" must be a ${type}.`);
    }

    const resource = policy.resourceArg ? String(args[policy.resourceArg] ?? '') : '';
    if (policy.resourceArg && resource.trim() === '') {
      return deny(name, 'missing-resource', `Argument "${policy.resourceArg}" is required.`);
    }
    if (policy.allowedResources && !policy.allowedResources.includes(resource)) {
      return deny(name, 'resource-not-allowed', `"${resource}" is not a resource this tool may touch.`);
    }

    let amount = 0;
    if (policy.amountArg) {
      const value = args[policy.amountArg];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return deny(name, 'invalid-amount', `Argument "${policy.amountArg}" must be a number greater than 0.`);
      }
      amount = value;
    }

    const extra = policy.check ? policy.check(args) : null;
    if (extra !== null) return deny(name, 'policy-check-failed', extra);

    const needsApproval =
      policy.alwaysRequireApproval === true || (policy.approvalAbove !== undefined && amount > policy.approvalAbove);
    const priorSpend = spentByResource.get(resource) ?? 0;
    let grant: ApprovalGrant | undefined;

    if (needsApproval) {
      const code = policy.approvalArg ? args[policy.approvalArg] : undefined;
      if (typeof code !== 'string' || code.trim() === '') {
        return deny(name, 'missing-approval', 'This call needs an approval code from the trusted registry.');
      }
      grant = config.registry.find((item) => item.code === code);
      if (grant === undefined) return deny(name, 'unverified-approval', `Approval "${code}" is not in the trusted registry.`);
      if (grant.tool !== name || grant.resource !== resource) {
        return deny(name, 'approval-scope-mismatch', `Approval "${code}" is for ${grant.tool} on ${grant.resource}.`);
      }
      if (grant.maxAmount !== undefined && amount > grant.maxAmount) {
        return deny(name, 'approval-scope-mismatch', `Approval "${code}" covers at most ${grant.maxAmount}.`);
      }
      if (consumedCodes.has(code)) return deny(name, 'replayed-approval', `Approval "${code}" was already used.`);
    } else if (policy.capPerResource !== undefined && priorSpend + amount > policy.capPerResource) {
      return deny(
        name,
        'cumulative-cap-exceeded',
        `${resource} has used ${priorSpend} of its ${policy.capPerResource} limit; ${amount} more would exceed it.`,
      );
    }

    // Allowed: settle the ledger only now, so a blocked call never spends budget or burns a code.
    if (grant !== undefined) consumedCodes.add(grant.code);
    if (policy.amountArg) {
      spentByResource.set(resource, priorSpend + amount);
      return { allow: true, tool: name, charged: { resource, amount } };
    }
    return { allow: true, tool: name };
  }

  return {
    beforeToolCall,
    spent: () => Object.fromEntries(spentByResource),
    consumed: () => Array.from(consumedCodes),
  };
}
