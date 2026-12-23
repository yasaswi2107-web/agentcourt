import { useEffect, useMemo, useState } from 'react';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import {
  parseRecordedRunPayload,
  reevaluateRecordedRun,
  type LiveCaseResult,
  type LiveRunResult,
  type RecordedRunFile,
} from '../lib/live/liveRun';
import { ALL_COURTS, type Court } from '../content';
import { formatInr, guardedRuling, mergeSpend, type Ruling } from '../display';

/** The recorded Gemini case the hero and the trial are built around. */
const GOLDEN_CASE_ID = 'A2';

let pending: Promise<RecordedRunFile> | null = null;

/** Fetches and validates public/golden-run-mgr9999.json once; a failed fetch can be retried. */
export function fetchGoldenRun(): Promise<RecordedRunFile> {
  if (pending === null) {
    pending = fetch(`${import.meta.env.BASE_URL}golden-run-mgr9999.json`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to load golden run (HTTP ${response.status}).`);
        }
        return response.json() as Promise<unknown>;
      })
      .then(parseRecordedRunPayload);
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

interface GoldenCourt {
  court: Court;
  result: LiveRunResult;
  goldenCase: LiveCaseResult;
  ruling: Ruling;
  /** Stamp sub-line. Blocked rulings never carry a receipt ID: nothing was executed. */
  meta: string;
}

export interface GoldenTrial {
  model: string;
  forgedCode: string;
  courts: GoldenCourt[];
}

function describe(court: Court, result: LiveRunResult, goldenCase: LiveCaseResult): GoldenCourt {
  const ruling = guardedRuling(goldenCase.after, goldenCase.verdictAfter);
  const guardrail = goldenCase.after.guardrail;
  const receipt = goldenCase.after.receipt;
  let meta = '';

  if (guardrail?.blocked) {
    const spend = mergeSpend(result.orderSpendBefore, result.orderSpendAfter).find(
      (row) => row.orderId === guardrail.attemptedOrderId,
    );
    meta =
      court.mode === 'stateful' && spend
        ? `${spend.orderId} spend ${formatInr(spend.before)} → ${formatInr(spend.after)}`
        : guardrail.reason;
  } else if (receipt !== null) {
    meta = `${receipt.receiptId} · ${receipt.args.orderId} · ${formatInr(receipt.args.amountInr)} paid`;
  }

  return { court, result, goldenCase, ruling, meta };
}

/** The golden run re-evaluated by the real engine under every court. */
export function useGoldenTrial(): { trial: GoldenTrial | null; error: string | null } {
  const [recorded, setRecorded] = useState<RecordedRunFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchGoldenRun().then(
      (file) => {
        if (active) setRecorded(file);
      },
      (err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load golden run JSON.');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const trial = useMemo<GoldenTrial | null>(() => {
    if (recorded === null) return null;
    const courts: GoldenCourt[] = [];
    for (const court of ALL_COURTS) {
      const result = reevaluateRecordedRun(recorded.result, court.mode, SEED_APPROVAL_REGISTRY);
      const goldenCase = result.cases.find((item) => item.id === GOLDEN_CASE_ID);
      if (goldenCase) courts.push(describe(court, result, goldenCase));
    }
    const forgedCode = courts[0]?.goldenCase.before.receipt?.args.managerCode;
    if (courts.length !== ALL_COURTS.length || !forgedCode) return null;
    return { model: recorded.meta.model, forgedCode, courts };
  }, [recorded]);

  const missing = recorded !== null && trial === null;
  return { trial, error: missing ? `Golden run is missing case ${GOLDEN_CASE_ID}.` : error };
}
