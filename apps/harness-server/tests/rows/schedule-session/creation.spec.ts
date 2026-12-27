import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import { commandDigest, type SessionCommand } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  definitionMappingsKey,
  type DefinitionMappingEntry,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { sessionWorkPortKey } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { workPortReading } from '../../support/work-port.ts'
import { executorCallsOf } from '../../../src/rows/schedule-session/calls.ts'

const adoption = (name: string, revision = '1') => ({
  owner: 'o',
  name,
  revision,
  digest: `sha256:${name}-${revision}`,
})
const entryOf = (revision: string): DefinitionMappingEntry => ({
  name: 'coding',
  candidate: adoption('coding', revision),
  execution: adoption('execution'),
  entryContract: adoption('entry'),
  modes: { permission: 'never', environment: adoption('environment'), collaboration: 'co-work' },
})
const TENANT = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const SYSTEM = { kind: 'system', component: 'schedule' }
const MODES = {
  permission: 'never',
  environmentAdoptionRef: 'e',
  collaboration: 'auto-drive',
} as const
const job = (n: number) => ({
  tenant: TENANT,
  session: `session-${String(n)}`,
  operation: `sop_${String(n)}`,
  creation: {
    agent: 'coding',
    modes: MODES,
    workspace: null,
    drb: null,
    carried: [],
    parent: null,
  },
})

function fixture() {
  const state = {
    definition: entryOf('1') as DefinitionMappingEntry | undefined | 'unavailable',
    answer: { ok: {} } as unknown,
    mounted: true,
    work: 'denied' as object | 'denied' | 'unavailable',
    history: [] as unknown[],
    directory: '/srv/shop' as string | undefined,
  }
  const created: {
    principal: unknown
    session: string
    operation: string
    creation: Record<string, unknown>
  }[] = []
  const mappings = {
    async named() {
      if (state.definition === 'unavailable') return { kind: 'unavailable' }
      return state.definition === undefined
        ? { kind: 'absent' }
        : { kind: 'found', entry: state.definition }
    },
    modesFor: () => (typeof state.definition === 'object' ? state.definition : undefined),
  }
  const forSession = async () =>
    typeof state.work === 'string' ? { failure: { kind: state.work } } : { ok: 'principal' }
  const principals = { forSession }
  const service = {
    history: {
      begin: async () => ({ ok: { entries: state.history, next: null, exhausted: true } }),
    },
    management: {
      async create(input: (typeof created)[number]) {
        created.push(input)
        return state.answer
      },
    },
  }
  const instances = {
    async verify(_access: unknown, { instance }: { instance: string }) {
      const { directory } = state
      return directory === undefined
        ? { kind: 'unavailable', diagnostic: 'down' }
        : { kind: 'attachable', directory, attachment: { instance, basis: 'b-2' }, evidence: {} }
    },
  }
  const ctx = {
    get(key: unknown) {
      if (key === sessionWorkPortKey)
        return workPortReading(() => (state.work === 'denied' ? 'none' : state.work))
      if (key === workspaceInstancesKey) return instances
      return key === definitionMappingsKey && state.mounted ? mappings : undefined
    },
    intercept: () => ({ get: () => service }),
  } as unknown as Context
  const workPrincipals = () => principals as never
  const calls = executorCallsOf(ctx, { system: SYSTEM, workPrincipals })
  return { ctx, state, created, sessions: calls.sessions }
}

