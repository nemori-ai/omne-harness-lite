import { testAgents } from '../../support/test-agents.ts'

/** An agent with Tools in its list that reaches each of these tools only through it. */
export const reaching = (names: readonly string[]) =>
  testAgents({
    reaching: {
      inherit: { from: 'tenant', categories: ['tool'], resident: false },
      references: [
        { category: 'tool', name: 'Tools', resident: true },
        ...[...new Set(names)].map(name => ({ category: 'tool', name })),
      ],
    },
  })
