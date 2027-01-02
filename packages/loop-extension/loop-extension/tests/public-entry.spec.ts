import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/loop-extension')

it('exports the view rules, the gathering of the facts and the members of a position or a loop point', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'commandResult',
    'enabledView',
    'gatherFacts',
    'implementationOf',
    'memberOfImplementation',
    'membersAt',
    'membersAtPoint',
    'namedExtension',
  ])
})
