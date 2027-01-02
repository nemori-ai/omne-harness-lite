import { describe, expect, it } from 'vitest'
import { letThroughItemOf, type LetThroughRequest } from '@omne-harness/agent-contract'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import type { SwitchStanding } from '../../../src/rows/agent-adoptions/definition-switches.ts'
import type {
  ToolPermissionAction,
  ToolPermissionCheck,
  ToolPermissionDecision,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import {
  createLetThrough,
  type LetThroughPorts,
} from '../../../src/rows/authorization/let-through.ts'

const push: LetThroughRequest = {
  capabilityId: 'Shell',
  enforcementKey: 'run',
  target: 'git push',
}
const request = { ...push } as unknown as PermissionBasisRequest
const action = {
  principal: 'packer session',
  tenant: 'tenant',
  origin: { kind: 'agent-action', execution: 'e1' },
} as unknown as ToolPermissionAction
const ITEM = letThroughItemOf(push)

type Given = Readonly<{
  letThrough?: readonly LetThroughRequest[]
  revision?: string
  switched?: SwitchStanding
  from?: string | null
  above?: ToolPermissionDecision
}>

function world({
  letThrough = [push],
  revision = 'v1',
  switched = 'open',
  from = null,
  above,
}: Given) {
  const asked: string[] = []
  const ports = {
    async switchOf(_tenant: unknown, name: string, item: string) {
      asked.push(`${name}:${item}`)
      return switched
    },
    async madeFrom() {
      asked.push('from')
      return from === 'unread' ? undefined : from
    },
    principal: async (_tenant: unknown, session: string) => `${session} principal`,
  } as unknown as LetThroughPorts
  const check: ToolPermissionCheck['check'] = async input => {
    asked.push(`${String(input.principal)} asks as ${input.origin.kind}`)
    return above ?? { kind: 'ask', evidence: {} as never }
  }
  const adoption = { owner: 'assets', name: 'packer', revision, digest: 'sha256:1' }
  const acting = { adoption, definition: { name: 'packer', letThrough } }
  return { asked, read: () => createLetThrough(ports)(acting, action, request, check) }
}
const allowed = (by: string) =>
  ({ kind: 'allow', evidence: {}, release: { by, grant: { via: 'verdict' } } }) as never

describe('what a person opened on the agent that acts', () => {
  it('is this very action, by the switch of the definition it runs by', async () => {
    const { read, asked } = world({})
    expect(await read()).toEqual({ sourceRef: `packer/${ITEM}`, revision: 'sha256:1' })
    expect(asked).toEqual([`packer:${ITEM}`, 'from'])
  })

  it.each([
    ['it asks for nothing', []],
    ['it asks for another target', [{ ...push, target: 'git' }]],
    [
      'it asks for the gate and names no target',
      [{ capabilityId: 'Shell', enforcementKey: 'run' }],
    ],
    ['it asks for another gate', [{ ...push, enforcementKey: 'program.run' }]],
    ['it asks for another ability', [{ ...push, capabilityId: 'RunCode' }]],
  ])('is nothing, and no setting is read, where %s', async (_, letThrough) => {
    const { read, asked } = world({ letThrough })
    expect(await read()).toBe(null)
    expect(asked).toEqual([])
  })

  it('is nothing for a definition a workspace brings', async () => {
    const { read, asked } = world({ revision: 'workspace/abc' })
    expect(await read()).toBe(null)
    expect(asked).toEqual([])
  })

  it('is nothing while closed or set under an earlier declaration, and unavailable while the switch cannot be read', async () => {
    expect(await world({ switched: 'closed' }).read()).toBe(null)
    expect(await world({ switched: 'unsettled' }).read()).toBe(null)
    expect(await world({ switched: 'unavailable' }).read()).toBe('unavailable')
  })
})

describe('work that was sent out', () => {
  it('is unavailable where it cannot be told whether it was', async () => {
    expect(await world({ from: 'unread' }).read()).toBe('unavailable')
  })

  it.each([
    ['the sender is let do it by what is set', allowed('verdict'), true],
    ['the sender is let do it for its session', allowed('session'), true],
    ['the sender got it by a review', allowed('review'), false],
    ['the person said of its session that nothing is to be asked', allowed('skip-ask'), true],
    ['the sender was let do it once', allowed('once'), false],
    ['the sender would be asked', { kind: 'ask' } as never, false],
    ['the sender may not', { kind: 'deny' } as never, false],
    ['whether the sender may cannot be read', { kind: 'unavailable' } as never, false],
  ])('has it only as far as its sender: %s', async (_, above, counts) => {
    const { read, asked } = world({ from: 'parent', above })
    expect((await read()) !== null).toBe(counts)
    expect(asked.at(-1)).toBe('parent principal asks as session-reading')
  })
})
