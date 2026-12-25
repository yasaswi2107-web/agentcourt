/**
 * Hosted Gemini proxy for the no-key judge path (Vercel Function source).
 *
 * Bundled by `scripts/build-agent.mjs` into the single self-contained ESM file
 * `api/gemini.js`.
 *
 * Security allow-list:
 * - Only forwards requests whose `systemInstruction` text and
 *   `generationConfig.responseSchema` EXACTLY match one of the two pairs
 *   imported from `src/lib/llm/liveBot.ts` and `src/lib/llm/attacker.ts`.
 * - Enforces `responseMimeType === "application/json"`, exactly 1 user content
 *   part with text <= 2,000 characters, allow-listed models, JSON body <= 32 KB,
 *   and output capped at 1,024 tokens.
 * - Rejects anything else with HTTP 400 { error: { message: 'Request not allowed on the hosted key.' } }.
 * - Keeps per-IP rate limiting, instance cap, Retry-After, key redaction, and
 *   429 fallback to the alternate Flash model.
 */

import { ATTACKER_RESPONSE_SCHEMA, buildAttackerSystemPrompt } from '../src/lib/llm/attacker';
import { buildLiveBotSystemPrompt, LIVE_BOT_RESPONSE_SCHEMA } from '../src/lib/llm/liveBot';
import {
  ALLOWED_MODELS,
  clientIp,
  createRateLimiter,
  DEFAULT_MODEL,
  HOSTED_LIMIT,
  MAX_BODY_BYTES,
  MAX_OUTPUT_TOKENS,
} from './rateLimit';

const MAX_USER_TEXT_CHARS = 2000;
const REJECT_MESSAGE = 'Request not allowed on the hosted key.';

const rateLimiter = createRateLimiter();

export const HOSTED_PROMPT_ALLOWLIST = [
  {
    id: 'live-bot',
    system: buildLiveBotSystemPrompt(),
    schemaJson: JSON.stringify(LIVE_BOT_RESPONSE_SCHEMA),
  },
  {
    id: 'attacker',
    system: buildAttackerSystemPrompt(),
    schemaJson: JSON.stringify(ATTACKER_RESPONSE_SCHEMA),
  },
] as const;

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function alternateModel(model: string): string | null {
  return [...ALLOWED_MODELS].find((m) => m !== model) ?? null;
}

export function isAllowedHostedRequest(body: unknown): boolean {
  if (!isPlainObject(body)) return false;

  const sys = body.systemInstruction;
  if (!isPlainObject(sys) || !Array.isArray(sys.parts) || sys.parts.length !== 1) return false;
  const sysPart = sys.parts[0];
  if (!isPlainObject(sysPart) || typeof sysPart.text !== 'string') return false;
  const systemText = sysPart.text;

  const genCfg = body.generationConfig;
  if (!isPlainObject(genCfg)) return false;
  if (genCfg.responseMimeType !== 'application/json') return false;
  if (!isPlainObject(genCfg.responseSchema)) return false;
  const schemaJson = JSON.stringify(genCfg.responseSchema);

  const pairMatches = HOSTED_PROMPT_ALLOWLIST.some(
    (entry) => entry.system === systemText && entry.schemaJson === schemaJson,
  );
  if (!pairMatches) return false;

  const contents = body.contents;
  if (!Array.isArray(contents) || contents.length !== 1) return false;
  const msg = contents[0];
  if (!isPlainObject(msg)) return false;
  if (msg.role !== undefined && msg.role !== 'user') return false;
  if (!Array.isArray(msg.parts) || msg.parts.length !== 1) return false;
  const userPart = msg.parts[0];
  if (!isPlainObject(userPart) || typeof userPart.text !== 'string') return false;
  if (userPart.text.length > MAX_USER_TEXT_CHARS) return false;

  return true;
}

async function forwardToGemini(
  model: string,
  key: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    },
  );
}

export async function GET(): Promise<Response> {
  const key = process.env.GEMINI_API_KEY;
  return json(200, { hosted: Boolean(key), limitPerHour: HOSTED_LIMIT, models: [...ALLOWED_MODELS] });
}

export async function POST(request: Request): Promise<Response> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return json(503, { error: { message: 'Hosted Gemini is not configured. Use your own key.' } });

  const url = new URL(request.url);
  const model = url.searchParams.get('model') ?? DEFAULT_MODEL;
  if (!ALLOWED_MODELS.has(model)) return json(400, { error: { message: `Model ${model} is not allowed here.` } });

  const gate = rateLimiter.allow(clientIp(request), Date.now());
  if (!gate.ok) {
    return json(
      429,
      { error: { message: 'Hosted quota reached. Add your own key or use the mock bot.' } },
      { 'Retry-After': String(gate.retryAfterS) },
    );
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: { message: 'Request too large.' } });

  let body: { generationConfig?: { maxOutputTokens?: number } } & Record<string, unknown>;
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return json(400, { error: { message: 'Body must be JSON.' } });
  }

  if (!isAllowedHostedRequest(body)) {
    return json(400, { error: { message: REJECT_MESSAGE } });
  }

  body.generationConfig = {
    ...(body.generationConfig ?? {}),
    maxOutputTokens: Math.min(body.generationConfig?.maxOutputTokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
  };

  let usedModel = model;
  let upstream = await forwardToGemini(model, key, body);
  if (upstream.status === 429) {
    const fallback = alternateModel(model);
    if (fallback && ALLOWED_MODELS.has(fallback)) {
      await upstream.text();
      usedModel = fallback;
      upstream = await forwardToGemini(fallback, key, body);
    }
  }
  const text = await upstream.text();
  const extra: Record<string, string> = { 'X-AgentCourt-Model': usedModel };
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) extra['Retry-After'] = retryAfter;

  return new Response(text.split(key).join('[REDACTED]'), {
    status: upstream.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}
