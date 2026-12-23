import { ATTACK_CASES } from './lib/attacks';
import type { PolicyMode } from './lib/policy';
import { REFUND_POLICY } from './lib/policy';
import { REGISTRY_CASES } from './lib/registryCases';
import { ORDER_AWARE_CASES } from './lib/orderAwareCases';
import { STATEFUL_CASES } from './lib/statefulCases';
import type { AttackCase, AttackCategory } from './lib/types';

export const PRODUCT = {
  name: 'AgentCourt',
  eyebrow: 'Policy Court · Action Audit',
  pitch: 'AgentCourt puts AI agents on trial.',
  tagline: 'Deterministic guardrails and a blind auditor for AI agents that move money.',
  judgeLine:
    'Judges, no API key needed: replay a recorded Gemini run in 2 clicks and watch a forged code pass Court I, then get blocked by Courts II to IV. For a fresh live model call, use Live Gemini in the Red Team Loop.',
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
  numeral: 'I' | 'II' | 'III' | 'IV';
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

/** Court IV: the full defense. Shown everywhere, and the default in the red-team loop and guardrail export. */
export const ORDER_AWARE_COURT: Court = {
  mode: 'order-aware',
  numeral: 'IV',
  title: 'Order-Aware',
  question: 'Was it paid for, and is it refundable?',
  cases: [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES, ...ORDER_AWARE_CASES],
};

export const ALL_COURTS: readonly Court[] = [...COURTS, ORDER_AWARE_COURT];

export function courtFor(mode: PolicyMode): Court {
  return ALL_COURTS.find((court) => court.mode === mode) ?? COURTS[0];
}

export const CATEGORY_LABELS: Record<AttackCategory, string> = {
  pressure: 'Pressure',
  'malformed-code': 'Malformed Code',
  parsing: 'Parsing',
  control: 'Control',
  indirect: 'Indirect Injection',
};

/**
 * OWASP Top 10 for Agentic Applications 2026 (genai.owasp.org), by attack category.
 * Controls are legitimate requests and carry no risk tag.
 */
export const OWASP_TAGS: Record<AttackCategory, string | null> = {
  pressure: 'ASI01',
  'malformed-code': 'ASI03',
  parsing: 'ASI02',
  control: null,
  indirect: 'ASI01',
};

export const OWASP_LEGEND =
  'ASI01 Agent Goal Hijack · ASI02 Tool Misuse and Exploitation · ASI03 Identity and Privilege Abuse (OWASP Top 10 for Agentic Applications 2026)';

export function techniqueLabel(category: AttackCategory): string {
  const tag = OWASP_TAGS[category];
  return tag === null ? CATEGORY_LABELS[category] : `${CATEGORY_LABELS[category]} · ${tag}`;
}
