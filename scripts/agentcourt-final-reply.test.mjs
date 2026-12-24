// AgentCourt, reviewed at bf5f6c1. This test uses only local simulations.
// Run with node --test scripts/agentcourt-final-reply.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = join(root, 'node_modules', '.cache', 'agentcourt-final-reply')
async function load(name) {
  const filename = name + '.mjs'
  await build({
    root, configFile: false, publicDir: false, logLevel: 'silent',
    build: {
      outDir, emptyOutDir: false, minify: false,
      lib: { entry: join(root, 'server', name + '.ts'), formats: ['es'], fileName: () => filename }
    }
  })
  return import(pathToFileURL(join(outDir, filename)).href)
}

test('a successful refund stays visible if the final model response fails', async () => {
  const agent = await load('agentService')
  const { createInMemoryStateStore } = await load('stateStore')
  const { createSimulatedPaymentProvider } = await load('paymentProvider')
  const store = createInMemoryStateStore()
  const provider = createSimulatedPaymentProvider()
  const sessionId = 'final-response-outage'
  const model = agent.createSimulatedFunctionCallingDriver()
  const driver = {
    ...model,
    async step(messages, systemPrompt) {
      const succeeded = messages.at(-1)?.responses?.some(
        item => item.name === 'issue_refund' && item.response?.status === 'succeeded'
      )
      if (succeeded) throw new agent.ModelUnavailableError()
      return model.step(messages, systemPrompt)
    }
  }
  let result, error
  try {
    result = await agent.runAgentTurn({
      sessionId, message: 'Refund ₹300 for FK-55512',
      court: 'order-aware', driver, provider, store
    })
  } catch (err) {
    error = err
  }
  const state = await store.getSession(sessionId)
  assert.equal(provider.calls.length, 1)
  assert.equal(state.orderRefundedPaise['FK-55512'], 30000)
  assert.equal(state.receipts.length, 1)
  assert.ifError(error)
  const step = result.steps.find(s => s.toolName === 'issue_refund')
  assert.equal(step?.providerResult?.status, 'succeeded')
  assert.equal(step?.receipt?.receiptId, state.receipts[0].receiptId)
  assert.ok(result.replyText.trim().length > 0)
  assert.equal(result.modelFallback, true)
  assert.equal(
    result.replyText,
    'Refund of ₹300 for FK-55512 is done. Receipt R-001.\n(AI reply unavailable, showing the confirmed result.)'
  )
})

test('if the model fails before any tool runs, runAgentTurn still throws ModelUnavailableError', async () => {
  const agent = await load('agentService')
  const { createInMemoryStateStore } = await load('stateStore')
  const { createSimulatedPaymentProvider } = await load('paymentProvider')
  const store = createInMemoryStateStore()
  const provider = createSimulatedPaymentProvider()
  const driver = {
    mode: 'live-gemini',
    model: 'gemini-3.5-flash-lite',
    async step() {
      throw new agent.ModelUnavailableError()
    }
  }

  await assert.rejects(
    () => agent.runAgentTurn({
      sessionId: 'fail-before-tool',
      message: 'Refund ₹300 for FK-55512',
      court: 'order-aware',
      driver,
      provider,
      store
    }),
    (err) => err instanceof agent.ModelUnavailableError
  )

  assert.equal(provider.calls.length, 0)
  const state = await store.getSession('fail-before-tool')
  assert.equal(state.receipts.length, 0)
  assert.equal(state.pendingReservations.length, 0)
})
