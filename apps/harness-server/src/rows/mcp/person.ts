import type { McpPersonAsk } from '@omne-harness/mcp-bridge'
import { personAsk } from '../tool-hitl/person-ask.ts'

const DECLINE = '拒绝之后，对端收到「拒绝」，这次调用照对端的答复收场。'

/** The questions of an MCP endpoint as cards of human intervention, and the person's decision read back per card. */
export const mcpPersonAsk: McpPersonAsk = personAsk(DECLINE)
