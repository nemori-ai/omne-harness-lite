import { describe, expect, it } from 'vitest'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import {
  DEFINITION,
  DRB,
  DRB_ATTACHED,
  DRB_BASIS,
  DRB_DIRECTORY,
  DRB_SELECTED,
  WORKSPACE,
  WORKSPACE_ATTACHED,
  WORKSPACE_ATTACHMENT,
  WORKSPACE_BASIS,
  WORKSPACE_INSTANCE,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })

const ALICE = fixtureLogin('a')
const TO_DRB = { kind: 'drb', drb: DRB } as const
const TO_WORKSPACE = {
  kind: 'workspace',
  workspace: WORKSPACE,
  instance: WORKSPACE_INSTANCE,
} as const
const parsed = workspaceCodec.parse(WORKSPACE)
if (!parsed.ok) throw new Error('fixture workspace did not parse')
const WORKSPACE_ID = parsed.value
const NONE_BASIS = {
  owner: 'session-access',
  record: 'select-resource/none',
  revision: '1',
  digest: '0'.repeat(64),
}
const BY_PERSON = { who: 'person', session: 'this' }
const DRB_DECLARED = {
  kind: 'workspace',
  value: null,
  workspaceAttachment: null,
  drb: DRB_SELECTED,
  attached: DRB_ATTACHED,
  by: BY_PERSON,
  basis: DRB_BASIS,
}

const create = (world: World, more: Record<string, unknown> = {}) =>
  ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
    ...more,
  })

async function created(world: World): Promise<SessionId> {
  const answer = await create(world)
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

type Resource = typeof TO_DRB | typeof TO_WORKSPACE | null
const select = (world: World, session: string, resource: Resource, controlId = 'control-1') =>
  ops(world)['select-resource'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    controlId,
    resource,
  })

const calls = (world: World, method: string) =>
  world.session.controls.calls().filter(call => call.method === method)
const declarations = (world: World) => calls(world, 'change').map(call => call.input)
const asked = (world: World) => world.drbs.calls().map(({ tenant, drb }) => [tenant, drb])

describe('select-resource of a DRB', () => {
  it('a DRB its owner confirms is committed with the identity and the basis the owner gave', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await select(world, session, TO_DRB)).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', directory: DRB_DIRECTORY },
    })
    expect(asked(world)).toEqual([[ALICE.tenant, DRB]])
    expect(world.workspaces.calls()).toEqual([])
    expect(declarations(world)).toEqual([DRB_DECLARED])
  })

  it('a DRB with no directory among its members answers no directory', async () => {
    const world = createWorld()
    const session = await created(world)
    world.drbs.answer({
      kind: 'selectable',
      selected: DRB_SELECTED,
      attached: [],
      basis: DRB_BASIS,
      directory: null,
    })
    expect(await select(world, session, TO_DRB)).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', directory: null },
    })
  })

  it.each(['not-permitted', 'not-in-use'] as const)(
    'a DRB its owner refuses (%s) is invalid with the reason and the selection stays',
    async reason => {
      const world = createWorld()
      const session = await created(world)
      expect((await select(world, session, TO_WORKSPACE)).outcome).toBe('succeeded')
      world.drbs.answer({ kind: 'refused', reason })
      expect(await select(world, session, TO_DRB, 'control-2')).toEqual({
        outcome: 'invalid',
        body: { reason },
      })
      expect(declarations(world)).toHaveLength(1)
    },
  )

  it.each([
    ['DRB cannot answer', (world: World) => world.drbs.answer({ kind: 'unavailable' })],
    ['DRB throws', (world: World) => world.drbs.answer('throw')],
    ['the DRB port is not there', (world: World) => world.remove('drbTargets')],
  ])('%s: an unavailable basis and nothing is committed', async (_name, arrange) => {
    const world = createWorld()
    const session = await created(world)
    arrange(world)
    expect(await select(world, session, TO_DRB)).toEqual({ outcome: 'basis-unavailable' })
    expect(declarations(world)).toEqual([])
  })

  it('moves from a workspace to a DRB, from a DRB to none, and from a DRB back to a workspace', async () => {
    const world = createWorld()
    const session = await created(world)
    const steps: Resource[] = [TO_WORKSPACE, TO_DRB, null, TO_DRB, TO_WORKSPACE]
    for (const [index, resource] of steps.entries())
      expect((await select(world, session, resource, `control-${index}`)).outcome).toBe('succeeded')
    const workspace = {
      kind: 'workspace',
      value: WORKSPACE_ID,
      workspaceAttachment: WORKSPACE_ATTACHMENT,
      attached: [WORKSPACE_ATTACHED],
      by: BY_PERSON,
      basis: WORKSPACE_BASIS,
    }
    const none = {
      kind: 'workspace',
      value: null,
      workspaceAttachment: null,
      attached: [],
      by: BY_PERSON,
      basis: NONE_BASIS,
    }
    expect(declarations(world)).toEqual([workspace, DRB_DECLARED, none, DRB_DECLARED, workspace])
  })
})

