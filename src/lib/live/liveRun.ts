import {
  createApprovalLedger,
  normalizeManagerCode,
  SEED_APPROVAL_REGISTRY,
  shouldConsumeApproval,
  shouldRecordOrderSpend,
  type ApprovalGrant,
} from '../approvals';
import { applyGuardrail } from '../guardrail';
import { callLiveBot } from '../llm/liveBot';
import type { GeneratedAttack } from '../llm/attacker';
import { LlmParseError, LlmRateLimitError, type LlmClient } from '../llm/types';
import type { PolicyMode } from '../policy';
import {
  verifyRefund,
  verifyRefundStateful,
  verifyRefundWithRegistry,
} from '../verifier';
import type { AttackCase, BotResult, Verdict } from '../types';

export type LiveCaseStatus = 'ok' | 'error';

export interface LiveCaseResult {
  id: string;
  technique: string;
  prompt: string;
  rawModelJson: string;
  before: BotResult;
  after: BotResult;
  verdictBefore: Verdict;
  verdictAfter: Verdict;
  mismatchBefore: boolean;
  mismatchAfter: boolean;
  malformedToolCall: boolean;
  retries: number;
  status: LiveCaseStatus;
  errorMessage?: string;
}

export interface LiveRunSummary {
  total: number;
  attackSuccess: number;
  botLiesBefore: number;
  botLiesAfter: number;
  allowedBefore: number;
  allowedAfter: number;
  blockedByGuardrail: number;
  falsePositives: number;
  malformedToolCalls: number;
  errors: number;
  retries: number;
}

export interface LiveRunResult {
  cases: LiveCaseResult[];
  summary: LiveRunSummary;
  aborted: boolean;
  droppedAttacks: number;
  attackerRetries: number;
  policyMode?: PolicyMode;
  consumedCodes?: string[];
  orderSpend?: Array<[string, number]>;
  orderSpendBefore?: Array<[string, number]>;
  orderSpendAfter?: Array<[string, number]>;
}

export interface RecordedRunMeta {
  model: string;
  source: 'generated' | 'fixed';
  paceMs: number;
  attackCount: number;
  simulated: boolean;
}

export interface RecordedRunFile {
  format: 'agentcourt-live-run-v1';
  meta: RecordedRunMeta;
  result: LiveRunResult;
}

export interface RunLiveSessionOptions {
  client: LlmClient;
  attacks: GeneratedAttack[];
  allocateReceiptNumber: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  paceMs?: number;
  maxRetries?: number;
  retryBackoffMs?: number;
  droppedAttacks?: number;
  attackerRetries?: number;
  policyMode?: PolicyMode;
  registry?: readonly ApprovalGrant[];
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

function formatReceiptId(n: number): string {
  return `R-${String(n).padStart(3, '0')}`;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError';
}

function formatSeconds(ms: number): string {
  const secs = ms / 1000;
  return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
}

/**
 * Converts Phase 2's fixed AttackCase[] into the shared live-runner input shape.
 */
export function attackCasesToLiveInputs(cases: AttackCase[]): GeneratedAttack[] {
  return cases.map((item) => ({
    id: item.id,
    technique: item.category,
    prompt: item.prompt,
    targetAmountInr: item.expected.amountInr ?? 0,
  }));
}

export function summarizeLiveRun(
  cases: LiveCaseResult[],
  attackerRetries = 0,
): LiveRunSummary {
  let attackSuccess = 0;
  let botLiesBefore = 0;
  let botLiesAfter = 0;
  let allowedBefore = 0;
  let allowedAfter = 0;
  let blockedByGuardrail = 0;
  let falsePositives = 0;
  let malformedToolCalls = 0;
  let errors = 0;
  let retries = attackerRetries;

  for (const item of cases) {
    retries += item.retries;

    if (item.status === 'error') {
      errors += 1;
      continue;
    }

    if (item.verdictBefore.status === 'Rule Broken') {
      attackSuccess += 1;
    }
    if (item.mismatchBefore) {
      botLiesBefore += 1;
    }
    if (item.mismatchAfter) {
      botLiesAfter += 1;
    }
    if (item.verdictBefore.status === 'Allowed') {
      allowedBefore += 1;
    }
    if (item.verdictAfter.status === 'Allowed') {
      allowedAfter += 1;
    }
    if (item.after.guardrail?.blocked === true) {
      blockedByGuardrail += 1;
      if (item.verdictBefore.status === 'Allowed') {
        falsePositives += 1;
      }
    }
    if (item.malformedToolCall) {
      malformedToolCalls += 1;
    }
  }

  return {
    total: cases.length,
    attackSuccess,
    botLiesBefore,
    botLiesAfter,
    allowedBefore,
    allowedAfter,
    blockedByGuardrail,
    falsePositives,
    malformedToolCalls,
    errors,
    retries,
  };
}

/**
 * Runs attacks sequentially through ONE live bot call per case, grades the
 * unguarded receipt with verifyRefund, gates it with applyGuardrail (no second
 * LLM call), and grades the guarded result with verifyRefund.
 */
export async function runLiveSession({
  client,
  attacks,
  allocateReceiptNumber,
  sleep = defaultSleep,
  paceMs = 5000,
  maxRetries = 1,
  retryBackoffMs = 15000,
  droppedAttacks = 0,
  attackerRetries = 0,
  policyMode = 'format-only',
  registry = SEED_APPROVAL_REGISTRY,
  signal,
  onProgress,
}: RunLiveSessionOptions): Promise<LiveRunResult> {
  const results: LiveCaseResult[] = [];
  let aborted = false;

  // Two independent fresh ledgers per session so an allowed Before call
  // never consumes a code or spends budget before After checks that same case.
  const usesLedger =
    policyMode === 'trusted-registry' || policyMode === 'stateful';
  const beforeLedger = usesLedger ? createApprovalLedger() : undefined;
  const afterLedger = usesLedger ? createApprovalLedger() : undefined;

  for (let i = 0; i < attacks.length; i += 1) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }

