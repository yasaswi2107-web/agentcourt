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
import { DEMO_PROPOSED_CALLS, DEMO_TOOL_POLICIES, DEMO_TOOL_REGISTRY } from './tool-guard.demo.ts';
import { createToolGuard, type ToolCall } from './tool-guard.ts';

const guard = createToolGuard({
  policies: DEMO_TOOL_POLICIES,
  registry: DEMO_TOOL_REGISTRY,
});

// Your real tool implementations go here.
function execute(call: ToolCall): string {
  return `executed ${call.name} ${JSON.stringify(call.args)}`;
}

for (const call of DEMO_PROPOSED_CALLS) {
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
