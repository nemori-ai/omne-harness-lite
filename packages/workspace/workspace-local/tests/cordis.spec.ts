// @module-tag slow
// Opens a real SQLite storage with its worker threads and registers a real directory.
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { StorageService } from '@omne-harness/sql-contract/cordis'
import { operationId } from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceContentsKey,
  workspaceConventionsKey,
  workspaceGovernanceKey,
  workspaceInstancesKey,
  workspaceSourcesKey,
  workspaceTypesKey,
  workspaceTypesPlugin,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { DirectoryType, localSourceFiles } from '@omne-harness/workspace-filesystem'
import { createWorkspaceLocalPlugin } from '@omne-harness/workspace-local/cordis'
import { fakeAccess, fakeAuthority } from '@omne-harness/workspace/testing'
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

const KEYS = [
  workspaceGovernanceKey,
  workspaceInstancesKey,
  workspaceCatalogKey,
  workspaceSourcesKey,
  workspaceContentsKey,
  workspaceConventionsKey,
]
const sources = {
  files: localSourceFiles,
  digests: { file: () => 'f', package: () => 'p' },
}
const absent = async () => ({ kind: 'absent' }) as const
const looked: string[] = []
const started = Promise.withResolvers<void>()
const slow = Promise.withResolvers<void>()
const contents = {
  list: absent,
  look: async ({ root, path }: { root: string; path: string }) => {
    looked.push(`${root}:${path}`)
    return absent()
  },
  stat: absent,
  spelled: absent,
  seek: absent,
  read: absent,
  find: absent,
  overwrittenSince: absent,
  readOverwritten: absent,
  write: async () => {
    started.resolve()
    await slow.promise
    return { kind: 'written', version: null, overwritten: null, leftover: null } as const
  },
}
const clock = { now: 0 }
const writing = {
  contents,
  merger: { mergeFile: async () => ({ kind: 'not-lines' as const }) },
  clock: { now: () => clock.now, after: () => () => undefined },
  parts: { heldBytes: 1, keepMs: 1 },
  keepChangesMs: async () => 1,
  diagnose: () => undefined,
  conventions: {
    interpretations: { presentFor: () => ({ kind: 'none' }) as const, all: () => new Map() },
    stock: {
      list: async () => ({ kind: 'read', stocked: [] }) as const,
      install: async () => ({ kind: 'unknown' }) as const,
      installed: async () => null,
    },
  },
}
const ALICE = fakeAccess(1)

function project(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'workspace-local-'))), 'blog')
  mkdirSync(root)
  writeFileSync(join(root, 'README.md'), '# blog\n')
  return root
}

it('starts when the storage is there, binds every face, and reads the types on the point at each call', async () => {
  const world = await openSqlWorld()
  const ctx = new Context()
  try {
    await ctx.plugin(DynamisService)
    const point = await ctx.plugin(workspaceTypesPlugin)
    const local = ctx.plugin(createWorkspaceLocalPlugin(), {
      sql: { bind: world.bind },
      authority: fakeAuthority(),
      node: 'node-1',
      sources,
      ...writing,
    })
    for (const key of KEYS) expect(ctx.get(key)).toBeUndefined()
    await ctx.plugin(FixtureStorage, world.storage).await()
    await local.await()
    for (const key of KEYS) expect(ctx.get(key)).toBeDefined()

    const governance = ctx.get(workspaceGovernanceKey)!
    const address = project()
    const input = { operation: operationId('r1')!, address }
    expect(await governance.register(ALICE, input)).toEqual({
      kind: 'not-performed',
      reason: 'type-unknown',
    })

    const contributor = ctx.inject([workspaceTypesKey], child => {
      child.workspaceTypes.contribute(new DirectoryType())
    })
    await contributor.await()
    const made = await governance.register(ALICE, input)
    expect(made).toMatchObject({ kind: 'done', changed: true, value: { type: 'directory' } })
    if (made.kind !== 'done') return
    expect(await ctx.get(workspaceInstancesKey)!.verify(ALICE, made.value)).toMatchObject({
      kind: 'attachable',
      directory: address,
      attachment: { basis: 'unpinned' },
    })
    expect(readdirSync(address)).toEqual(['README.md'])
    const files = ctx.get(workspaceContentsKey)!
    expect(await files.look(ALICE, { ...made.value, path: 'README.md' })).toEqual(await absent())
    expect(await files.look(fakeAccess(2), { ...made.value, path: 'README.md' })).toEqual({
      kind: 'not-permitted',
    })
    expect(looked).toEqual([`${address}:README.md`])

    clock.now = 1
    const name = { id: 'w-1', atMs: 1 }
    const making = { kind: 'make-directory' } as const
    const writtenLast = files.write(ALICE, { ...made.value, path: 'docs' }, name, making)
    await started.promise

    await contributor.dispose()
    expect(await ctx.get(workspaceInstancesKey)!.verify(ALICE, made.value)).toEqual({
      kind: 'unavailable',
      diagnostic: 'type-not-contributed',
    })
    expect(await ctx.get(workspaceCatalogKey)!.list(ALICE)).toMatchObject({
      kind: 'read',
      value: [{ type: 'directory', standing: 'owner' }],
    })
    await ctx
      .inject([workspaceTypesKey], child => {
        child.workspaceTypes.contribute(new DirectoryType())
      })
      .await()
    await point.dispose()
    expect(await ctx.get(workspaceInstancesKey)!.verify(ALICE, made.value)).toEqual({
      kind: 'unavailable',
      diagnostic: 'type-not-contributed',
    })

    let isGone = false
    const gone = local.dispose().then(() => (isGone = true))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(isGone).toBe(false)
    slow.resolve()
    expect(await writtenLast).toMatchObject({ kind: 'written' })
    await gone
    for (const key of KEYS) expect(ctx.get(key)).toBeUndefined()
  } finally {
    await world.close()
  }
})

it('refuses an empty node name', async () => {
  const world = await openSqlWorld()
  const ctx = new Context()
  try {
    await ctx.plugin(DynamisService)
    await ctx.plugin(FixtureStorage, world.storage).await()
    const local = ctx.plugin(createWorkspaceLocalPlugin(), {
      sql: { bind: world.bind },
      authority: fakeAuthority(),
      node: '',
      sources,
      ...writing,
    })
    await expect(local.await()).rejects.toThrow(/node name/)
  } finally {
    await world.close()
  }
})
