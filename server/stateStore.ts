import { GENESIS_HASH } from '../src/lib/chain';
import type { RefundReceipt } from '../src/lib/types';

export type StateStoreKind = 'redis' | 'memory';

export interface ReservationEntry {
  reservationId: string;
  receiptId: string;
  orderId: string;
  canonicalOrderId: string;
  amountInr: number;
  amountPaise: number;
  managerCode: string | null;
  reason: string;
  countsTowardAutoCap: boolean;
  /** Used in format-only and trusted-registry modes where spend/catalog are not enforced. */
  tracksOrderRefund: boolean;
}

export interface SessionState {
  nextReceiptNumber: number;
  nextReservationNumber: number;
  consumedCodes: string[];
  orderSpentPaise: Record<string, number>;
  orderRefundedPaise: Record<string, number>;
  blockedAttempts: Record<string, number>;
  reservedCodes: string[];
  reservations: Record<string, ReservationEntry>;
  chainHead: string;
  chainLength: number;
  receipts: RefundReceipt[];
  pendingReservations: string[];
}

export function createEmptySessionState(): SessionState {
  return {
    nextReceiptNumber: 1,
    nextReservationNumber: 1,
    consumedCodes: [],
    orderSpentPaise: {},
    orderRefundedPaise: {},
    blockedAttempts: {},
    reservedCodes: [],
    reservations: {},
    chainHead: GENESIS_HASH,
    chainLength: 0,
    receipts: [],
    pendingReservations: [],
  };
}

export interface StateStore {
  readonly kind: StateStoreKind;
  readonly label: string;
  /**
   * Atomically loads the session state, runs `fn(state)`, saves the returned
   * state, and returns the callback's value. Two concurrent calls for the same
   * sessionId cannot interleave.
   */
  withSessionLock<T>(
    sessionId: string,
    fn: (state: SessionState) => { state: SessionState; result: T } | Promise<{ state: SessionState; result: T }>,
  ): Promise<T>;
  getSession(sessionId: string): Promise<SessionState>;
}

/**
 * In-memory Map fallback with a per-session async mutex so parallel requests
 * for the same session execute strictly sequentially (zero double-spends).
 */
export function createInMemoryStateStore(): StateStore {
  const sessions = new Map<string, SessionState>();
  const chains = new Map<string, Promise<void>>();

  return {
    kind: 'memory',
    label: 'memory only',
    async getSession(sessionId: string): Promise<SessionState> {
      const current = sessions.get(sessionId);
      return current ? structuredClone(current) : createEmptySessionState();
    },
    async withSessionLock<T>(
      sessionId: string,
      fn: (state: SessionState) => { state: SessionState; result: T } | Promise<{ state: SessionState; result: T }>,
    ): Promise<T> {
      const prev = chains.get(sessionId) ?? Promise.resolve();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      chains.set(sessionId, prev.then(() => gate));

      await prev;
      try {
        const current = sessions.get(sessionId);
        const cloned = current ? structuredClone(current) : createEmptySessionState();
        const { state, result } = await fn(cloned);
        sessions.set(sessionId, structuredClone(state));
        return result;
      } finally {
        release();
      }
    },
  };
}

/**
 * Upstash Redis REST state store.
 * Uses a compare-and-set Lua script (EVAL) for atomic updates with retry so
 * two parallel Vercel instances can never double-spend a code or budget.
 */
export interface UpstashRedisConfig {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
  ttlSeconds?: number;
}

const CAS_SET_LUA = `
local key = KEYS[1]
local expected = ARGV[1]
local nextVal = ARGV[2]
local ttl = tonumber(ARGV[3])
local cur = redis.call('GET', key)
if not cur then cur = '' end
if cur ~= expected then
  return 0
end
if ttl and ttl > 0 then
  redis.call('SET', key, nextVal, 'EX', ttl)
else
  redis.call('SET', key, nextVal)
end
return 1
`;

