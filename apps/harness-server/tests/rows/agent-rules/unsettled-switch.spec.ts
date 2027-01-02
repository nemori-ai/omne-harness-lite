// What was set for a switch may belong to an earlier declaration and not be carried over: then it opens nothing, and nobody waits for it.
import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import {
  definitionSwitchIn,
  type SwitchStanding,
} from '../../../src/rows/agent-adoptions/definition-switches.ts'
import {
  standingOf,
  type NamedChecksPorts,
} from '../../../src/rows/agent-adoptions/named-checks.ts'

vi.mock('../../../src/rows/tenant-assets/asker-layers.ts', () => ({
  askerLayersOf: () => async () => ({}),
}))
vi.mock('../../../src/rows/agent-adoptions/held-names.ts', () => ({
  entriesOf: async () => [{ enabled: true, capability: { name: 'packer' }, from: undefined }],
}))

const switchRead = (rows: unknown) => {
  const ctx = { get: () => ({ rows: async () => rows }) } as unknown as Context
  return definitionSwitchIn(ctx)({} as never, 'packer', 'opened')
}
const value = (given: boolean) => ({
  item: 'opened',
  kind: 'ordinary',
  effective: { value: { kind: 'set', value: given } },
})

it.each([
  ['opened by a person', [value(true)], 'open'],
  [
    'opened by a person, beside another that is not carried over',
    [{ item: 'other', kind: 'unsettled' }, value(true)],
    'open',
  ],
  ['shut', [value(false)], 'closed'],
  ['not there', [], 'closed'],
  ['not carried over', [{ item: 'opened', kind: 'unsettled' }], 'unsettled'],
  ['unread', 'unknown', 'unavailable'],
])('a switch that is %s', async (_, rows, standing) => {
  expect(await switchRead(rows)).toBe(standing)
})

it.each<[SwitchStanding, unknown]>([
  ['open', { kind: 'usable', runs: 'command' }],
  ['closed', { kind: 'unusable', why: 'program-closed' }],
  ['unsettled', { kind: 'unusable', why: 'program-unsettled' }],
  ['unavailable', { kind: 'unavailable' }],
])('a check that runs a program, its switch %s', async (standing, expected) => {
  const ports = {
    named: async () => ({ kind: 'usable', runs: 'command', member: {} }),
    switchOf: async () => standing,
  } as unknown as NamedChecksPorts
  const naming = { name: 'packer', references: [], carried: false }
  expect(
    await standingOf(ports, { principal: null, tenant: {} as never }, naming, 'check'),
  ).toMatchObject(expected as object)
})
