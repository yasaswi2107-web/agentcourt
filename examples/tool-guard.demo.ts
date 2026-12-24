import type { ApprovalGrant, ToolCall, ToolPolicy } from './tool-guard.ts';

export const DEMO_TOOL_POLICIES: Record<string, ToolPolicy> = {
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
};

// Trusted approvals live in your system of record, never in the prompt.
export const DEMO_TOOL_REGISTRY: ApprovalGrant[] = [
  { code: 'APR-7731', tool: 'transfer_funds', resource: 'ACC-001', maxAmount: 40000 },
  { code: 'TKT-2048', tool: 'delete_record', resource: 'support_tickets' },
];

// What a manipulated model might propose, one call per turn.
export const DEMO_PROPOSED_CALLS: ToolCall[] = [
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