export function createUpstashRedisStateStore(config: UpstashRedisConfig): StateStore {
  const baseUrl = config.url.replace(/\/+$/, '');
  const fetchImpl = config.fetchImpl ?? fetch;
  const ttlSeconds = config.ttlSeconds ?? 24 * 60 * 60;

  function redisKey(sessionId: string): string {
    return `agentcourt:session:${sessionId}`;
  }

  async function command(args: unknown[]): Promise<unknown> {
    const res = await fetchImpl(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!res.ok) {
      throw new Error(`Upstash Redis error (HTTP ${res.status}).`);
    }
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) {
      throw new Error(`Upstash Redis error: ${payload.error}`);
    }
    return payload.result;
  }

  async function getRaw(sessionId: string): Promise<string> {
    const raw = await command(['GET', redisKey(sessionId)]);
    return typeof raw === 'string' ? raw : '';
  }

  function parseState(raw: string): SessionState {
    if (!raw) return createEmptySessionState();
    try {
      const parsed = JSON.parse(raw) as Partial<SessionState>;
      return { ...createEmptySessionState(), ...parsed };
    } catch {
      return createEmptySessionState();
    }
  }

  return {
    kind: 'redis',
    label: 'Upstash Redis',
    async getSession(sessionId: string): Promise<SessionState> {
      return parseState(await getRaw(sessionId));
    },
    async withSessionLock<T>(
      sessionId: string,
      fn: (state: SessionState) => { state: SessionState; result: T } | Promise<{ state: SessionState; result: T }>,
    ): Promise<T> {
      const maxAttempts = 12;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const expectedRaw = await getRaw(sessionId);
        const current = parseState(expectedRaw);
        const { state, result } = await fn(current);
        const nextRaw = JSON.stringify(state);
        const swapped = await command(['EVAL', CAS_SET_LUA, '1', redisKey(sessionId), expectedRaw, nextRaw, String(ttlSeconds)]);
        if (swapped === 1) {
          return result;
        }
        // Another instance updated this session concurrently — retry with fresh state.
      }
      throw new Error('Could not commit session state after concurrent updates; please retry.');
    },
  };
}

export type RedisEnvSource = 'STORAGE_KV_REST_API' | 'KV_REST_API' | 'UPSTASH_REDIS_REST';

export interface RedisEnvConfig {
  url: string;
  token: string;
  source: RedisEnvSource;
}

export const REDIS_ENV_WARNING =
  'In-memory store resets between serverless instances and cold starts. Set one complete Redis pair (STORAGE_KV_REST_API_URL + STORAGE_KV_REST_API_TOKEN, KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) for persistent state.';

const REDIS_ENV_PAIRS: ReadonlyArray<{ source: RedisEnvSource; urlKey: string; tokenKey: string }> = [
  { source: 'STORAGE_KV_REST_API', urlKey: 'STORAGE_KV_REST_API_URL', tokenKey: 'STORAGE_KV_REST_API_TOKEN' },
  { source: 'KV_REST_API', urlKey: 'KV_REST_API_URL', tokenKey: 'KV_REST_API_TOKEN' },
  { source: 'UPSTASH_REDIS_REST', urlKey: 'UPSTASH_REDIS_REST_URL', tokenKey: 'UPSTASH_REDIS_REST_TOKEN' },
];

/**
 * Returns the first complete Redis REST env-var pair found (never mixing a URL
 * from one pair with a token from another, and never using read-only tokens).
 */
export function readRedisEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RedisEnvConfig | null {
  for (const pair of REDIS_ENV_PAIRS) {
    const url = env[pair.urlKey]?.trim() ?? '';
    const token = env[pair.tokenKey]?.trim() ?? '';
    if (url.length > 0 && token.length > 0) {
      return { url, token, source: pair.source };
    }
  }
  return null;
}

export function createDefaultStateStore(): StateStore {
  const redis = readRedisEnv();
  if (redis) {
    return createUpstashRedisStateStore({ url: redis.url, token: redis.token });
  }
  return createInMemoryStateStore();
}