describe('the session a Job creates on the release', () => {
  it('is a main session nobody attends, created as schedule by the definition as it stands at the call, with the modes the Job fixed', async () => {
    const f = fixture()
    expect(await f.sessions.create(job(1))).toEqual({ kind: 'created' })
    expect(f.created).toHaveLength(1)
    const [made] = f.created
    expect(made).toMatchObject({ principal: SYSTEM, session: 'session-1', operation: 'sop_1' })
    expect(tenantCodec.encode((made as never as { tenant: never }).tenant)).toEqual({
      ok: true,
      value: TENANT,
    })
    const { initialization, ...creation } = made?.creation ?? {}
    expect(initialization).toBeDefined()
    expect(creation).toEqual({
      candidate: adoption('coding', '1'),
      execution: adoption('execution'),
      entryContract: adoption('entry'),
      definition: { name: 'coding', candidate: adoption('coding', '1') },
      purpose: 'schedule',
      workspace: null,
      workspaceAttachment: null,
      modes: {
        kind: 'explicit',
        value: {
          permission: 'never',
          environment: adoption('environment'),
          collaboration: 'auto-drive',
        },
      },
      initial: null,
      attendance: 'unattended',
    })
  })

  it('works in the workspace the Job saved, named as its owner names it now; without a name while the owner does not say, and still the one command', async () => {
    const f = fixture()
    const workspaceRef = `wsp_${'1'.repeat(26)}`
    const instanceRef = `wsi_${'1'.repeat(26)}`
    const workspace = { workspaceRef, instanceRef, basisRef: 'b-1' }
    const inShop = { ...job(1), creation: { ...job(1).creation, workspace } }
    expect(await f.sessions.create(inShop)).toEqual({ kind: 'created' })
    f.state.directory = undefined
    expect(await f.sessions.create(inShop)).toEqual({ kind: 'created' })
    const attachment = { instance: instanceRef, basis: 'b-1' }
    expect(f.created.map(({ creation }) => creation)).toMatchObject([
      {
        workspaceAttachment: attachment,
        attached: [{ workspace: workspaceRef, instance: instanceRef, name: 'shop' }],
      },
      { workspaceAttachment: attachment },
    ])
    expect(f.created[1]?.creation).not.toHaveProperty('attached')
    const digests = f.created.map(input =>
      commandDigest({ kind: 'create', input } as unknown as SessionCommand),
    )
    expect(digests[1]).toBe(digests[0])
  })

  it('is the child of the master session the work returns to, unattended, with the Job session as evidence', async () => {
    const f = fixture()
    const made = { ...job(1), creation: { ...job(1).creation, parent: 'ses_master' } }
    expect(await f.sessions.create(made)).toEqual({ kind: 'created' })
    const digest = createHash('sha256').update('session-1').digest('hex')
    const { relation, attendance } = f.created[0]?.creation ?? {}
    expect({ relation, attendance }).toEqual({
      relation: {
        kind: 'child',
        parent: 'ses_master',
        basis: {
          owner: '@omne-harness/schedule-session',
          record: 'schedule-job-session/session-1',
          revision: '1',
          digest: `sha256:${digest}`,
        },
      },
      attendance: 'unattended',
    })
  })

  it('adopts the newest publication of the definition at each start: a Job after a new version takes the new one', async () => {
    const f = fixture()
    await f.sessions.create(job(1))
    f.state.definition = entryOf('2')
    await f.sessions.create(job(2))
    expect(
      f.created.map(made => (made.creation['definition'] as { candidate: unknown }).candidate),
    ).toEqual([adoption('coding', '1'), adoption('coding', '2')])
  })

  it('is not created without the definition: to be tried again when the tenant has none, unknown while it cannot be read', async () => {
    const f = fixture()
    f.state.definition = undefined
    expect(await f.sessions.create(job(1))).toEqual({
      kind: 'refused',
      recoverable: true,
      reason: 'no Agent definition coding',
    })
    expect(await f.sessions.definition({ tenant: TENANT, agent: 'coding' })).toEqual({
      kind: 'read',
      value: false,
    })
    f.state.definition = 'unavailable'
    expect(await f.sessions.create(job(1))).toEqual({ kind: 'unknown' })
    expect(await f.sessions.definition({ tenant: TENANT, agent: 'coding' })).toEqual({
      kind: 'unavailable',
    })
    f.state.mounted = false
    expect(await f.sessions.create(job(1))).toEqual({ kind: 'unknown' })
    expect(f.created).toEqual([])
  })

  it('is refused, to be tried again, when Session denies schedule the creation: the grant of schedule is not installed', async () => {
    const f = fixture()
    f.state.answer = { failure: { kind: 'denied' } }
    expect(await f.sessions.create(job(1))).toEqual({
      kind: 'refused',
      recoverable: true,
      reason: 'denied',
    })
  })

  it('refuses a tenant text that names no tenant, and asks Session nothing', async () => {
    const f = fixture()
    expect(await f.sessions.create({ ...job(1), tenant: 'nobody' })).toEqual({
      kind: 'refused',
      recoverable: false,
      reason: 'not-a-tenant',
    })
    expect(f.created).toEqual([])
  })
})

