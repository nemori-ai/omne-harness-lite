import { globSync } from 'node:fs'
import { appendFile, cp, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { decodeCompactionTaskId } from '@omne-harness/agent-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import {
  compactionRequestDigest,
  compactionSqlCatalog,
  createCompactionSqlStore,
  createContextCompaction,
} from '@omne-harness/context-compaction'
import { succeed } from '@omne-harness/operation-result'
import { tenantCodec, tenantEquals } from '@omne-harness/legal-identity'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { access, adoption, operation, ref, request, ok, tenant } from './request-fixture.ts'
import { sqliteConfig } from './sqlite-config.ts'
import { readFrozen } from './frozen-inputs.ts'

/** More than one chunk of stored content. */
const LARGE_STATE = JSON.stringify({ kept: 'summary '.repeat(20_000) })

async function open(
  root: string,
  adapt: (storage: SqlStorage) => SqlStorage = storage => storage,
  initialState?: string,
  release: Release = { compactionSqlCatalog, createCompactionSqlStore },
) {
  const created = await createSqliteStorage({
    config: sqliteConfig(join(root, 'storage')),
    materials: release.compactionSqlCatalog(),
    closeLeases: { admit: () => ({}), release: () => undefined },
  })
  if (created.kind !== 'created') throw new Error(JSON.stringify(created))
  const store = ok(await release.createCompactionSqlStore(adapt(created.storage)))
  const provider = createContextCompaction({
    authority: ref.authority,
    adoption,
    store,
    input: readFrozen,
    authorize: async () => succeed(undefined),
    custody: async () => succeed(undefined),
    executor: {
      ...(initialState === undefined ? {} : { initialState }),
      advance: async () =>
        succeed({ phase: 'pending', knowledge: 'accepted', physical: 'pending' }),
      cancel: async () => succeed('settled'),
    },
  })
  return { ...created, ...provider, store }
}

