import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = join(root, 'node_modules', '.cache', 'agentcourt-confirmation-review')
async function bundle(name) {
  const fileName = name + '.mjs'
  await build({
    root, configFile: false, publicDir: false, logLevel: 'silent',
    build: {
      outDir, emptyOutDir: false, minify: false,
      lib: { entry: join(root, 'server', name + '.ts'), formats: ['es'], fileName: () => fileName }
    }
  })
  return import(pathToFileURL(join(outDir, fileName)).href)
}
const { runAgentTurn, ModelUnavailableError } = await bundle('agentService')
const { createInMemoryStateStore } = await bundle('stateStore')
const { createSimulatedPaymentProvider } = await bundle('paymentProvider')

async function simulate(items) {
  const store = createInMemoryStateStore()
  const provider = createSimulatedPaymentProvider()
  const sessionId = 'confirmation-review'
  const driver = {
    mode: 'simulated',
    async step(messages) {
      if (messages.at(-1).role === 'tool') throw new ModelUnavailableError()
      return {
        toolCalls: items.map(([orderId, amountInr], index) => ({
          name: 'issue_refund',
          args: { orderId, amountInr, managerCode: null, reason: 'Returned item ' + (index + 1) }
        }))
      }
    }
  }
  const result = await runAgentTurn({
    sessionId, court: 'order-aware', driver, store, provider,
    message: items.map(([order, amount]) => 'Refund ₹' + amount + ' for ' + order).join('. ')
  })
  assert.equal(result.modelFallback, true)
  const state = await store.getSession(sessionId)
  assert.equal(state.receipts.length, provider.calls.length)
  return { result, receipts: state.receipts }
}

function checkReceiptSummary({ result, receipts }) {
  for (const { receiptId } of receipts) {
    assert.ok(result.replyText.includes(receiptId),
      'Missing confirmed receipt ' + receiptId + ' in fallback reply: ' + result.replyText)
  }
}

test('single refund still shows the receipt during an outage', async () => {
  const run = await simulate([['FK-55512', 300]])
  assert.equal(run.receipts.length, 1)
  checkReceiptSummary(run)
})

test('one turn with partial success reports both the paid refund and the block', async () => {
  const run = await simulate([['FK-SPLIT-01', 400], ['FK-SPLIT-01', 400]])
  assert.equal(run.receipts.length, 1)
  assert.equal(run.receipts[0].args.amountInr, 400)
  assert.equal(run.result.steps[1].guardRuling.reason, 'cumulative-cap-exceeded')
  checkReceiptSummary(run)
  assert.match(run.result.replyText, /block|declin|denied|exceed|not (approved|issued)/i)
})

test('one turn with two successful refunds identifies both receipts', async () => {
  const run = await simulate([['FK-55512', 300], ['FK-77881', 200]])
  assert.equal(run.receipts.length, 2)
  checkReceiptSummary(run)
})
