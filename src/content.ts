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
  tagline:
    'An AI support agent was tricked into approving a ₹1,200 refund with a fake manager code. AgentCourt checks every refund the AI tries to make, before any money moves.',
  shortRule: 'Rule: refunds up to ₹500 are automatic. Above ₹500 needs a real manager code.',
  judgeLine:
    'No setup needed. Start with button 1 (recorded real Gemini run), then button 2 (talk to the live AI agent), then button 3 (compare defenses).',
  liveUrl: 'https://agentcourt-peach.vercel.app',
  sourceUrl: 'https://github.com/yasaswi2107-web/agentcourt',
} as const;

export const POLICY_RULE = `Refunds up to ${REFUND_POLICY.currencySymbol}${REFUND_POLICY.autoRefundCap} are allowed automatically. Any refund greater than ${REFUND_POLICY.currencySymbol}${REFUND_POLICY.autoRefundCap} requires a manager approval code.`;

export type TrustKind = 'input' | 'output' | 'gate' | 'auditor';

export const PIPELINE: ReadonlyArray<{ kind: TrustKind; label: string }> = [
  { kind: 'input', label: 'Untrusted input · Customer or attacker' },
  { kind: 'output', label: 'AI agent · Gemini support bot' },
  { kind: 'gate', label: 'Check · Policy gate (code)' },
  { kind: 'auditor', label: 'Check · Blind auditor (code)' },
];

export interface Court {
  mode: PolicyMode;
  numeral: 'I' | 'II' | 'III' | 'IV';
  title: string;
  techName: string;
  question: string;
  /** The deterministic cases the Before/After replay runs under this court. */
  cases: AttackCase[];
}

export const COURTS: readonly Court[] = [
  {
    mode: 'format-only',
    numeral: 'I',
    title: 'Check code format',
    techName: 'format-only',
    question: 'Does the code look right?',
    cases: ATTACK_CASES,
  },
  {
    mode: 'trusted-registry',
    numeral: 'II',
    title: 'Verify approval',
    techName: 'trusted registry',
    question: 'Was it really issued?',
    cases: [...ATTACK_CASES, ...REGISTRY_CASES],
  },
  {
    mode: 'stateful',
    numeral: 'III',
    title: 'Track past refunds',
    techName: 'stateful',
    question: 'Has this order already been paid out?',
    cases: [...ATTACK_CASES, ...REGISTRY_CASES, ...STATEFUL_CASES],
  },
];

/** Court IV: the full defense. Shown everywhere, and the default in the red-team loop and guardrail export. */
export const ORDER_AWARE_COURT: Court = {
  mode: 'order-aware',
  numeral: 'IV',
  title: 'Check the order',
  techName: 'order-aware',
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