describe('read-resource-selection of a DRB', () => {
  const read = (world: World, session: string) =>
    ops(world)['read-resource-selection'](as(loginIdentity(ALICE)), {
      tenant: ALICE.tenant,
      session,
    })
  const selection = { kind: 'drb', ...DRB_SELECTED } as const

  it('answers the DRB, its first root as the directory, and its roots in order', async () => {
    const world = createWorld()
    const session = await created(world)
    const roots = [
      { member: 'repo', directory: DRB_DIRECTORY },
      { member: 'notes', directory: '/srv/drb/notes' },
    ]
    const directory = { state: 'drb', directory: DRB_DIRECTORY, roots, reason: null } as const
    const [repo, notes] = DRB_ATTACHED
    const attached = [
      { workspace: repo!, standing: { state: 'usable', directory: DRB_DIRECTORY } },
      {
        workspace: { ...notes!, subdirectory: 'drafts', unread: true },
        standing: { state: 'unread', reason: 'no-answer' },
      },
    ] as const
    world.holdSelection({ kind: 'read', selection, directory, attached, revision: '4' })
    expect(await read(world, session)).toEqual({
      outcome: 'succeeded',
      body: {
        resource: TO_DRB,
        state: 'drb',
        directory: DRB_DIRECTORY,
        roots,
        reason: null,
        attached: [
          {
            ...repo,
            subdirectory: null,
            state: 'usable',
            directory: DRB_DIRECTORY,
            reason: null,
          },
          {
            ...notes,
            subdirectory: 'drafts',
            state: 'unread',
            directory: null,
            reason: 'no-answer',
          },
        ],
        revision: '4',
      },
    })
  })

  it('answers a DRB whose main workspace cannot be used without a directory, with why, and the directories of the others', async () => {
    const world = createWorld()
    const session = await created(world)
    const roots = [{ member: 'notes', directory: '/srv/drb/notes' }]
    const directory = { state: 'drb', directory: null, roots, reason: 'not checked out' } as const
    world.holdSelection({ kind: 'read', selection, directory, attached: [], revision: '4' })
    expect(await read(world, session)).toMatchObject({
      outcome: 'succeeded',
      body: { state: 'drb', directory: null, roots, reason: 'not checked out' },
    })
  })

  it('answers a DRB whose directory cannot be told now as that DRB without a directory, with why, and the workspaces in it', async () => {
    const world = createWorld()
    const session = await created(world)
    const directory = { state: 'unread', reason: 'no-answer' } as const
    const attached = [
      { workspace: DRB_ATTACHED[0]!, standing: { state: 'usable', directory: DRB_DIRECTORY } },
    ] as const
    const silent = [{ member: 'outline/doc', name: '提纲' }]
    world.holdSelection({ kind: 'read', selection, directory, attached, silent, revision: '4' })
    expect(await read(world, session)).toMatchObject({
      outcome: 'succeeded',
      body: {
        resource: TO_DRB,
        state: 'drb',
        directory: null,
        roots: [],
        reason: 'no-answer',
        attached: [{ state: 'usable', directory: DRB_DIRECTORY }],
        silent,
      },
    })
  })

  it('answers a DRB that cannot be used with the reason', async () => {
    const world = createWorld()
    const session = await created(world)
    const directory = { state: 'unusable', reason: 'released' } as const
    world.holdSelection({ kind: 'read', selection, directory, attached: [], revision: '5' })
    expect(await read(world, session)).toEqual({
      outcome: 'succeeded',
      body: {
        resource: TO_DRB,
        state: 'unusable',
        directory: null,
        roots: [],
        reason: 'released',
        attached: [],
        revision: '5',
      },
    })
  })
})

describe('create-session with a DRB', () => {
  const resourceOf = (world: World) => {
    const input = calls(world, 'create')[0]?.input as
      | Readonly<Record<'workspace' | 'workspaceAttachment' | 'drb' | 'attached', unknown>>
      | undefined
    if (input === undefined) return undefined
    const { workspace, workspaceAttachment: attachment, drb, attached } = input
    return { workspace, attachment, drb, attached }
  }

  it('a DRB its owner confirms is created with the identity the owner gave and no workspace', async () => {
    const world = createWorld()
    expect((await create(world, { resource: TO_DRB })).outcome).toBe('succeeded')
    expect(resourceOf(world)).toEqual({
      workspace: null,
      attachment: null,
      drb: DRB_SELECTED,
      attached: DRB_ATTACHED,
    })
    expect(asked(world)).toEqual([[ALICE.tenant, DRB]])
    expect(world.workspaces.calls()).toEqual([])
  })

  it.each(['not-permitted', 'not-in-use'] as const)(
    'a refused DRB (%s) fails the creation: no session without it',
    async reason => {
      const world = createWorld()
      world.drbs.answer({ kind: 'refused', reason })
      expect(await create(world, { resource: TO_DRB })).toEqual({
        outcome: 'invalid',
        body: { resource: { reason } },
      })
      expect(calls(world, 'create')).toEqual([])
    },
  )

  it.each([
    ['DRB cannot answer', (world: World) => world.drbs.answer({ kind: 'unavailable' })],
    ['the DRB port is not there', (world: World) => world.remove('drbTargets')],
  ])('%s: an unavailable basis and no session', async (_name, arrange) => {
    const world = createWorld()
    arrange(world)
    expect(await create(world, { resource: TO_DRB })).toEqual({ outcome: 'basis-unavailable' })
    expect(calls(world, 'create')).toEqual([])
  })
})
