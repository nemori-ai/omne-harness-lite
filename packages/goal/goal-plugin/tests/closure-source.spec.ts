import { expect, it } from 'vitest'
import { GOAL_CLOSURES } from '../src/closure-source.ts'

it('a goal that settled, or waits for its person, is told to the person softly and to agents only when they ask for it, and names its session', () => {
  expect(GOAL_CLOSURES).toMatchObject({
    name: 'goal.closures',
    types: ['closed', 'waits'].map(name => ({
      name,
      kind: { kind: 'event' },
      subject: { presence: 'required', agent: true },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'weak', agent: 'off' },
      external: false,
    })),
  })
})