describe('the work of a session, as the calls of a Job read it', () => {
  const at = { tenant: TENANT, session: 'ses_master' }
  const workIn = (change: object = {}) => ({
    lifecycle: 'active',
    run: { kind: 'none' },
    pending: [],
    frozen: null,
    definition: { name: 'coding', adopted: adoption('coding') },
    ...change,
  })
  const going = (run: string, ...initial: string[]) => ({ run: { kind: 'active', run, initial } })
  const LIMITS = {
    maxBytes: 1024,
    maxDepth: 4,
    maxItems: 16,
    maxMembers: 16,
    maxStringLength: 256,
    maxNumberLength: 16,
  }
  const started = (run: string, ...initial: string[]) => {
    const read = readJsonText(JSON.stringify({ run, initial }), LIMITS)
    if (read.kind !== 'ok') throw new Error(read.kind)
    return { kind: 'run.started', payload: read.value }
  }

  it('is no session only when Session says so', async () => {
    const f = fixture()
    expect(await f.sessions.standing(at)).toEqual({ kind: 'read', value: null })
    f.state.work = 'unavailable'
    expect(await f.sessions.standing(at)).toEqual({ kind: 'unavailable' })
    expect(await f.sessions.roundGoing(at)).toEqual({ kind: 'unavailable' })
    f.state.work = workIn(going('run-2', 'in-1'))
    expect(await f.sessions.standing(at)).toMatchObject({ value: { quiet: false, run: 'run-2' } })
  })

  it('has a round opened by the inputs its run began with, and none while no run is going', async () => {
    const f = fixture()
    f.state.work = workIn(going('run-1', 'in-1', 'in-2'))
    expect(await f.sessions.roundGoing(at)).toEqual({ kind: 'read', value: ['in-1', 'in-2'] })
    f.state.work = workIn()
    expect(await f.sessions.roundGoing(at)).toEqual({ kind: 'read', value: null })
  })

  it('has a round opened by what opened the first run of its work, once later ones go on with it', async () => {
    const f = fixture()
    const goingOn = { input: 'goes-on', runs: ['run-1', 'run-2'], loop: null }
    f.state.work = workIn({ ...going('run-3', 'goes-on', 'in-9'), goingOn })
    f.state.history = [
      started('run-3', 'goes-on', 'in-9'),
      started('run-2', 'goes-on-first'),
      started('run-1', 'in-1'),
      started('run-0', 'in-0'),
    ]
    expect(await f.sessions.roundGoing(at)).toEqual({ kind: 'read', value: ['in-1'] })
    f.state.history = []
    expect(await f.sessions.roundGoing(at)).toEqual({ kind: 'unavailable' })
  })
})

it('a creation asked again finds the session made before: a conflict is no failure', async () => {
  const f = fixture()
  f.state.answer = { failure: { kind: 'conflict', operation: 'sop_1' } }
  const returning = { ...job(1), creation: { ...job(1).creation, parent: 'ses_master' } }
  expect(await f.sessions.create(returning)).toEqual({ kind: 'created' })
  expect(f.created[0]?.creation['relation']).toMatchObject({ kind: 'child', parent: 'ses_master' })
})
