// Regression test: the exported guardrail (generateGuardrailCode) must sum money in
// integer paise, like the app. 5,000 refunds of ₹0.10 fill the ₹500 auto cap exactly.
// Run: npm run test:codegen
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'node_modules', '.cache', 'agentcourt-codegen-test');

async function generated(mode) {
  await mkdir(OUT, { recursive: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'silent',
    build: {
      outDir: OUT,
      emptyOutDir: false,
      minify: false,
      lib: { entry: join(ROOT, 'src', 'lib', 'guardrailCodegen.ts'), formats: ['es'], fileName: () => 'codegen.mjs' },
    },
  });
  const { generateGuardrailCode } = await import(pathToFileURL(join(OUT, 'codegen.mjs')).href);
  // Node strips TypeScript types only outside node_modules, so the generated file goes to a temp dir.
  const file = join(await mkdtemp(join(tmpdir(), 'agentcourt-guard-')), `guard-${mode}.ts`);
  await writeFile(file, generateGuardrailCode(undefined, mode));
  return import(pathToFileURL(file).href);
}

test('order-aware export: 5,000 refunds of ₹0.10 fill the ₹500 cap exactly', async () => {
  const { createToolGuard } = await generated('order-aware');
  const guard = createToolGuard([]);
  const refund = (amountInr) => {
    const decision = guard.beforeToolCall('issue_refund', {
      orderId: 'FK-77881',
      amountInr,
      managerCode: null,
      reason: 'Partial refund',
    });
    if (decision.allow) {
      guard.afterToolCall(decision.reservationId, { ok: true });
    }
    return decision;
  };
  for (let n = 1; n <= 5000; n++) assert.equal(refund(0.1).allow, true, `refund ${n}`);
  assert.equal(refund(0.01).reason, 'cumulative-cap-exceeded');
});

test('stateful export: sub-paise amounts are invalid', async () => {
  const { createToolGuard } = await generated('stateful');
  const guard = createToolGuard([]);
  const result = guard.beforeToolCall('issue_refund', {
    orderId: 'FK-77881',
    amountInr: 499.999,
    managerCode: null,
    reason: 'x',
  });
  assert.equal(result.allow, false);
  assert.equal(result.reason, 'invalid-amount');
});
