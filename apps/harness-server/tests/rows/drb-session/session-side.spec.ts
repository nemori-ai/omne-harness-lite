import { describe, expect, it } from 'vitest'
import type { Asked, SessionCalls, SlotAccess } from '../../../src/locality/index.ts'
import {
  sessionOps,
  sessionSide,
  type SelectionChange,
  type SessionSidePorts,
} from '../../../src/rows/drb-session/session-side.ts'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  evidence,
  operationId,
  sessionId,
  testingWorkspace,
} from '@omne-harness/session-contract/testing'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const SESSION = sessionId('ses_1')
const MARK = { mark: 'drb_00000001/m1#1', name: 'ref', roots: [{ root: '/ref' }] }
type Calls = SessionCalls<'stands' | 'held' | 'select'>

/** A session held by another process: what goes there and back is plain, and only that process can put its log on disk. */
function elsewhere(lost?: Exclude<Asked<unknown>, { kind: 'answered' }>) {
  const changes: { declaration: { value: unknown } }[] = []
  const synced: string[] = []
  const portsOf = (process: string): SessionSidePorts => ({
    principalOf: async () => ({ ok: 'the-session' }),
    // A session at rest: read without opening it, nobody holds it.
    readWork: async ({ opensAtRest }) => {
      if (opensAtRest !== true)
        return fail({ kind: 'unavailable', owner: 'x', diagnostic: 'unit_not_held' }) as never
      return succeed({
        lifecycle: 'dormant',
        frozen: null,
        run: { kind: 'none' },
        pending: [],
        creation: { workspace: null, workspaceAttachment: null, drb: { drb: 'drb_00000001' } },
      } as never)
    },
    management: () => ({
      async change(input) {
        if (process === 'here') throw new Error('this process does not hold the session')
        changes.push(input as never)
        return succeed(null)
      },
    }),
    queryOperation: () => undefined,
    held: async () =>
      process === 'there'
        ? { kind: 'read', value: [MARK] }
        : { kind: 'unavailable', diagnostic: 'this process does not hold the session' },
    async onDisk() {
      synced.push(process)
      return true
    },
  })
  const there = sessionOps(portsOf('there'))
  const calls: Calls = {
    async call(op, input) {
      if (lost !== undefined) return lost
      const { principal, tenant, ...rest } = input
      const crossed = { ...(JSON.parse(JSON.stringify(rest)) as object), principal, tenant }
      const answer = await there[op](crossed as SlotAccess as never)
      return { kind: 'answered', answer: JSON.parse(JSON.stringify(answer)) as unknown }
    },
    withdraw: () => undefined,
  }
  return { side: sessionSide(portsOf('here'), () => calls), changes, synced }
}

const INPUT: SelectionChange = {
  principal: 'the-asker',
  tenant: TENANT,
  session: SESSION,
  operation: operationId('select'),
  wanted: {
    kind: 'workspace',
    value: testingWorkspace('wsp_00000000000000000000000001'),
    workspaceAttachment: { instance: 'wsi_1', basis: 'b' } as never,
    attached: [],
    basis: evidence('basis'),
    by: { who: 'person', session: 'this' },
  },
}

describe('a session another process holds', () => {
  it('is asked there, and its log is put on disk there before it answers', async () => {
    const { side, changes, synced } = elsewhere()
    expect(await side.stands(TENANT, SESSION)).toEqual({
      kind: 'read',
      value: {
        kind: 'there',
        archived: false,
        busy: false,
        selected: { kind: 'drb', drb: 'drb_00000001' },
      },
    })
    expect(await side.held(TENANT, SESSION)).toEqual({ kind: 'read', value: [MARK] })
    expect(await side.select(INPUT)).toEqual({ kind: 'done' })
    expect(changes[0]?.declaration.value).toEqual(
      testingWorkspace('wsp_00000000000000000000000001'),
    )
    expect(synced).toEqual(['there', 'there'])
  })

  it.each([
    [{ kind: 'unavailable', diagnostic: 'it is down' }, 'unavailable'],
    [{ kind: 'unknown' }, 'unknown'],
    [{ kind: 'absent' }, 'unknown'],
  ] as const)('that says %j is not known, never answered as if it said no', async (lost, kind) => {
    const { side } = elsewhere(lost)
    expect((await side.stands(TENANT, SESSION)).kind).toBe('unavailable')
    expect((await side.held(TENANT, SESSION)).kind).toBe('unavailable')
    expect((await side.select(INPUT)).kind).toBe(kind)
  })
})
