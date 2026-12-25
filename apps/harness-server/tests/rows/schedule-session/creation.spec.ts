import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { commandDigest, type SessionCommand } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  definitionMappingsKey,
  type DefinitionMappingEntry,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { workLinesKey } from '@omne-harness/session-cordis-contract/cordis'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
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
  requiredIdentities: [],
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
    lines: {} as Record<string, unknown>,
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
  const workLines = {
    standing: async ({ session }: { session: string }) => state.lines[session] ?? { kind: 'none' },
  }
  const service = {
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
      if (key === workLinesKey) return workLines
      if (key === workspaceInstancesKey) return instances
      return key === definitionMappingsKey && state.mounted ? mappings : undefined
    },
    intercept: () => ({ get: () => service }),
  } as unknown as Context
  const workPrincipals = () => ({ forSession: async () => ({ ok: 'principal' }) }) as never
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
      requiredIdentities: [],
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

const quietWork = {
  run: { kind: 'none' },
  frozen: null,
  definition: { name: 'coding', adopted: adoption('coding') },
}
const goesOn = (stands: string, change: object = {}) => ({
  kind: 'work',
  line: 'ses_master',
  session: 'ses_next',
  stands,
  work: { ...quietWork, ...change },
})
const ON_THE_WAY = { kind: 'on-the-way', line: 'ses_master', from: 'ses_master', next: 'ses_next' }

describe('a master session that handed its work on', () => {
  const returning = { ...job(1), creation: { ...job(1).creation, parent: 'ses_master' } }
  const parentOf = (f: ReturnType<typeof fixture>) =>
    (f.created[0]?.creation['relation'] as { parent?: string } | undefined)?.parent

  it('the Job session is a child of the session that goes on with the work', async () => {
    const f = fixture()
    f.state.lines['ses_master'] = goesOn('quiet')
    expect(await f.sessions.create(returning)).toEqual({ kind: 'created' })
    expect(parentOf(f)).toBe('ses_next')
  })

  it('while that session is not created yet, nothing is created and the start is asked again', async () => {
    const f = fixture()
    f.state.lines['ses_master'] = ON_THE_WAY
    expect(await f.sessions.create(returning)).toEqual({ kind: 'unknown' })
    expect(f.created).toEqual([])
  })

  it('a creation asked again after the master handed on finds the session made before: a conflict is no failure', async () => {
    const f = fixture()
    f.state.answer = { failure: { kind: 'conflict', operation: 'sop_1' } }
    expect(await f.sessions.create(returning)).toEqual({ kind: 'created' })
  })
})

describe('where the work of a session stands, read along its line', () => {
  const at = { tenant: TENANT, session: 'ses_master' }

  it('is read in the session that goes on, and names the work', async () => {
    const f = fixture()
    f.state.lines['ses_master'] = goesOn('running', { run: { kind: 'active', run: 'run-2' } })
    expect(await f.sessions.standing(at)).toEqual({
      kind: 'read',
      value: {
        line: 'ses_master',
        usable: true,
        quiet: false,
        run: 'run-2',
        adopted: { name: 'coding', version: expect.any(String) },
      },
    })
  })

  it('is no session only when Session says so; one not created yet cannot be read now', async () => {
    const f = fixture()
    expect(await f.sessions.standing(at)).toEqual({ kind: 'read', value: null })
    for (const line of [ON_THE_WAY, { kind: 'unavailable' }]) {
      f.state.lines['ses_master'] = line
      expect(await f.sessions.standing(at)).toEqual({ kind: 'unavailable' })
    }
  })
})