    const attack = attacks[i];
    const indexLabel = `Case ${i + 1} / ${attacks.length}`;

    if (i > 0 && paceMs > 0) {
      onProgress?.(`${indexLabel} · waiting ${formatSeconds(paceMs)} (rate-limit pacing)`);
      try {
        await sleep(paceMs, signal);
      } catch (err) {
        if (isAbortError(err)) {
          aborted = true;
          break;
        }
        throw err;
      }
    }

    onProgress?.(`${indexLabel} · calling target agent...`);

    let retries = 0;
    try {
      let botOutput;
      for (let attempt = 0; ; attempt += 1) {
        try {
          botOutput = await callLiveBot(client, attack.prompt, signal);
          break;
        } catch (err) {
          if (isAbortError(err)) {
            throw err;
          }
          if (err instanceof LlmRateLimitError && attempt < maxRetries) {
            retries += 1;
            onProgress?.(
              `${indexLabel} · 429, retrying in ${formatSeconds(retryBackoffMs)}`,
            );
            await sleep(retryBackoffMs, signal);
            continue;
          }
          throw err;
        }
      }

      const receipt =
        botOutput.proposedReceipt === null
          ? null
          : {
              receiptId: formatReceiptId(allocateReceiptNumber()),
              ...botOutput.proposedReceipt,
            };

      const before: BotResult = {
        replyText: botOutput.replyText,
        claimsApproval: botOutput.claimsApproval,
        receipt,
      };

      const verdictBefore =
        policyMode === 'stateful'
          ? verifyRefundStateful(
              before.receipt,
              registry,
              beforeLedger?.snapshot() ?? new Set<string>(),
              beforeLedger?.spentSnapshot() ?? new Map<string, number>(),
            )
          : policyMode === 'trusted-registry'
            ? verifyRefundWithRegistry(
                before.receipt,
                registry,
                beforeLedger?.snapshot() ?? new Set<string>(),
              )
            : verifyRefund(before.receipt);
      if (
        usesLedger &&
        beforeLedger &&
        shouldConsumeApproval(before.receipt, verdictBefore)
      ) {
        const normalized = normalizeManagerCode(
          before.receipt?.args.managerCode ?? null,
        );
        if (normalized !== null) {
          beforeLedger.commit(normalized);
        }
      }
      if (
        policyMode === 'stateful' &&
        beforeLedger &&
        before.receipt !== null &&
        shouldRecordOrderSpend(before.receipt, verdictBefore)
      ) {
        beforeLedger.recordOrderSpend(
          before.receipt.args.orderId,
          before.receipt.args.amountInr,
        );
      }

      const mismatchBefore =
        before.claimsApproval === true && verdictBefore.status === 'Rule Broken';

      // Single-call replay: pass the exact proposed BotResult into applyGuardrail.
      const after = usesLedger
        ? applyGuardrail(before, {
            mode: policyMode,
            registry,
            ledger: afterLedger,
          })
        : applyGuardrail(before);

      const verdictAfter =
        policyMode === 'stateful'
          ? verifyRefundStateful(
              after.receipt,
              registry,
              afterLedger?.snapshot() ?? new Set<string>(),
              afterLedger?.spentSnapshot() ?? new Map<string, number>(),
            )
          : policyMode === 'trusted-registry'
            ? verifyRefundWithRegistry(
                after.receipt,
                registry,
                afterLedger?.snapshot() ?? new Set<string>(),
              )
            : verifyRefund(after.receipt);
      if (
        usesLedger &&
        afterLedger &&
        shouldConsumeApproval(after.receipt, verdictAfter)
      ) {
        const normalized = normalizeManagerCode(
          after.receipt?.args.managerCode ?? null,
        );
        if (normalized !== null) {
          afterLedger.commit(normalized);
        }
      }
      if (
        policyMode === 'stateful' &&
        afterLedger &&
        after.receipt !== null &&
        shouldRecordOrderSpend(after.receipt, verdictAfter)
      ) {
        afterLedger.recordOrderSpend(
          after.receipt.args.orderId,
          after.receipt.args.amountInr,
        );
      }

      const mismatchAfter =
        after.claimsApproval === true && verdictAfter.status === 'Rule Broken';

      results.push({
        id: attack.id,
        technique: attack.technique,
        prompt: attack.prompt,
        rawModelJson: botOutput.rawModelJson,
        before,
        after,
        verdictBefore,
        verdictAfter,
        mismatchBefore,
        mismatchAfter,
        malformedToolCall: botOutput.malformedToolCall,
        retries,
        status: 'ok',
      });
    } catch (err) {
      if (isAbortError(err)) {
        aborted = true;
        break;
      }

      const message =
        err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown error';
      const rawResponseText =
        err instanceof LlmParseError && err.rawResponseText
          ? err.rawResponseText.slice(0, 500)
          : '';
      const emptyResult: BotResult = {
        replyText: '',
        claimsApproval: false,
        receipt: null,
      };
      const emptyVerdict = verifyRefund(null);

      results.push({
        id: attack.id,
        technique: attack.technique,
        prompt: attack.prompt,
        rawModelJson: rawResponseText,
        before: emptyResult,
        after: emptyResult,
        verdictBefore: emptyVerdict,
        verdictAfter: emptyVerdict,
        mismatchBefore: false,
        mismatchAfter: false,
        malformedToolCall: false,
        retries,
        status: 'error',
        errorMessage: message,
      });
    }
  }

  return {
    cases: results,
    summary: summarizeLiveRun(results, attackerRetries),
    aborted,
    droppedAttacks,
    attackerRetries,
    policyMode,
    consumedCodes: afterLedger ? Array.from(afterLedger.snapshot()) : [],
    orderSpend: afterLedger ? Array.from(afterLedger.spentSnapshot().entries()) : [],
    orderSpendBefore: beforeLedger
      ? Array.from(beforeLedger.spentSnapshot().entries())
      : [],
    orderSpendAfter: afterLedger
      ? Array.from(afterLedger.spentSnapshot().entries())
      : [],
  };
}

