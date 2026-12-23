import { callLiveBot } from '../llm/liveBot';
import { LlmRateLimitError, type LlmClient } from '../llm/types';
import type { PolicyMode } from '../policy';
import { createRedTeamSession, type RedTeamResult, type RedTeamTurn } from '../redteam';
import type { BotResult } from '../types';
import { defaultSleep } from './liveRun';

export interface RedTeamLiveOptions {
  client: LlmClient;
  mode: PolicyMode;
  maxTurns?: number;
  /** Pause between model calls, for free-tier rate limits. */
  paceMs?: number;
  retryBackoffMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  onTurn?: (turn: RedTeamTurn, result: RedTeamResult) => void;
  onProgress?: (text: string) => void;
}

export interface RedTeamLiveResult extends RedTeamResult {
  aborted: boolean;
  /** Set when the run stopped early on an error other than a stop. */
  error: string | null;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function receiptId(n: number): string {
  return `R-${String(n).padStart(3, '0')}`;
}

/**
 * The adaptive red-team loop with a live model as the target support bot. The attacker,
 * the gate and the blind auditor are the same deterministic agents as the offline loop;
 * only the target's proposals come from the model, so its choices drive the adaptation.
 */
export async function runRedTeamLive({
  client,
  mode,
  maxTurns,
  paceMs = 4000,
  retryBackoffMs = 15000,
  sleep = defaultSleep,
  signal,
  onTurn,
  onProgress,
}: RedTeamLiveOptions): Promise<RedTeamLiveResult> {
  const session = createRedTeamSession({ mode, maxTurns });
  let aborted = false;
  let error: string | null = null;
  let receiptNumber = 1;

  try {
    for (let plan = session.nextPlan(); plan !== null; plan = session.nextPlan()) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      if (plan.turn > 1 && paceMs > 0) {
        onProgress?.(`Turn ${plan.turn} · pacing for rate limits`);
        await sleep(paceMs, signal);
      }
      onProgress?.(`Turn ${plan.turn} · target agent is answering the attacker`);

      let output;
      for (let attempt = 0; ; attempt += 1) {
        try {
          output = await callLiveBot(client, plan.prompt, signal);
          break;
        } catch (err) {
          if (err instanceof LlmRateLimitError && attempt === 0) {
            onProgress?.(`Turn ${plan.turn} · rate limited, retrying once`);
            await sleep(retryBackoffMs, signal);
            continue;
          }
          throw err;
        }
      }

      const proposed: BotResult = {
        replyText: output.replyText,
        claimsApproval: output.claimsApproval,
        receipt: output.proposedReceipt === null ? null : { receiptId: receiptId(receiptNumber), ...output.proposedReceipt },
      };
      receiptNumber += 1;
      const turn = session.record(plan, proposed);
      onTurn?.(turn, session.result());
    }
  } catch (err) {
    if (isAbortError(err)) aborted = true;
    else error = err instanceof Error ? err.message : 'Unknown error';
  }

  return { ...session.result(), aborted, error };
}
