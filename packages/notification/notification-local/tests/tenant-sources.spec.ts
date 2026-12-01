// @module-tag slow
// Opens a real SQLite storage with its worker threads.
import { Context } from '@deepseek-ai/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  notificationCatalogKey,
  notificationDemandKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { createNotificationLocalPlugin } from '@omne-harness/notification-local/cordis'
import { StorageService } from '@omne-harness/sql-contract/cordis'
import type { SqlStorage } from '@omne-harness/sql-contract'
import type { SourceDeclaration, TenantId } from '@omne-harness/notification-contract'
import { builds, createStoreOptions, openApplication, owner, T1, T2 } from './fixture.ts'
import { openSqlWorld } from './storage/world.ts'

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

const renamed: SourceDeclaration = { ...builds, label: 'Builds of the tenant' }

let world: Awaited<ReturnType<typeof openSqlWorld>>
let ctx: Context
let local: ReturnType<Context['plugin']>

beforeEach(async () => {
  world = await openSqlWorld()
  ctx = new Context()
  await ctx.plugin(DynamisService)
  const fixture = await openApplication({ world, channel: null })
  await fixture.application.close()
  const { storage: _storage, ...sql } = createStoreOptions(world, [T1, T2])
  const { registry: _registry, ...configured } = fixture.local
  const scopeOf = (tenant: TenantId) => ['tenant', tenant]
  await ctx.plugin(FixtureStorage, world.storage).await()
  local = ctx.plugin(createNotificationLocalPlugin(), { ...configured, sql, scopeOf })
  await local.await()
})

afterEach(async () => {
  await local.dispose()
  await world.close()
})

const sources = () => ctx.get(notificationSourcesKey)!

it('reads a source put for one tenant in that tenant only, until it is taken back', async () => {
  const withdraw = sources().registerFor(T1, builds)
  expect(sources().lookup(builds.name, T1)).toEqual({ kind: 'registered', declaration: builds })
  expect(sources().lookup(builds.name, T2)).toEqual({ kind: 'absent' })
  const listed = await ctx.get(notificationCatalogKey)!.sources(owner(T1))
  if (listed.kind !== 'done') throw new Error(`catalog answered ${listed.kind}`)
  expect(listed.value.filter(each => each.name === builds.name).map(each => each.label)).toEqual([
    builds.label,
  ])
  withdraw()
  expect(sources().lookup(builds.name, T1)).toEqual({ kind: 'absent' })
})

it('replaces the source of a tenant put again under the same name', () => {
  sources().registerFor(T1, builds)
  const withdraw = sources().registerFor(T1, renamed)
  expect(sources().lookup(builds.name, T1)).toEqual({ kind: 'registered', declaration: renamed })
  withdraw()
  expect(sources().lookup(builds.name, T1)).toEqual({ kind: 'absent' })
})

it('leaves the locked source of the deployment in place over a tenant one', async () => {
  const contributor = ctx.inject([notificationSourcesKey], child => {
    child.notificationSources.register(builds)
  })
  await contributor.await()
  sources().registerFor(T1, renamed)
  expect(sources().lookup(builds.name, T1)).toEqual({ kind: 'registered', declaration: builds })
  await contributor.dispose()
})

it('binds the demand on a source: nobody subscribes, so nothing is wanted, and at the source once its declaration is read', async () => {
  const types = builds.types.map(each => each.name)
  const demand = ctx.get(notificationDemandKey)!
  expect(await demand.wanted(T1, builds.name, types)).toEqual({ wanted: [], changesAt: null })
  sources().registerFor(T1, builds)
  expect(await demand.wanted(T1, builds.name, types)).toEqual({
    wanted: [],
    sourceSide: [],
    changesAt: null,
  })
})