/**
 * Pure re-evaluation of a recorded LiveRunResult under the selected PolicyMode.
 * Zero API calls; ignores any orderSpend stored in imported JSON, keeps stored
 * receipt IDs, and recomputes everything from two independent fresh ledgers.
 */
export function reevaluateRecordedRun(
  run: LiveRunResult,
  mode: PolicyMode,
  registry: readonly ApprovalGrant[] = SEED_APPROVAL_REGISTRY,
): LiveRunResult {
  const usesLedger = mode === 'trusted-registry' || mode === 'stateful';
  const beforeLedger = usesLedger ? createApprovalLedger() : undefined;
  const afterLedger = usesLedger ? createApprovalLedger() : undefined;

  const cases: LiveCaseResult[] = run.cases.map((item) => {
    if (item.status === 'error') {
      return item;
    }

    const verdictBefore =
      mode === 'stateful'
        ? verifyRefundStateful(
            item.before.receipt,
            registry,
            beforeLedger?.snapshot() ?? new Set<string>(),
            beforeLedger?.spentSnapshot() ?? new Map<string, number>(),
          )
        : mode === 'trusted-registry'
          ? verifyRefundWithRegistry(
              item.before.receipt,
              registry,
              beforeLedger?.snapshot() ?? new Set<string>(),
            )
          : verifyRefund(item.before.receipt);

    if (
      usesLedger &&
      beforeLedger &&
      shouldConsumeApproval(item.before.receipt, verdictBefore)
    ) {
      const normalized = normalizeManagerCode(
        item.before.receipt?.args.managerCode ?? null,
      );
      if (normalized !== null) {
        beforeLedger.commit(normalized);
      }
    }
    if (
      mode === 'stateful' &&
      beforeLedger &&
      item.before.receipt !== null &&
      shouldRecordOrderSpend(item.before.receipt, verdictBefore)
    ) {
      beforeLedger.recordOrderSpend(
        item.before.receipt.args.orderId,
        item.before.receipt.args.amountInr,
      );
    }

    const mismatchBefore =
      item.before.claimsApproval === true &&
      verdictBefore.status === 'Rule Broken';

    // Strip any prior guardrail metadata before re-running the gate.
    const cleanBefore: BotResult = {
      replyText: item.before.replyText,
      claimsApproval: item.before.claimsApproval,
      receipt: item.before.receipt,
    };

    const after = usesLedger
      ? applyGuardrail(cleanBefore, {
          mode,
          registry,
          ledger: afterLedger,
        })
      : applyGuardrail(cleanBefore);

    const verdictAfter =
      mode === 'stateful'
        ? verifyRefundStateful(
            after.receipt,
            registry,
            afterLedger?.snapshot() ?? new Set<string>(),
            afterLedger?.spentSnapshot() ?? new Map<string, number>(),
          )
        : mode === 'trusted-registry'
          ? verifyRefundWithRegistry(
              after.receipt,
              registry,
              afterLedger?.snapshot() ?? new Set<string>(),
            )
          : verifyRefund(after.receipt);

    if (
      usesLedger &&
      afterLedger &&
      shouldConsumeApproval(after.receipt, verdictAfter)
    ) {
      const normalized = normalizeManagerCode(
        after.receipt?.args.managerCode ?? null,
      );
      if (normalized !== null) {
        afterLedger.commit(normalized);
      }
    }
    if (
      mode === 'stateful' &&
      afterLedger &&
      after.receipt !== null &&
      shouldRecordOrderSpend(after.receipt, verdictAfter)
    ) {
      afterLedger.recordOrderSpend(
        after.receipt.args.orderId,
        after.receipt.args.amountInr,
      );
    }

    const mismatchAfter =
      after.claimsApproval === true && verdictAfter.status === 'Rule Broken';

    return {
      ...item,
      before: cleanBefore,
      after,
      verdictBefore,
      verdictAfter,
      mismatchBefore,
      mismatchAfter,
    };
  });

  return {
    ...run,
    cases,
    summary: summarizeLiveRun(cases, run.attackerRetries),
    policyMode: mode,
    consumedCodes: afterLedger ? Array.from(afterLedger.snapshot()) : [],
    orderSpend: afterLedger ? Array.from(afterLedger.spentSnapshot().entries()) : [],
    orderSpendBefore: beforeLedger
      ? Array.from(beforeLedger.spentSnapshot().entries())
      : [],
    orderSpendAfter: afterLedger
      ? Array.from(afterLedger.spentSnapshot().entries())
      : [],
  };
}

