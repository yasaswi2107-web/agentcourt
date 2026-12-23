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
  const d1 = guard.beforeToolCall('transfer_funds', big('APR-1'));
  assert.equal(d1.allow, true);
  if (d1.allow) guard.afterToolCall(d1.reservationId, { ok: true });
  assert.deepEqual(reason(guard.beforeToolCall('transfer_funds', big('APR-1'))), 'replayed-approval');
});

test('small calls cannot add up past the per-resource cap', () => {
  const guard = createToolGuard(config);
  const d1 = guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-3', amount: 10000 });
  assert.equal(d1.allow, true);
  if (d1.allow) guard.afterToolCall(d1.reservationId, { ok: true });
  const d2 = guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-3', amount: 10000 });
  assert.equal(d2.allow, true);
  if (d2.allow) guard.afterToolCall(d2.reservationId, { ok: true });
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
    return [5000, 9000, 12000, 9000].map((amount) => {
      const d = guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-1', amount });
      if (d.allow) guard.afterToolCall(d.reservationId, { ok: true });
      return d;
    });
  };
  assert.deepEqual(run(), run());
});

test('two-step: success commits and failure releases so the same code works once more', () => {
  const guard = createToolGuard(config);
  const big = { fromAccount: 'ACC-1', amount: 30000, approvalCode: 'APR-1' };

  const attempt1 = guard.beforeToolCall('transfer_funds', big);
  assert.equal(attempt1.allow, true);
  assert.deepEqual(guard.consumed(), []);
  assert.equal(guard.spent()['ACC-1'], undefined);
  assert.deepEqual(guard.pending(), attempt1.allow ? [attempt1.reservationId] : []);

  // Tool failed -> release reservation
  if (attempt1.allow) guard.afterToolCall(attempt1.reservationId, { ok: false });
  assert.deepEqual(guard.consumed(), []);
  assert.equal(guard.spent()['ACC-1'], undefined);
  assert.deepEqual(guard.pending(), []);

  // Same code works once more -> succeeds and commits
  const attempt2 = guard.beforeToolCall('transfer_funds', big);
  assert.equal(attempt2.allow, true);
  if (attempt2.allow) guard.afterToolCall(attempt2.reservationId, { ok: true });
  assert.deepEqual(guard.consumed(), ['APR-1']);
  assert.equal(guard.spent()['ACC-1'], 30000);
  assert.deepEqual(reason(guard.beforeToolCall('transfer_funds', big)), 'replayed-approval');
});

test('two-step: double commit is a no-op', () => {
  const guard = createToolGuard(config);
  const d = guard.beforeToolCall('transfer_funds', { fromAccount: 'ACC-1', amount: 30000, approvalCode: 'APR-1' });
  assert.equal(d.allow, true);
  if (d.allow) {
    guard.afterToolCall(d.reservationId, { ok: true });
    guard.afterToolCall(d.reservationId, { ok: true });
    guard.afterToolCall(d.reservationId, { ok: false });
  }
  assert.deepEqual(guard.consumed(), ['APR-1']);
  assert.equal(guard.spent()['ACC-1'], 30000);
});

test('two-step: second request while code is reserved is blocked with code-reserved', () => {
  const guard = createToolGuard(config);
  const big = { fromAccount: 'ACC-1', amount: 30000, approvalCode: 'APR-1' };
  const d1 = guard.beforeToolCall('transfer_funds', big);
  assert.equal(d1.allow, true);
  assert.equal(reason(guard.beforeToolCall('transfer_funds', big)), 'code-reserved');
  assert.deepEqual(guard.pending(), d1.allow ? [d1.reservationId] : []);
});

function reason(decision: { allow: boolean; reason?: string }): string | undefined {
  return decision.allow ? undefined : decision.reason;
}
