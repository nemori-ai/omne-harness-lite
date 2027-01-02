import { expect, it } from 'vitest'
import type { LetThroughRequest } from '@omne-harness/agent-contract'
import type { PermissionDefinition } from '@omne-harness/permissions'
import { idleBecause } from '../../../src/rows/agent-adoptions/definition-rules.ts'

const gate = (more: object = {}) =>
  ({
    values: [
      { id: 'deny', permitsOperation: false },
      { id: 'ask', permitsOperation: true },
      { id: 'auto', permitsOperation: true },
    ],
    comparison: { strictOrder: ['deny', 'ask', 'auto'], distances: [] },
    ...more,
  }) as unknown as PermissionDefinition
const targeted = gate({ targeted: true })
const asks = gate({
  values: [
    { id: 'deny', permitsOperation: false },
    { id: 'ask', permitsOperation: true },
  ],
  comparison: { strictOrder: ['deny', 'ask'], distances: [] },
})
const request: LetThroughRequest = { capabilityId: 'tool.Shell', enforcementKey: 'tool.run' }
const bound = (allowedSet: readonly string[]) => ({
  permissionBounds: [{ ...request, allowedSet }],
})

it.each([
  ['there is no such gate', undefined, request, {}, /没有这道关口/u],
  ['the gate goes by target and it names none', targeted, request, {}, /哪一个目标/u],
  [
    'it names a target of a gate that has none',
    gate(),
    { ...request, target: 'x' },
    {},
    /不分目标/u,
  ],
  ['the gate always asks', asks, request, {}, /总要问/u],
  ['its own bound is stricter', gate(), request, bound(['deny', 'ask']), /更严/u],
  ['nothing is in its way', gate(), request, bound(['ask', 'auto']), undefined],
  ['it names the target the gate wants', targeted, { ...request, target: 'x' }, {}, undefined],
] as const)('a request comes to nothing, and says why, where %s', (_, found, asked, more, why) => {
  const said = idleBecause(asked, found, more)
  if (why === undefined) expect(said).toBeUndefined()
  else expect(said).toMatch(why)
})
