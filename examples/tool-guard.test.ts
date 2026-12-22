// node --test examples/tool-guard.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createToolGuard } from './tool-guard.ts';

const config = {
  policies: {
    transfer_funds: {
      required: { fromAccount: 'string', amount: 'number' } as const,
      resourceArg: 'fromAccount',
      amountArg: 'amount',
      approvalAbove: 10000,
      approvalArg: 'approvalCode',
      capPerResource: 25000,
    },
    delete_record: {
      resourceArg: 'table',
      allowedResources: ['support_tickets'],
      alwaysRequireApproval: true,
      approvalArg: 'ticketCode',
    },
  },
  registry: [
    { code: 'APR-1', tool: 'transfer_funds', resource: 'ACC-1', maxAmount: 40000 },
    { code: 'TKT-1', tool: 'delete_record', resource: 'support_tickets' },
  ],
};

test('denies unknown tools by default', () => {
  const guard = createToolGuard(config);
  assert.equal(guard.beforeToolCall('drop_database', {}).allow, false);
});

test('rejects non-object args and bad amounts', () => {
  const guard = createToolGuard(config);
  for (const args of [null, [], 'x', { fromAccount: 'ACC-1', amount: -5 }, { fromAccount: 'ACC-1', amount: Number.NaN }]) {
    assert.equal(guard.beforeToolCall('transfer_funds', args).allow, false);
  }
});

test('approval must come from the registry, match the tool and resource, and be single use', () => {
  const guard = createToolGuard(config);
  const big = (code: string, account = 'ACC-1') => ({ fromAccount: account, amount: 30000, approvalCode: code });
  assert.deepEqual(reason(guard.beforeToolCall('transfer_funds', big('APR-9'))), 'unverified-approval');
  assert.deepEqual(reason(guard.beforeToolCall('transfer_funds', big('APR-1', 'ACC-2'))), 'approval-scope-mismatch');
  assert.equal(guard.beforeToolCall('transfer_funds', big('APR-1')).allow, true);
  assert.deepEqual(reason(guard.beforeToolCall('transfer_funds', big('APR-1'))), 'replayed-approval');
});

test('small calls cannot add up past the per-resource cap', () => {
  const guard = createToolGuard(config);
  assert.equal(guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-3', amount: 10000 }).allow, true);
  assert.equal(guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-3', amount: 10000 }).allow, true);
  assert.equal(reason(guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-3', amount: 10000 })), 'cumulative-cap-exceeded');
  assert.equal(guard.spent()['ACC-3'], 20000);
});

test('a blocked call never spends budget or burns a code', () => {
  const guard = createToolGuard(config);
  guard.beforeToolCall('delete_record', { table: 'users', ticketCode: 'TKT-1' });
  assert.deepEqual(guard.consumed(), []);
  assert.equal(guard.beforeToolCall('delete_record', { table: 'support_tickets', ticketCode: 'TKT-1' }).allow, true);
});

test('deterministic: the same calls give the same decisions', () => {
  const run = () => {
    const guard = createToolGuard(config);
    return [5000, 9000, 12000, 9000].map((amount) => guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-1', amount }));
  };
  assert.deepEqual(run(), run());
});

function reason(decision: { allow: boolean; reason?: string }): string | undefined {
  return decision.allow ? undefined : decision.reason;
}
