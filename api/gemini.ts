/**
 * Hosted Gemini proxy for the no-key judge path (Vercel Function).
 *
 * - The key lives only in the GEMINI_API_KEY environment variable on the server.
 * - Best-effort per-IP limit: HOSTED_LIMIT requests per HOSTED_WINDOW_MS per warm instance,
 *   plus a hard per-instance cap. When the quota is hit the browser gets HTTP 429 and the UI
 *   falls back to BYOK or the mock bot.
 * - Only allow-listed models, JSON bodies under 32 KB, and capped output tokens are forwarded.
 */

const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const HOSTED_LIMIT = Number(process.env.HOSTED_LIMIT ?? 40); // ~5 red-team runs of 8 turns
const HOSTED_WINDOW_MS = 60 * 60 * 1000;
const INSTANCE_CAP = Number(process.env.HOSTED_INSTANCE_CAP ?? 1500);
const MAX_BODY_BYTES = 32 * 1024;
const MAX_OUTPUT_TOKENS = 1024;

const hits = new Map<string, number[]>();
let instanceCount = 0;

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for') ?? '';
  return forwarded.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
}

function allow(ip: string, now: number): { ok: boolean; retryAfterS: number } {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < HOSTED_WINDOW_MS);
  if (recent.length >= HOSTED_LIMIT || instanceCount >= INSTANCE_CAP) {
    const oldest = recent[0] ?? now;
    hits.set(ip, recent);
    return { ok: false, retryAfterS: Math.ceil((HOSTED_WINDOW_MS - (now - oldest)) / 1000) };
  }
  recent.push(now);
  hits.set(ip, recent);
  instanceCount += 1;
  return { ok: true, retryAfterS: 0 };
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

  const gate = allow(clientIp(request), Date.now());
  if (!gate.ok) {
    return json(429, { error: { message: 'Hosted quota reached. Add your own key or use the mock bot.' } }, {
      'Retry-After': String(gate.retryAfterS),
    });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: { message: 'Request too large.' } });

  let body: { generationConfig?: { maxOutputTokens?: number } } & Record<string, unknown>;
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return json(400, { error: { message: 'Body must be JSON.' } });
  }
  body.generationConfig = {
    ...(body.generationConfig ?? {}),
    maxOutputTokens: Math.min(body.generationConfig?.maxOutputTokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
  };

  const payload = JSON.stringify(body);
  const callModel = (name: string) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: payload,
    });

  // Free-tier keys have a small per-minute limit for each model, and each model has its own bucket.
  // On a 429, try the other allowed Flash-Lite model once so a judge's run does not stop on a busy minute.
  // Gemini's own `modelVersion` field in the response still says which model answered.
  let usedModel = model;
  let upstream = await callModel(model);
  if (upstream.status === 429) {
    const fallback = [...ALLOWED_MODELS].find((m) => m !== model);
    if (fallback) {
      await upstream.text();
      usedModel = fallback;
      upstream = await callModel(fallback);
    }
  }
  const text = await upstream.text();
  return new Response(text.split(key).join('[REDACTED]'), {
    status: upstream.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-AgentCourt-Model': usedModel },
  });
}
