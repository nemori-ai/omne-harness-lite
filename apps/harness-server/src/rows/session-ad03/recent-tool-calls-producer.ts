/** The block Session supplies to a session scope for recent answered tool calls, and its producer. */
export const RECENT_TOOL_CALLS_KEY = 'session.recent-tool-calls'
export const recentToolCallsProducer = Object.freeze({
  producer: '@omne-harness/harness-server/session.recent-tool-calls',
})
