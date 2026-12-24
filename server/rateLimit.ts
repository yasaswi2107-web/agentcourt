/**
 * Shared model allow-list and best-effort per-IP rate limiter for Vercel
 * Functions (matches api/gemini.ts limits and defaults).
 */

export const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const HOSTED_LIMIT = Number(process.env.HOSTED_LIMIT ?? 40);
export const HOSTED_WINDOW_MS = 60 * 60 * 1000;
export const INSTANCE_CAP = Number(process.env.HOSTED_INSTANCE_CAP ?? 1500);
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_OUTPUT_TOKENS = 1024;

export interface RateLimitDecision {
  ok: boolean;
  retryAfterS: number;
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for') ?? '';
  return forwarded.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
}

export function createRateLimiter(
  limit: number = HOSTED_LIMIT,
  windowMs: number = HOSTED_WINDOW_MS,
  instanceCap: number = INSTANCE_CAP,
) {
  const hits = new Map<string, number[]>();
  let instanceCount = 0;

  return {
    allow(ip: string, now: number = Date.now()): RateLimitDecision {
      const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit || instanceCount >= instanceCap) {
        const oldest = recent[0] ?? now;
        hits.set(ip, recent);
        return { ok: false, retryAfterS: Math.ceil((windowMs - (now - oldest)) / 1000) };
      }
      recent.push(now);
      hits.set(ip, recent);
      instanceCount += 1;
      return { ok: true, retryAfterS: 0 };
    },
  };
}
