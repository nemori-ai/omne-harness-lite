// @module-tag slow
// Opens a real SQLite storage with its worker threads.
import { Context } from '@deepseek-ai/cordis'
import { directoryKind, fakePorts } from '@omne-harness/drb/testing'
import type { Actor, Asker, DrbId, Instant, TenantId } from '@omne-harness/drb-contract'
import {
  drbChangesKey,
  drbKey,
  drbPortsKey,
  drbResourcesKey,
  type DrbChangesService,
  type DrbPortsService,
  type DrbResourcesService,
  type DrbService,
} from '@omne-harness/drb-cordis-contract/cordis'
import { createDrbLocalPlugin, type DrbLocalConfiguration } from '@omne-harness/drb-local/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { StorageService } from '@omne-harness/sql-contract/cordis'
import { expect, it } from 'vitest'
import { openSqlWorld, type SqlWorld } from './storage/world.ts'

class FixtureStorage extends StorageService {
  readonly registerCombination: SqlStorage['registerCombination']
  readonly commit: SqlStorage['commit']
  readonly query: SqlStorage['query']
  readonly read: SqlStorage['read']
  readonly database: SqlStorage['database']
  constructor(ctx: Context, storage: SqlStorage) {
    super(ctx)
    this.database = storage.database
    this.registerCombination = storage.registerCombination
    this.commit = storage.commit
    this.query = storage.query
    this.read = storage.read
  }
}

const T1 = 'tenant-1' as TenantId
const ASKER: Asker = { tenant: T1, principal: 'p1' }
const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const KEYS = [drbKey, drbResourcesKey, drbPortsKey, drbChangesKey]
const NOW = '2026-11-30T10:00:00.000Z' as Instant

function configuration(world: SqlWorld): DrbLocalConfiguration {
  let minted = 0
  return {
    sql: { bind: world.bind },
    scopeOf: tenant => ['tenant', tenant],
    clock: { now: () => NOW },
    mint: () => {
      minted += 1
      return `drb_${String(minted).padStart(8, '0')}` as DrbId
    },
    kindTimeoutMs: 1000,
  }
}

async function started() {
  const world = await openSqlWorld()
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  const local = ctx.plugin(createDrbLocalPlugin(), configuration(world))
  return { world, ctx, local }
}

/** A plugin that registers resource kinds, as the domain that owns a kind does. */
const registering = (
  ctx: Context,
  kinds: Readonly<Record<string, ReturnType<typeof directoryKind>>>,
) =>
  ctx.inject([drbResourcesKey], child => {
    const resources = child.get(drbResourcesKey) as DrbResourcesService
    for (const [name, kind] of Object.entries(kinds)) resources.register(name, kind)
  })

const member = (kind: string, identity: string) => ({
  ref: { kind, identity },
  role: { name: identity, purpose: '' },
})

it('starts when the storage is there, binds its four services, tells each commit, and withdraws them when unloaded', async () => {
  const { world, ctx, local } = await started()
  try {
    for (const key of KEYS) expect(ctx.get(key)).toBeUndefined()
    await ctx.plugin(FixtureStorage, world.storage).await()
    await local.await()
    for (const key of KEYS) expect(ctx.get(key)).toBeDefined()
    await registering(ctx, { workspace: directoryKind() }).await()

    const heard: (readonly [TenantId, ...(string | undefined)[]])[] = []
    const changes = ctx.get(drbChangesKey) as DrbChangesService
    changes.subscribe((...told) => void heard.push(told))
    const drb = ctx.get(drbKey) as DrbService
    const made = await drb.manage.create(ASKER, AGENT, {
      title: 'Spring',
      purpose: 'the campaign',
      scope: '',
      members: [member('workspace', '/materials')],
      request: 'r1',
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    expect(heard).toEqual([[T1, 'create', undefined]])
    const shown = await drb.manage.show(ASKER, made.value.drb.id)
    if (shown.kind !== 'done') throw new Error(JSON.stringify(shown))
    expect(shown.value.drb).toEqual(made.value.drb)
    expect(shown.value.members?.map(each => each.availability)).toEqual([{ state: 'ready' }])
    expect(heard).toHaveLength(1)
    const { id, definition } = made.value.drb
    const renamed = await drb.manage.adjust(ASKER, AGENT, id, definition.revision, { title: 'New' })
    expect(renamed.kind).toBe('done')
    expect(heard.at(-1), 'which DRB may hold other members now').toEqual([T1, 'adjust', id])

    await local.dispose()
    for (const key of KEYS) expect(ctx.get(key)).toBeUndefined()
    expect(await drb.manage.show(ASKER, made.value.drb.id)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB provider is stopping',
    })
  } finally {
    await world.close()
  }
})

it('a kind another scope registered is not there once that scope unloads: its member answers that there is no such kind', async () => {
  const { world, ctx, local } = await started()
  try {
    await ctx.plugin(FixtureStorage, world.storage).await()
    await local.await()
    const board = registering(ctx, { 'notes.board': directoryKind() })
    await board.await()
    const resources = ctx.get(drbResourcesKey) as DrbResourcesService
    expect(resources.lookup('notes.board', T1).kind).toBe('registered')
    const drb = ctx.get(drbKey) as DrbService
    const made = await drb.manage.create(ASKER, AGENT, {
      title: 'Notes',
      purpose: '',
      scope: '',
      members: [member('notes.board', 'b1')],
      request: 'r1',
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))

    await board.dispose()
    expect(resources.lookup('notes.board', T1)).toEqual({ kind: 'absent' })
    const shown = await drb.manage.show(ASKER, made.value.drb.id)
    if (shown.kind !== 'done') throw new Error(JSON.stringify(shown))
    expect(shown.value.members?.map(each => each.availability)).toEqual([
      { state: 'unavailable', reason: 'no resource kind "notes.board" is there now' },
    ])
  } finally {
    await local.dispose()
    await world.close()
  }
})

it('a port answers while the scope that attached it is there; of two adapters the later answers, and the earlier again once the later leaves', async () => {
  const { world, ctx, local } = await started()
  try {
    await ctx.plugin(FixtureStorage, world.storage).await()
    await local.await()
    const ports = ctx.get(drbPortsKey) as DrbPortsService
    const first = fakePorts().ports().programCalls!
    const second = fakePorts().ports().programCalls!
    const attaching = (port: typeof first) =>
      ctx.inject([drbPortsKey], child => {
        ;(child.get(drbPortsKey) as DrbPortsService).attach('programCalls', port)
      })
    expect(ports.current().programCalls).toBeUndefined()
    const one = attaching(first)
    await one.await()
    expect(ports.current().programCalls).toBe(first)
    const two = attaching(second)
    await two.await()
    expect(ports.current().programCalls).toBe(second)
    await two.dispose()
    expect(ports.current().programCalls).toBe(first)
    await one.dispose()
    expect(ports.current()).toEqual({
      consumers: undefined,
      subscriptions: undefined,
      handoffs: undefined,
      schedules: undefined,
      programCalls: undefined,
    })
  } finally {
    await local.dispose()
    await world.close()
  }
})
