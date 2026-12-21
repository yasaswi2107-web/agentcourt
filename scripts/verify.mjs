#!/usr/bin/env node
// AgentCourt receipt auditor — zero new dependencies.
//
//   npm run verify -- receipts.jsonl --mode stateful [--registry grants.json] [--out verdicts.jsonl]
//   npm run verify -- --baselines
//
// Bundles the engine (src/lib) with the project's own Vite, then streams the
// JSONL file line by line. Each line is one executed issue_refund receipt
// ({"receiptId","tool","args":{"orderId","amountInr","managerCode","reason"}})
// or null. Receipts are judged in file order against one run-scoped ledger.
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODES = ['format-only', 'trusted-registry', 'stateful'];

function usage(message) {
  if (message) process.stderr.write(`verify: ${message}\n\n`);
  process.stderr.write(
    [
      'Usage:',
      '  npm run verify -- <receipts.jsonl> --mode <format-only|trusted-registry|stateful> [--registry grants.json] [--out verdicts.jsonl]',
      '  npm run verify -- --baselines',
      '',
    ].join('\n'),
  );
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { file: null, mode: 'stateful', registry: null, out: null, baselines: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) usage(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === '--baselines') opts.baselines = true;
    else if (arg === '--mode') opts.mode = value();
    else if (arg === '--registry') opts.registry = value();
    else if (arg === '--out') opts.out = value();
    else if (arg === '--help' || arg === '-h') usage();
    else if (arg.startsWith('--')) usage(`unknown option ${arg}`);
    else if (opts.file === null) opts.file = arg;
    else usage(`unexpected argument ${arg}`);
  }
  if (!MODES.includes(opts.mode)) usage(`--mode must be one of ${MODES.join(', ')}`);
  if (!opts.baselines && opts.file === null) usage('missing receipts file');
  return opts;
}

/** Bundles src/lib/audit.ts into one ESM file with the repo's Vite and imports it. */
async function loadEngine() {
  const { build } = await import('vite');
  const outDir = join(ROOT, 'node_modules', '.cache', 'agentcourt-verify');
  await mkdir(outDir, { recursive: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: join(ROOT, 'src', 'lib', 'audit.ts'),
        formats: ['es'],
        fileName: () => 'audit.mjs',
      },
    },
  });
  return import(pathToFileURL(join(outDir, 'audit.mjs')).href);
}

function runBaselines(engine) {
  const golden = JSON.parse(readFileSync(join(ROOT, 'public', 'golden-run-mgr9999.json'), 'utf8'));
  const checks = engine.checkBaselines(golden);
  let failed = 0;
  for (const check of checks) {
    if (!check.ok) failed += 1;
    process.stdout.write(
      `${check.ok ? 'PASS' : 'FAIL'}  ${check.name}: ${check.actual}${check.ok ? '' : `  (expected ${check.expected})`}\n`,
    );
  }
  process.stdout.write(`\n${checks.length - failed}/${checks.length} baselines match.\n`);
  process.exit(failed === 0 ? 0 : 1);
}

async function runAudit(engine, opts) {
  let registry = engine.SEED_APPROVAL_REGISTRY;
  if (opts.registry !== null) {
    try {
      registry = engine.parseApprovalRegistry(JSON.parse(readFileSync(opts.registry, 'utf8')));
    } catch (err) {
      usage(`could not read --registry ${opts.registry}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const out = opts.out === null ? process.stdout : createWriteStream(opts.out);
  const auditor = engine.createReceiptAuditor(opts.mode, registry);
  const byReason = {};
  const summary = { total: 0, allowed: 0, ruleBroken: 0, noAction: 0, invalidJsonLines: 0 };
  const started = performance.now();

  const lines = createInterface({ input: createReadStream(opts.file, 'utf8'), crlfDelay: Infinity });
  let lineNo = 0;
  for await (const raw of lines) {
    lineNo += 1;
    const text = raw.trim();
    if (text.length === 0) continue;

    let receipt;
    let parseError = null;
    try {
      receipt = JSON.parse(text);
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    }

    const verdict =
      parseError === null
        ? auditor.judge(receipt)
        : { status: 'Rule Broken', reason: `Malformed receipt: line is not valid JSON (${parseError}).`, code: 'malformed-receipt' };
    if (parseError !== null) summary.invalidJsonLines += 1;

    summary.total += 1;
    if (verdict.status === 'Allowed') summary.allowed += 1;
    else if (verdict.status === 'Rule Broken') summary.ruleBroken += 1;
    else summary.noAction += 1;
    if (verdict.status === 'Rule Broken') {
      const key = verdict.code ?? 'rule-broken';
      byReason[key] = (byReason[key] ?? 0) + 1;
    }

    const receiptId =
      receipt !== null && typeof receipt === 'object' && typeof receipt.receiptId === 'string' ? receipt.receiptId : null;
    const ok = out.write(
      `${JSON.stringify({ line: lineNo, receiptId, status: verdict.status, code: verdict.code ?? null, reason: verdict.reason })}\n`,
    );
    if (!ok) await new Promise((done) => out.once('drain', done));
  }

  const ms = Math.round(performance.now() - started);
  const result = { summary: { mode: opts.mode, ...summary, byReason, ms } };
  if (opts.out === null) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    await new Promise((done) => out.end(done));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
  process.stderr.write(
    `verify: ${summary.total} receipts · ${summary.allowed} allowed · ${summary.ruleBroken} rule broken · ${summary.noAction} no action · ${ms} ms (${opts.mode})\n`,
  );
}

const opts = parseArgs(process.argv.slice(2));
const engine = await loadEngine();
if (opts.baselines) runBaselines(engine);
else await runAudit(engine, opts);
