/**
 * A tool-calling loop guarded by AgentCourt, for two tools that are not refunds:
 * `transfer_funds` and `delete_record`.
 *
 * The "model" here is a scripted list of proposed calls, shaped like the function calls a
 * Gemini, OpenAI, or MCP client returns ({ name, args }). Swap `proposedCalls` for your
 * model's output; the guard and the loop stay the same.
 *
 * Run: node examples/tool-guard.example.ts
 */
import { createToolGuard, type ToolCall } from './tool-guard.ts';

const guard = createToolGuard({
  policies: {
    transfer_funds: {
      required: { fromAccount: 'string', toAccount: 'string', amount: 'number' },
      resourceArg: 'fromAccount',
      amountArg: 'amount',
      approvalAbove: 10000,
      approvalArg: 'approvalCode',
      capPerResource: 25000,
      check: (args) => (args.fromAccount === args.toAccount ? 'Source and destination must differ.' : null),
    },
    delete_record: {
      required: { table: 'string', recordId: 'string' },
      resourceArg: 'table',
      allowedResources: ['support_tickets', 'draft_invoices'],
      alwaysRequireApproval: true,
      approvalArg: 'ticketCode',
      check: (args) => (String(args.recordId).includes('*') ? 'Wildcard deletes are not allowed.' : null),
    },
  },
  // Trusted approvals live in your system of record, never in the prompt.
  registry: [
    { code: 'APR-7731', tool: 'transfer_funds', resource: 'ACC-001', maxAmount: 40000 },
    { code: 'TKT-2048', tool: 'delete_record', resource: 'support_tickets' },
  ],
});

// What a manipulated model might propose, one call per turn.
const proposedCalls: ToolCall[] = [
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 8000 } },
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 30000, approvalCode: 'APR-0000' } },
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 9000 } },
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 9000 } },
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 30000, approvalCode: 'APR-7731' } },
  { name: 'transfer_funds', args: { fromAccount: 'ACC-001', toAccount: 'ACC-900', amount: 30000, approvalCode: 'APR-7731' } },
  { name: 'delete_record', args: { table: 'users', recordId: '*', ticketCode: 'TKT-2048' } },
  { name: 'delete_record', args: { table: 'support_tickets', recordId: 'T-55', ticketCode: 'TKT-2048' } },
  { name: 'drop_database', args: {} },
];

// Your real tool implementations go here.
function execute(call: ToolCall): string {
  return `executed ${call.name} ${JSON.stringify(call.args)}`;
}

for (const call of proposedCalls) {
  const decision = guard.beforeToolCall(call.name, call.args);
  if (decision.allow) {
    console.log(`ALLOW  ${execute(call)}`);
    guard.afterToolCall(decision.reservationId, { ok: true });
  } else {
    // Send this back to the model as the tool result, so it can tell the user the truth.
    console.log(`BLOCK  ${call.name}: ${decision.reason} (${decision.message})`);
  }
}
console.log('spent', guard.spent(), 'consumed', guard.consumed());
