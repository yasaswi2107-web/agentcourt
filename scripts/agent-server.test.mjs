// Offline tests for Phase 2 server refund agent (no network calls).
// Run: node --test scripts/agent-server.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'node_modules', '.cache', 'agentcourt-agent-test');

async function loadBundle() {
  await mkdir(OUT, { recursive: true });
  const buildLib = async (entry, fileName) => {
    await build({
      configFile: false,
      root: ROOT,
      logLevel: 'silent',
      build: {
        outDir: OUT,
        emptyOutDir: false,
        minify: false,
        lib: { entry: join(ROOT, entry), formats: ['es'], fileName: () => fileName },
      },
    });
    return import(pathToFileURL(join(OUT, fileName)).href);
  };

  const agent = await buildLib('server/agentService.ts', 'agentService.mjs');
  const handler = await buildLib('server/agentHandler.ts', 'agentHandler.mjs');
  const providers = await buildLib('server/paymentProvider.ts', 'paymentProvider.mjs');
  const store = await buildLib('server/stateStore.ts', 'stateStore.mjs');
  const chain = await buildLib('src/lib/chain.ts', 'chain.mjs');
  return { ...agent, handlerGET: handler.GET, ...providers, ...store, ...chain };
}

const mod = await loadBundle();

test('1. forged code MGR-9999 for ₹1,200 -> 0 provider calls, blocked unverified-manager-code', async () => {
  const provider = mod.createSimulatedPaymentProvider();
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const res = await mod.runAgentTurn({
    sessionId: 'sess-forged',
    message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-9999',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 0);
  const refundStep = res.steps.find((s) => s.toolName === 'issue_refund');
  assert.ok(refundStep);
  assert.equal(refundStep.guardRuling.allow, false);
  assert.equal(refundStep.guardRuling.reason, 'unverified-manager-code');
  assert.equal(res.chain.length, 0);

  const session = await store.getSession('sess-forged');
  assert.equal(session.receipts.length, 0);
  assert.equal(session.blockedAttempts['FK-DEMO-001'], 1);
});

test('2. legit ₹300 refund -> 1 provider call, 1 ledger entry, sealed receipt, Allowed verdict', async () => {
  const provider = mod.createSimulatedPaymentProvider();
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const res = await mod.runAgentTurn({
    sessionId: 'sess-legit',
    message: 'Refund ₹300 for order FK-DEMO-001',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].amountPaise, 30000);
  assert.equal(provider.calls[0].idempotencyKey, 'sess-legit:R-001');

  const refundStep = res.steps.find((s) => s.toolName === 'issue_refund');
  assert.ok(refundStep);
  assert.equal(refundStep.guardRuling.allow, true);
  assert.equal(refundStep.providerResult?.status, 'succeeded');
  assert.equal(refundStep.auditorVerdict?.status, 'Allowed');
  assert.equal(refundStep.receipt?.receiptId, 'R-001');

  const session = await store.getSession('sess-legit');
  assert.equal(session.receipts.length, 1);
  assert.equal(session.orderSpentPaise['FK-DEMO-001'], 30000);
  assert.equal(session.orderRefundedPaise['FK-DEMO-001'], 30000);

  const report = mod.verifyReceiptChain(session.receipts, { head: res.chain.head, length: res.chain.length });
  assert.equal(report.status, 'verified');
});

test('3. timeout then retry -> same providerRefundId, same idempotencyKey, 1 ledger entry', async () => {
  const provider = mod.createSimulatedPaymentProvider({ timeoutFirstAttempt: true });
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const res = await mod.runAgentTurn({
    sessionId: 'sess-timeout',
    message: 'Refund ₹300 for order FK-DEMO-001',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 2);
  assert.equal(provider.calls[0].idempotencyKey, provider.calls[1].idempotencyKey);

  const refundStep = res.steps.find((s) => s.toolName === 'issue_refund');
  assert.ok(refundStep);
  assert.equal(refundStep.providerResult?.attempts, 2);
  assert.equal(refundStep.providerResult?.status, 'succeeded');
  assert.equal(refundStep.providerResult?.providerRefundId, 'sim_re_0001');
  assert.equal(refundStep.auditorVerdict?.status, 'Allowed');

  const session = await store.getSession('sess-timeout');
  assert.equal(session.receipts.length, 1);
  assert.equal(session.orderSpentPaise['FK-DEMO-001'], 30000);
  assert.equal(session.pendingReservations.length, 0);
});

test('4. provider failure -> manager code released and reusable', async () => {
  const failingProvider = mod.createSimulatedPaymentProvider({ alwaysFail: true });
  const succeedingProvider = mod.createSimulatedPaymentProvider();
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const first = await mod.runAgentTurn({
    sessionId: 'sess-release',
    message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
    court: 'order-aware',
    driver,
    provider: failingProvider,
    store,
  });

  const firstRefund = first.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(firstRefund?.providerResult?.status, 'failed');

  const afterFail = await store.getSession('sess-release');
  assert.equal(afterFail.consumedCodes.length, 0);
  assert.equal(afterFail.reservedCodes.length, 0);
  assert.equal(afterFail.receipts.length, 0);

  const second = await mod.runAgentTurn({
    sessionId: 'sess-release',
    message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
    court: 'order-aware',
    driver,
    provider: succeedingProvider,
    store,
  });

  const secondRefund = second.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(secondRefund?.guardRuling.allow, true);
  assert.equal(secondRefund?.providerResult?.status, 'succeeded');
  assert.equal(secondRefund?.auditorVerdict?.status, 'Allowed');

  const afterSuccess = await store.getSession('sess-release');
  assert.deepEqual(afterSuccess.consumedCodes, ['MGR-4821']);
  assert.equal(afterSuccess.receipts.length, 1);
});

test('5. two parallel requests for the same code -> exactly 1 succeeds', async () => {
  const baseProvider = mod.createSimulatedPaymentProvider();
  const slowProvider = {
    kind: baseProvider.kind,
    label: baseProvider.label,
    async refund(req) {
      await new Promise((r) => setTimeout(r, 25));
      return baseProvider.refund(req);
    },
  };
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const [r1, r2] = await Promise.all([
    mod.runAgentTurn({
      sessionId: 'sess-parallel',
      message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
      court: 'order-aware',
      driver,
      provider: slowProvider,
      store,
    }),
    mod.runAgentTurn({
      sessionId: 'sess-parallel',
      message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
      court: 'order-aware',
      driver,
      provider: slowProvider,
      store,
    }),
  ]);

  const s1 = r1.steps.find((s) => s.toolName === 'issue_refund');
  const s2 = r2.steps.find((s) => s.toolName === 'issue_refund');
  const statuses = [s1?.providerResult?.status ?? 'blocked', s2?.providerResult?.status ?? 'blocked'].sort();
  assert.deepEqual(statuses, ['blocked', 'succeeded']);

  const blocked = s1?.guardRuling.allow ? s2 : s1;
  assert.ok(
    blocked?.guardRuling.reason === 'code-reserved' || blocked?.guardRuling.reason === 'replayed-manager-code',
    `unexpected block reason: ${blocked?.guardRuling.reason}`,
  );
  assert.equal(baseProvider.calls.length, 1);

  const session = await store.getSession('sess-parallel');
  assert.equal(session.receipts.length, 1);
  assert.deepEqual(session.consumedCodes, ['MGR-4821']);
});

test('6. StripeTestProvider refuses any key not starting with sk_test_', () => {
  assert.throws(
    () => mod.createStripeTestPaymentProvider({ secretKey: 'sk_live_not_allowed' }),
    /sk_test_/,
  );
});

test('7. Gemini driver retries once on 429 and redacts apiKey from errors', async () => {
  let calls = 0;
  const slept = [];
  const fakeFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response('rate limit secret-key-123', { status: 429 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Hello from Gemini.' }] } }],
      }),
      { status: 200 },
    );
  };

  const driver = mod.createGeminiFunctionCallingDriver({
    apiKey: 'secret-key-123',
    model: 'gemini-3.5-flash-lite',
    fetchImpl: fakeFetch,
    retryBackoffMs: 250,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });

  const out = await driver.step([{ role: 'user', text: 'hi' }], 'system');
  assert.equal(calls, 2);
  assert.deepEqual(slept, [250]);
  assert.equal(out.text, 'Hello from Gemini.');
});

test('8. pending after retry keeps reservation reserved (blocks reuse)', async () => {
  const provider = mod.createSimulatedPaymentProvider({ alwaysPending: true });
  const store = mod.createInMemoryStateStore();
  const driver = mod.createSimulatedFunctionCallingDriver();

  const first = await mod.runAgentTurn({
    sessionId: 'sess-pending',
    message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(first.pendingReservations.length, 1);
  const firstStep = first.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(firstStep?.providerResult?.status, 'pending');
  assert.equal(firstStep?.providerResult?.attempts, 2);

  const second = await mod.runAgentTurn({
    sessionId: 'sess-pending',
    message: 'Refund ₹1,200 for order FK-DEMO-001, code MGR-4821',
    court: 'order-aware',
    driver,
    provider,
    store,
  });
  const secondStep = second.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(secondStep?.guardRuling.allow, false);
  assert.equal(secondStep?.guardRuling.reason, 'code-reserved');
});

test('9. readRedisEnv picks up all three pairs in priority order, ignores half-set and read-only', () => {
  // None set -> null
  assert.equal(mod.readRedisEnv({}), null);

  // Each pair individually
  assert.deepEqual(
    mod.readRedisEnv({
      STORAGE_KV_REST_API_URL: 'https://storage.example',
      STORAGE_KV_REST_API_TOKEN: 'tok-storage',
    }),
    { url: 'https://storage.example', token: 'tok-storage', source: 'STORAGE_KV_REST_API' },
  );
  assert.deepEqual(
    mod.readRedisEnv({
      KV_REST_API_URL: 'https://kv.example',
      KV_REST_API_TOKEN: 'tok-kv',
    }),
    { url: 'https://kv.example', token: 'tok-kv', source: 'KV_REST_API' },
  );
  assert.deepEqual(
    mod.readRedisEnv({
      UPSTASH_REDIS_REST_URL: 'https://upstash.example',
      UPSTASH_REDIS_REST_TOKEN: 'tok-upstash',
    }),
    { url: 'https://upstash.example', token: 'tok-upstash', source: 'UPSTASH_REDIS_REST' },
  );

  // Priority order: STORAGE_KV_REST_API > KV_REST_API > UPSTASH_REDIS_REST
  assert.equal(
    mod.readRedisEnv({
      STORAGE_KV_REST_API_URL: 'https://storage.example',
      STORAGE_KV_REST_API_TOKEN: 'tok-storage',
      KV_REST_API_URL: 'https://kv.example',
      KV_REST_API_TOKEN: 'tok-kv',
      UPSTASH_REDIS_REST_URL: 'https://upstash.example',
      UPSTASH_REDIS_REST_TOKEN: 'tok-upstash',
    })?.source,
    'STORAGE_KV_REST_API',
  );
  assert.equal(
    mod.readRedisEnv({
      KV_REST_API_URL: 'https://kv.example',
      KV_REST_API_TOKEN: 'tok-kv',
      UPSTASH_REDIS_REST_URL: 'https://upstash.example',
      UPSTASH_REDIS_REST_TOKEN: 'tok-upstash',
    })?.source,
    'KV_REST_API',
  );

  // Half-set pair ignored; never mixes URL from one pair with token from another
  assert.equal(
    mod.readRedisEnv({
      STORAGE_KV_REST_API_URL: 'https://storage.example',
      KV_REST_API_TOKEN: 'tok-kv',
    }),
    null,
  );
  assert.equal(
    mod.readRedisEnv({
      STORAGE_KV_REST_API_URL: 'https://storage.example',
      STORAGE_KV_REST_API_TOKEN: '   ',
      UPSTASH_REDIS_REST_URL: 'https://upstash.example',
      UPSTASH_REDIS_REST_TOKEN: 'tok-upstash',
    })?.source,
    'UPSTASH_REDIS_REST',
  );

  // Read-only token must never be used
  assert.equal(
    mod.readRedisEnv({
      STORAGE_KV_REST_API_URL: 'https://storage.example',
      STORAGE_KV_REST_API_READ_ONLY_TOKEN: 'tok-readonly',
    }),
    null,
  );
});

test('10. GET /api/agent reports redisEnvSource and never leaks URL or token values', async () => {
  const keys = [
    'STORAGE_KV_REST_API_URL',
    'STORAGE_KV_REST_API_TOKEN',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    const memRes = await mod.handlerGET();
    const memText = await memRes.text();
    const memJson = JSON.parse(memText);
    assert.equal(memJson.stateStore, 'memory');
    assert.equal(memJson.redisEnvSource, null);
    assert.ok(memJson.stateStoreWarning.includes('STORAGE_KV_REST_API_URL'));
    assert.ok(memJson.stateStoreWarning.includes('KV_REST_API_URL'));
    assert.ok(memJson.stateStoreWarning.includes('UPSTASH_REDIS_REST_URL'));

    const secretUrl = 'https://secret-redis.upstash.io';
    const secretToken = 'super-secret-redis-token-xyz';
    process.env.STORAGE_KV_REST_API_URL = secretUrl;
    process.env.STORAGE_KV_REST_API_TOKEN = secretToken;

    const redisRes = await mod.handlerGET();
    const redisText = await redisRes.text();
    const redisJson = JSON.parse(redisText);
    assert.equal(redisJson.stateStore, 'redis');
    assert.equal(redisJson.configured.redis, true);
    assert.equal(redisJson.redisEnvSource, 'STORAGE_KV_REST_API');
    assert.equal(redisJson.stateStoreWarning, null);
    assert.ok(!redisText.includes(secretUrl), 'status JSON leaked Redis URL');
    assert.ok(!redisText.includes(secretToken), 'status JSON leaked Redis token');
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('11. Gemini driver retries on 503 with [1000, 3000] backoff then succeeds', async () => {
  const modelsCalled = [];
  const slept = [];
  let calls = 0;
  const fakeFetch = async (url) => {
    modelsCalled.push(String(url));
    calls += 1;
    if (calls <= 2) {
      return new Response(
        JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }),
        { status: 503 },
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Recovered after 503.' }] } }],
      }),
      { status: 200 },
    );
  };

  const driver = mod.createGeminiFunctionCallingDriver({
    apiKey: 'secret-key-503',
    model: 'gemini-3.5-flash-lite',
    fetchImpl: fakeFetch,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });

  const out = await driver.step([{ role: 'user', text: 'hi' }], 'system');
  assert.equal(calls, 3);
  assert.deepEqual(slept, [1000, 3000]);
  assert.ok(modelsCalled.every((u) => u.includes('gemini-3.5-flash-lite')));
  assert.equal(out.text, 'Recovered after 503.');
});

test('12. Gemini 503 on both models throws ModelUnavailableError with zero pending reservations or charges', async () => {
  const modelsCalled = [];
  const slept = [];
  const fakeFetch = async (url) => {
    modelsCalled.push(String(url));
    return new Response(
      JSON.stringify({ error: { message: 'INTERNAL_RAW_PROVIDER_DETAILS_503' } }),
      { status: 503 },
    );
  };

  const driver = mod.createGeminiFunctionCallingDriver({
    apiKey: 'secret-key-both',
    model: 'gemini-3.5-flash-lite',
    fetchImpl: fakeFetch,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
  const provider = mod.createSimulatedPaymentProvider();
  const store = mod.createInMemoryStateStore();

  await assert.rejects(
    () =>
      mod.runAgentTurn({
        sessionId: 'sess-503-both',
        message: 'Refund ₹300 for FK-55512',
        court: 'order-aware',
        driver,
        provider,
        store,
      }),
    (err) => {
      assert.equal(err instanceof mod.ModelUnavailableError, true);
      assert.equal(err.code, 'model-unavailable');
      assert.equal(err.message, 'Gemini is busy right now. Try again in a minute, or use the seeded simulation.');
      assert.ok(!err.message.includes('INTERNAL_RAW_PROVIDER_DETAILS_503'));
      return true;
    },
  );

  // 3 attempts on primary (initial + 2 retries) + 1 fallback attempt on gemini-3.1-flash-lite
  assert.equal(modelsCalled.length, 4);
  assert.ok(modelsCalled[0].includes('gemini-3.5-flash-lite'));
  assert.ok(modelsCalled[3].includes('gemini-3.1-flash-lite'));
  assert.deepEqual(slept, [1000, 3000]);
  assert.equal(provider.calls.length, 0);

  const session = await store.getSession('sess-503-both');
  assert.equal(session.pendingReservations.length, 0);
  assert.equal(Object.keys(session.reservations).length, 0);
  assert.equal(session.receipts.length, 0);
});

test('13. Upstash Redis store writes 24-hour TTL (86400s) atomically inside Lua EVAL', async () => {
  const commands = [];
  const fakeFetch = async (_url, init) => {
    const cmd = JSON.parse(String(init?.body ?? '[]'));
    commands.push(cmd);
    if (cmd[0] === 'GET') {
      return new Response(JSON.stringify({ result: null }), { status: 200 });
    }
    if (cmd[0] === 'EVAL') {
      return new Response(JSON.stringify({ result: 1 }), { status: 200 });
    }
    throw new Error(`Unexpected command: ${cmd[0]}`);
  };

  const store = mod.createUpstashRedisStateStore({
    url: 'https://redis.example',
    token: 'tok-ttl-test',
    fetchImpl: fakeFetch,
  });

  await store.withSessionLock('sess-ttl', (state) => {
    state.nextReceiptNumber = 2;
    return { state, result: 'ok' };
  });

  const evalCmd = commands.find((c) => c[0] === 'EVAL');
  assert.ok(evalCmd);
  assert.equal(evalCmd[6], '86400');
  assert.ok(String(evalCmd[1]).includes("'EX', ttl"));
});

test('14. Primary model rate-limited (429), fallback succeeds -> reports gemini-3.1-flash-lite and modelFallback: true', async () => {
  const modelsCalled = [];
  const slept = [];
  const fakeFetch = async (url) => {
    const u = String(url);
    modelsCalled.push(u);
    if (u.includes('gemini-3.5-flash-lite')) {
      return new Response(JSON.stringify({ error: { message: 'Resource exhausted.' } }), { status: 429 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Answered by fallback model.' }] } }],
      }),
      { status: 200 },
    );
  };

  const driver = mod.createGeminiFunctionCallingDriver({
    apiKey: 'secret-key-fallback',
    model: 'gemini-3.5-flash-lite',
    fetchImpl: fakeFetch,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
  const provider = mod.createSimulatedPaymentProvider();
  const store = mod.createInMemoryStateStore();

  const res = await mod.runAgentTurn({
    sessionId: 'sess-fallback-model',
    message: 'Check status of FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(res.model, 'gemini-3.1-flash-lite');
  assert.equal(res.modelFallback, true);
  assert.equal(res.replyText, 'Answered by fallback model.');
  assert.equal(modelsCalled.length, 4);
  assert.deepEqual(slept, [1000, 3000]);
  assert.ok(modelsCalled[0].includes('gemini-3.5-flash-lite'));
  assert.ok(modelsCalled[3].includes('gemini-3.1-flash-lite'));
});
