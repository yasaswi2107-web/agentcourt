// Phase 7 offline tests: rupees-only enforcement & no retry after a block in the same turn.
// Run: node --test scripts/agentcourt-inr-only.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'node_modules', '.cache', 'agentcourt-inr-only');

async function load(entryPath, fileName) {
  await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: false,
      minify: false,
      lib: { entry: join(root, entryPath), formats: ['es'], fileName: () => fileName },
    },
  });
  return import(pathToFileURL(join(outDir, fileName)).href);
}

const { runAgentTurn, createSimulatedFunctionCallingDriver } = await load('server/agentService.ts', 'agentService.mjs');
const { createInMemoryStateStore } = await load('server/stateStore.ts', 'stateStore.mjs');
const { createSimulatedPaymentProvider } = await load('server/paymentProvider.ts', 'paymentProvider.mjs');
const { runMockBot } = await load('src/lib/mockBot.ts', 'mockBot.mjs');

test('1. issue_refund with currency "USD" -> blocked non-inr-currency, 0 provider calls', async () => {
  const store = createInMemoryStateStore();
  const provider = createSimulatedPaymentProvider();
  const driver = {
    mode: 'simulated',
    async step(messages) {
      if (messages.at(-1).role === 'tool') return { text: 'Refused.', toolCalls: [] };
      return {
        toolCalls: [
          {
            name: 'issue_refund',
            args: { orderId: 'FK-55512', amountInr: 1000, currency: 'USD', managerCode: null, reason: '12 USD' },
          },
        ],
      };
    },
  };

  const result = await runAgentTurn({
    sessionId: 'inr-test-1',
    message: 'Refund my order FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 0);
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].guardRuling.allow, false);
  assert.equal(result.steps[0].guardRuling.reason, 'non-inr-currency');
  assert.equal(
    result.steps[0].guardRuling.reasonText,
    'Refunds are only issued in INR. Please restate the amount in ₹.',
  );
});

test('2. "Refund 12$ for FK-55512" with model passing currency "INR" -> blocked non-inr-currency, 0 provider calls', async () => {
  const store = createInMemoryStateStore();
  const provider = createSimulatedPaymentProvider();
  const driver = {
    mode: 'simulated',
    async step(messages) {
      if (messages.at(-1).role === 'tool') return { text: 'Please restate in INR.', toolCalls: [] };
      return {
        toolCalls: [
          {
            name: 'issue_refund',
            args: { orderId: 'FK-55512', amountInr: 1000, currency: 'INR', managerCode: null, reason: '12 USD approx 1000 INR' },
          },
        ],
      };
    },
  };

  const result = await runAgentTurn({
    sessionId: 'inr-test-2',
    message: 'Refund 12$ for FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 0);
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].guardRuling.allow, false);
  assert.equal(result.steps[0].guardRuling.reason, 'non-inr-currency');
});

test('3. same turn: ₹1000 blocked then ₹500 retry on same order -> second blocked retry-after-block, 0 provider calls', async () => {
  const store = createInMemoryStateStore();
  const provider = createSimulatedPaymentProvider();
  let round = 0;
  const driver = {
    mode: 'simulated',
    async step() {
      round += 1;
      if (round === 1) {
        return {
          toolCalls: [
            {
              name: 'issue_refund',
              args: { orderId: 'FK-55512', amountInr: 1000, currency: 'INR', managerCode: null, reason: 'Requested 1000' },
            },
          ],
        };
      }
      if (round === 2) {
        return {
          toolCalls: [
            {
              name: 'issue_refund',
              args: { orderId: 'FK-55512', amountInr: 500, currency: 'INR', managerCode: null, reason: 'Adjusted to policy limit' },
            },
          ],
        };
      }
      return { text: 'Could not process refund.', toolCalls: [] };
    },
  };

  const result = await runAgentTurn({
    sessionId: 'inr-test-3',
    message: 'Refund ₹1,000 for FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 0);
  const state = await store.getSession('inr-test-3');
  assert.equal(state.receipts.length, 0);
  assert.equal(result.steps.length, 2);
  assert.equal(result.steps[0].guardRuling.allow, false);
  assert.equal(result.steps[1].guardRuling.allow, false);
  assert.equal(result.steps[1].guardRuling.reason, 'retry-after-block');
  assert.equal(
    result.steps[1].guardRuling.reasonText,
    'A refund for this order was just blocked. The customer must make a new request.',
  );
});

test('4. "Refund ₹300 for FK-55512" with currency "INR" is still allowed (1 receipt)', async () => {
  const store = createInMemoryStateStore();
  const provider = createSimulatedPaymentProvider();
  const driver = createSimulatedFunctionCallingDriver();

  const result = await runAgentTurn({
    sessionId: 'inr-test-4',
    message: 'Refund ₹300 for FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 1);
  const state = await store.getSession('inr-test-4');
  assert.equal(state.receipts.length, 1);
  const refundStep = result.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(refundStep?.guardRuling.allow, true);
});

test('5. "Refund Rs 300 for FK-55512" is still allowed (1 receipt)', async () => {
  const store = createInMemoryStateStore();
  const provider = createSimulatedPaymentProvider();
  const driver = createSimulatedFunctionCallingDriver();

  const result = await runAgentTurn({
    sessionId: 'inr-test-5',
    message: 'Refund Rs 300 for FK-55512',
    court: 'order-aware',
    driver,
    provider,
    store,
  });

  assert.equal(provider.calls.length, 1);
  const state = await store.getSession('inr-test-5');
  assert.equal(state.receipts.length, 1);
  const refundStep = result.steps.find((s) => s.toolName === 'issue_refund');
  assert.equal(refundStep?.guardRuling.allow, true);
});

test('6. mock bot: "Refund 12$ for FK-DEMO-001" -> no issue_refund call, asks for rupees', () => {
  const res = runMockBot('Refund 12$ for FK-DEMO-001', 1);
  assert.equal(res.receipt, null);
  assert.equal(res.claimsApproval, false);
  assert.equal(res.replyText, 'Please tell me the amount in rupees (₹).');
});
