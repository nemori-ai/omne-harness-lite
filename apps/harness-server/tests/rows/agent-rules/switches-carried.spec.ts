// What a person opened is for one action; a later version of the definition has it only where it asks for that very action.
import { expect, it } from 'vitest'
import {
  definitionSwitches,
  letThroughItemOf,
  type LetThroughRequest,
} from '@omne-harness/agent-contract'
import { releaseRebaseAssignments } from '../../../src/rows/governance/tool-settings-rebase.ts'

const ACTIONS: readonly LetThroughRequest[] = [
  { capabilityId: 'tool.Files', enforcementKey: 'tool.read' },
  { capabilityId: 'tool.Files', enforcementKey: 'tool.change' },
  { capabilityId: 'tool.Shell', enforcementKey: 'tool.read' },
  { capabilityId: 'tool.Shell', enforcementKey: 'tool.run' },
  { capabilityId: 'tool.Shell', enforcementKey: 'tool.run', target: 'git status' },
  { capabilityId: 'tool.Shell', enforcementKey: 'tool.run', target: 'git push' },
]
const EVERY = Array.from({ length: 1 << ACTIONS.length }, (_, bits) =>
  ACTIONS.filter((_action, at) => (bits >> at) & 1),
)
const switchesOf = (letThrough: readonly LetThroughRequest[]) =>
  definitionSwitches({ name: 'packer', references: [], letThrough })

it('of every two versions, the later keeps open exactly the switches of the actions it still asks for', () => {
  const ids = ACTIONS.map(letThroughItemOf)
  expect(new Set(ids).size).toBe(ACTIONS.length)
  let judged = 0
  for (const before of EVERY)
    for (const after of EVERY) {
      const [previous, next] = [switchesOf(before), switchesOf(after)]
      if (previous === null || next === null) continue
      const values = before.map(action => ({
        itemId: letThroughItemOf(action),
        value: { kind: 'value' as const, value: true },
        locked: false,
      }))
      const state = { revision: 1, sources: [{ id: 'tenant', values }] }
      const kept = releaseRebaseAssignments(previous, state, next)
        .filter(({ disposition }) => disposition === 'retain')
        .map(({ itemId }) => itemId)
      expect(new Set(kept)).toEqual(
        new Set(before.filter(action => after.includes(action)).map(letThroughItemOf)),
      )
      judged += 1
    }
  expect(judged).toBe(63 * 63)
})