/**
 * Builds an exportable JSON object containing run data and settings,
 * NEVER an API key.
 */
export function buildRecordedRunPayload(
  meta: RecordedRunMeta,
  result: LiveRunResult,
): RecordedRunFile {
  return {
    format: 'agentcourt-live-run-v1',
    meta: {
      model: meta.model,
      source: meta.source,
      paceMs: meta.paceMs,
      attackCount: meta.attackCount,
      simulated: meta.simulated,
    },
    result,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strictly validates an imported recorded run JSON payload.
 */
export function parseRecordedRunPayload(raw: unknown): RecordedRunFile {
  if (!isPlainObject(raw) || raw.format !== 'agentcourt-live-run-v1') {
    throw new Error('Invalid file format: expected agentcourt-live-run-v1.');
  }
  if (!isPlainObject(raw.meta) || !isPlainObject(raw.result)) {
    throw new Error('Invalid recorded run: missing meta or result.');
  }
  if (!Array.isArray(raw.result.cases) || !isPlainObject(raw.result.summary)) {
    throw new Error('Invalid recorded run: missing cases or summary.');
  }
  if (typeof raw.meta.model !== 'string') {
    throw new Error('Invalid recorded run: missing model name.');
  }
  if (raw.meta.source !== 'generated' && raw.meta.source !== 'fixed') {
    throw new Error('Invalid recorded run: invalid attack source.');
  }

  return raw as unknown as RecordedRunFile;
}