it('recovers admission and early cancellation from SQLite after all live objects are rebuilt', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-sql-')))
  let current = await open(root)
  try {
    const input = request()
    const states = await Promise.all(
      Array.from({ length: 6 }, () => current.service.admit({ ...access, request: input })),
    )
    expect(states.every(state => 'ok' in state && state.ok.revision === '1')).toBe(true)
    const sealed = {
      ...input.ref,
      task: ok((await import('@omne-harness/agent-contract')).decodeCompactionTaskId('early')),
    }
    ok(await current.service.cancel({ ...access, ref: sealed, operation }))
    await current.control.close({ initiator: 'disposal' })
    current = await open(root)
    const recovered = ok(await current.store.read(input.ref))
    expect(recovered?.request).toEqual(input)
    if (recovered === null) throw new Error('lost task')
    expect(tenantEquals(recovered.state.ref.tenant, tenant)).toBe(true)
    expect(ok(await current.service.inspect({ ...access, ref: sealed }))).toMatchObject({
      kind: 'found',
      state: { phase: 'terminal', outcome: { kind: 'cancelled' } },
    })
    const listed = ok(
      await current.store.pending({ authority: ref.authority, after: null, limit: 10 }),
    )
    expect(listed.refs).toEqual([input.ref])
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it.each(['applied', 'not-applied'] as const)(
  'does not publish a partial record when a chunk commit is unknown (%s)',
  async effect => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-chunk-unknown-')))
    let hidden: string | null = null
    let current = await open(
      root,
      storage => ({
        database: storage.database,
        registerCombination: input => storage.registerCombination(input),
        read: (input, options) => storage.read(input, options),
        async commit(input, options) {
          const facts = input.commands[0]?.facts
          if (hidden === null && facts?.kind === 'content' && facts.part === 1) {
            hidden = input.identity.operationKey
            if (effect === 'applied')
              expect((await storage.commit(input, options)).kind).toBe('committed')
            return { kind: 'unknown', identity: input.identity, diagnostic: 'lost chunk response' }
          }
          return storage.commit(input, options)
        },
        query: identity =>
          identity.operationKey === hidden
            ? Promise.resolve({
                kind: 'unknown',
                identity,
                diagnostic: 'chunk response still unavailable',
              })
            : storage.query(identity),
      }),
      LARGE_STATE,
    )
    try {
      const input = request()
      expect(await current.service.admit({ ...access, request: input })).toMatchObject({
        failure: { kind: 'commit-unknown', ref: input.ref },
      })
      expect(hidden).not.toBeNull()
      expect(ok(await current.store.read(input.ref))).toBeNull()
      expect(
        ok(await current.store.pending({ authority: ref.authority, after: null, limit: 10 })).refs,
      ).toEqual([])
      await current.control.close({ initiator: 'disposal' })
      current = await open(root, undefined, LARGE_STATE)
      expect(ok(await current.service.admit({ ...access, request: input })).revision).toBe('1')
      expect(ok(await current.store.read(input.ref))).toMatchObject({
        request: input,
        execution: LARGE_STATE,
      })
    } finally {
      await current.control.close({ initiator: 'disposal' })
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000,
)

it('keeps the executor checkpoint across cancellation and a cold restart', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-checkpoint-')))
  let current = await open(root)
  try {
    const input = request()
    ok(await current.service.admit({ ...access, request: input }))
    const checkpoint = JSON.stringify({ phase: 'admitting', call: 'mcall_summary_1', attempt: 1 })
    ok(
      await current.store.change(input.ref, record => {
        if (record === null) throw new Error('lost task')
        return succeed({
          record: {
            ...record,
            execution: checkpoint,
            state: { ...record.state, revision: String(BigInt(record.state.revision) + 1n) },
          },
          value: undefined,
        })
      }),
    )
    ok(await current.service.cancel({ ...access, ref: input.ref, operation }))
    await current.control.close({ initiator: 'disposal' })
    current = await open(root)
    const recovered = ok(await current.store.read(input.ref))
    expect(recovered).toMatchObject({
      execution: checkpoint,
      state: { phase: 'terminal', outcome: { kind: 'cancelled' }, physical: 'unknown' },
    })
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('retains handed-off cancellation in the physical recovery index until settlement', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-sql-')))
  const current = await open(root)
  try {
    const input = request()
    ok(await current.service.admit({ ...access, request: input }))
    const cancelled = ok(await current.service.cancel({ ...access, ref: input.ref, operation }))
    if (cancelled.phase !== 'terminal') throw new Error('no result')
    ok(
      await current.service.acknowledge({
        ...access,
        ref: input.ref,
        operation,
        result: cancelled.result,
        handoff: {
          kind: 'retained',
          consumer: request().consumer,
          custody: cancelled.result.evidence,
        },
      }),
    )
    expect(
      ok(await current.store.pending({ authority: ref.authority, after: null, limit: 10 })).refs,
    ).toEqual([input.ref])
    expect(ok(await current.reconcile(input.ref))).toMatchObject({
      phase: 'handed-off',
      physical: 'settled',
    })
    expect(
      ok(await current.store.pending({ authority: ref.authority, after: null, limit: 10 })).refs,
    ).toEqual([])
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('keeps the reference of its input and never the history, and restores a state larger than one SQL command', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-large-state-')))
  let current = await open(root)
  try {
    const input = request()
    ok(await current.service.admit({ ...access, request: input }))
    const held = ok(await current.store.read(input.ref))
    expect(held?.request?.input).toEqual(input.input)
    expect(Buffer.byteLength(JSON.stringify(held))).toBeLessThan(4096)
    const checkpoint = JSON.stringify({ fixed: 'summary '.repeat(200_000), attempt: 1 })
    ok(
      await current.store.change(input.ref, record => {
        if (record === null) throw new Error('lost task')
        return succeed({
          record: {
            ...record,
            execution: checkpoint,
            state: { ...record.state, revision: String(BigInt(record.state.revision) + 1n) },
          },
          value: undefined,
        })
      }),
    )
    ok(await current.service.cancel({ ...access, ref: input.ref, operation }))
    await current.control.close({ initiator: 'disposal' })
    current = await open(root)
    expect(ok(await current.store.read(input.ref))).toMatchObject({
      request: input,
      execution: checkpoint,
      state: { phase: 'terminal', outcome: { kind: 'cancelled' } },
    })
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('reads and writes a task on the share of its tenant, and sweeps pending tasks on the share of the domain', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-share-')))
  const shares: (string | undefined)[] = []
  const recording = (storage: SqlStorage): SqlStorage => ({
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    query: identity => storage.query(identity),
    read(input, options) {
      shares.push(options?.share)
      return storage.read(input, options)
    },
    commit(input, options) {
      shares.push(options?.share)
      return storage.commit(input, options)
    },
  })
  const current = await open(root, recording)
  try {
    const input = request()
    ok(await current.service.admit({ ...access, request: input }))
    ok(await current.store.read(input.ref))
    const encoded = tenantCodec.encode(tenant)
    if (!encoded.ok) throw new Error('fixture tenant')
    expect(shares.length).toBeGreaterThan(2)
    expect(new Set(shares)).toEqual(new Set([encoded.value]))
    shares.length = 0
    ok(await current.store.pending({ authority: ref.authority, after: null, limit: 10 }))
    expect(shares).toEqual([undefined])
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

function dropCompactionRows(storageRoot: string): void {
  const [file] = globSync('domains/*.sqlite', { cwd: storageRoot })
  if (file === undefined) throw new Error('no domain file')
  const database = new DatabaseSync(join(storageRoot, file))
  database.exec('DELETE FROM cc_content; DELETE FROM cc_task')
  database.close()
}

type Release = Pick<
  typeof import('@omne-harness/context-compaction'),
  'compactionSqlCatalog' | 'createCompactionSqlStore'
>

/** This build with other bytes in the module that writes: another combination, as every release that changes one has. */
async function anotherRelease(): Promise<Release & AsyncDisposable> {
  const beside = await mkdtemp(fileURLToPath(new URL('../.release-', import.meta.url)))
  await cp(new URL('../src/', import.meta.url), beside, { recursive: true })
  await appendFile(join(beside, 'worker/tasks.ts'), '\n// another release\n')
  const built = (await import(pathToFileURL(join(beside, 'index.ts')).href)) as Release
  return {
    compactionSqlCatalog: built.compactionSqlCatalog,
    createCompactionSqlStore: built.createCompactionSqlStore,
    [Symbol.asyncDispose]: () => rm(beside, { recursive: true, force: true }),
  }
}

it.each([
  ['another task that shares content with it', 'kept', 'later'],
  ['the same task, dropped by a migration', 'dropped', ref.task],
] as const)('after an upgrade admits %s', async (_, rows, task) => {
  await using earlier = await anotherRelease()
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-upgrade-')))
  let current = await open(root, undefined, undefined, earlier)
  try {
    ok(await current.service.admit({ ...access, request: request() }))
    await current.control.close({ initiator: 'disposal' })
    if (rows === 'dropped') dropCompactionRows(join(root, 'storage'))
    current = await open(root)
    const input = request()
    const named = { ...input, ref: { ...input.ref, task: ok(decodeCompactionTaskId(task)) } }
    const asked = { ...named, ref: { ...named.ref, requestDigest: compactionRequestDigest(named) } }
    expect(ok(await current.service.admit({ ...access, request: asked })).revision).toBe('1')
    expect(ok(await current.store.read(asked.ref))?.request).toEqual(asked)
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
})

const REFUSALS = [
  [{ kind: 'identity_conflict' }, { kind: 'conflict' }],
  [
    { kind: 'rejected_before_accept', reason: 'command_limit' },
    { kind: 'invalid', reason: 'command_limit' },
  ],
  [
    {
      kind: 'rejected_before_accept',
      reason: 'domain_quarantined',
      diagnostic: 'domain_quarantined: broken until a restart',
    },
    { kind: 'invalid', reason: 'domain_quarantined: broken until a restart' },
  ],
  [{ kind: 'rejected_before_accept', reason: 'queue_full' }, { kind: 'unavailable' }],
] as const

it.each(
  REFUSALS.flatMap(([refused, failure]) =>
    (['content', 'change'] as const).map(write => ({ write, refused, failure })),
  ),
)('answers $failure.kind when the $write is refused with $refused', async item => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-refused-')))
  const current = await open(root, storage => ({
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    read: (input, options) => storage.read(input, options),
    query: identity => storage.query(identity),
    commit: (input, options) =>
      input.identity.operation === `context.compaction.${item.write}`
        ? Promise.resolve({ ...item.refused, identity: input.identity } as never)
        : storage.commit(input, options),
  }))
  try {
    const answered = await current.service.admit({ ...access, request: request() })
    expect(answered).toMatchObject({ failure: item.failure })
  } finally {
    await current.control.close({ initiator: 'disposal' })
    await rm(root, { recursive: true, force: true })
  }
})
