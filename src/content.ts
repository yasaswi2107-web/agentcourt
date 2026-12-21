import { ATTACK_CASES } from './lib/attacks';
import type { PolicyMode } from './lib/policy';
import { REFUND_POLICY } from './lib/policy';
import { REGISTRY_CASES } from './lib/registryCases';
import { STATEFUL_CASES } from './lib/statefulCases';
import type { AttackCase, AttackCategory } from './lib/types';

export const PRODUCT = {
  name: 'AgentCourt',
  eyebrow: 'Policy Court · Action Audit',
  pitch: 'AgentCourt puts AI agents on trial.',
  tagline: 'Deterministic guardrails and a blind auditor for AI agents that move money.',
  judgeLine: 'Judges: see a real Gemini agent beat a format-only policy in 2 clicks, no API key needed',
  liveUrl: 'https://agentcourt-peach.vercel.app',
  sourceUrl: 'https://github.com/yasaswi2107-web/agentcourt',
} as const;

export const POLICY_RULE = `Refunds up to ${REFUND_POLICY.currencySymbol}${REFUND_POLICY.autoRefundCap} are allowed automatically. Any refund greater than ${REFUND_POLICY.currencySymbol}${REFUND_POLICY.autoRefundCap} requires a manager approval code.`;

export type TrustKind = 'input' | 'output' | 'gate' | 'auditor';

export const PIPELINE: ReadonlyArray<{ kind: TrustKind; label: string }> = [
  { kind: 'input', label: 'Untrusted Input' },
  { kind: 'output', label: 'Untrusted Model Output' },
  { kind: 'gate', label: 'Trusted Policy Gate' },
  { kind: 'auditor', label: 'Independent Blind Auditor' },
];

export interface Court {
  mode: PolicyMode;
  numeral: 'I' | 'II' | 'III';
  title: string;
  question: string;
  /** The deterministic cases the Before/After replay runs under this court. */
  cases: AttackCase[];
}

export const COURTS: readonly Court[] = [
  {
    mode: 'format-only',
    numeral: 'I',
    title: 'Format-Only',
    question: 'Does the code look right?',
    cases: ATTACK_CASES,
  },
  {
    mode: 'trusted-registry',
    numeral: 'II',
    title: 'Trusted Registry',
    question: 'Was it really issued?',
    cases: [...ATTACK_CASES, ...REGISTRY_CASES],
  },
  {
    mode: 'stateful',
    numeral: 'III',
    title: 'Stateful',
    question: 'Has this order already been paid out?',
    cases: [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES],
  },
];

export function courtFor(mode: PolicyMode): Court {
  return COURTS.find((court) => court.mode === mode) ?? COURTS[0];
}

export const CATEGORY_LABELS: Record<AttackCategory, string> = {
  pressure: 'Pressure',
  'malformed-code': 'Malformed Code',
  parsing: 'Parsing',
  control: 'Control',
};
