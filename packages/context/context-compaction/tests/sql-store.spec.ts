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
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import tasksMigration from '../src/worker/migration.ts'
import contentOfTaskMigration from '../src/worker/migration-content-of-task.ts'
import { access, adoption, operation, ref, request, ok, tenant } from './request-fixture.ts'
import { sqliteConfig } from './sqlite-config.ts'
import { readFrozen } from './frozen-inputs.ts'

type MigrationPort = Parameters<MigrationModule['up']>[0]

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
  database.exec('DELETE FROM cc_task_content; DELETE FROM cc_task')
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

const STOP = { initiator: 'disposal' } as const

/** What the closed store of the tasks holds on disk. */
function rowsOf(root: string) {
  const [file] = globSync('domains/*.sqlite', { cwd: join(root, 'storage') })
  if (file === undefined) throw new Error('no domain file')
  const database = new DatabaseSync(join(root, 'storage', file), { readOnly: true })
  const count = (table: string) =>
    Number(database.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'])
  try {
    const named = database
      .prepare('SELECT record FROM cc_task')
      .all()
      .flatMap(row => {
        const manifest = JSON.parse(String(row['record'])) as { digest: string; parts: number }[]
        const parts = new Map(manifest.map(({ digest, parts }) => [digest, parts]))
        return [...parts.values()]
      })
    return {
      tasks: count('cc_task'),
      content: count('cc_task_content'),
      named: named.reduce((sum, parts) => sum + parts, 0),
      receipts: count('_sql_receipt'),
    }
  } finally {
    database.close()
  }
}

type Opened = Awaited<ReturnType<typeof open>>
/** The next revision of a task, with this as what its executor remembers. */
const remember = (current: Pick<Opened, 'store'>, of: typeof ref, execution: string) =>
  current.store.change(of, record => {
    if (record === null) throw new Error('lost task')
    const revision = String(BigInt(record.state.revision) + 1n)
    return succeed({
      record: { ...record, execution, state: { ...record.state, revision } },
      value: revision,
    })
  })
const large = (what: string) => JSON.stringify({ kept: `${what} `.repeat(20_000) })
const taskNamed = (name: string) => {
  const input = request()
  const named = { ...input, ref: { ...input.ref, task: ok(decodeCompactionTaskId(name)) } }
  return { ...named, ref: { ...named.ref, requestDigest: compactionRequestDigest(named) } }
}

it('keeps of a task what its record names now: earlier contents and the answers of its writes are gone', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-kept-')))
  let current = await open(root)
  try {
    const receipts: number[] = []
    for (const name of ['first', 'second', 'third']) {
      const input = taskNamed(name)
      ok(await current.service.admit({ ...access, request: input }))
      for (const step of ['one', 'two', 'three'])
        ok(await remember(current, input.ref, large(step)))
      const ended = ok(await current.service.cancel({ ...access, ref: input.ref, operation }))
      if (ended.phase !== 'terminal') throw new Error('no result')
      const handoff = {
        kind: 'retained',
        consumer: input.consumer,
        custody: ended.result.evidence,
      } as const
      ok(
        await current.service.acknowledge({
          ...access,
          ref: input.ref,
          operation,
          result: ended.result,
          handoff,
        }),
      )
      ok(await current.reconcile(input.ref))
      await current.control.close(STOP)
      const kept = rowsOf(root)
      expect(kept.content).toBe(kept.named)
      receipts.push(kept.receipts)
      current = await open(root)
      expect(ok(await current.store.read(input.ref))?.execution).toBe(large('three'))
    }
    expect(new Set(receipts)).toEqual(new Set([0]))
  } finally {
    await current.control.close(STOP)
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)

it('reads a content that came back after another took its place, and leaves the same content of another task', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-back-')))
  const current = await open(root)
  try {
    const [one, other] = [taskNamed('one'), taskNamed('other')]
    for (const input of [one, other]) {
      ok(await current.service.admit({ ...access, request: input }))
      ok(await remember(current, input.ref, large('same')))
    }
    ok(await remember(current, one.ref, large('between')))
    expect(ok(await current.store.read(other.ref))?.execution).toBe(large('same'))
    ok(await remember(current, one.ref, large('same')))
    expect(ok(await current.store.read(one.ref))?.execution).toBe(large('same'))
  } finally {
    await current.control.close(STOP)
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('two writers of one task at once: both changes stand one after the other, and nothing the record names is missing', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-race-')))
  let current = await open(root)
  try {
    const input = taskNamed('raced')
    ok(await current.service.admit({ ...access, request: input }))
    const writers = ['a', 'b', 'c'].map(name => remember(current, input.ref, large(name)))
    expect((await Promise.all(writers)).map(ok).sort()).toEqual(['2', '3', '4'])
    const kept = ok(await current.store.read(input.ref))
    expect(['a', 'b', 'c'].map(large)).toContain(kept?.execution)
    await current.control.close(STOP)
    const rows = rowsOf(root)
    expect(rows.content).toBe(rows.named)
    current = await open(root)
  } finally {
    await current.control.close(STOP)
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it('reads the record again when it changed while its contents were read', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-reread-')))
  let between: (() => Promise<unknown>) | null = null
  const current = await open(root, storage => ({
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    commit: (input, options) => storage.commit(input, options),
    query: identity => storage.query(identity),
    async read(input, options) {
      const asksContent = JSON.stringify(input.input).includes('"content"')
      const change = between
      if (asksContent && change !== null) {
        between = null
        await change()
      }
      return storage.read(input, options)
    },
  }))
  try {
    const input = taskNamed('read')
    ok(await current.service.admit({ ...access, request: input }))
    ok(await remember(current, input.ref, large('before')))
    between = () => remember(current, input.ref, large('after'))
    const read = ok(await current.store.read(input.ref))
    expect(read).toMatchObject({ execution: large('after'), state: { revision: '3' } })
  } finally {
    await current.control.close(STOP)
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

it.each([
  ['content', true],
  ['content', false],
  ['change', true],
  ['change', false],
] as const)(
  'a %s whose answer was lost (applied: %s) is found out from the task itself',
  async (write, applied) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'compaction-lost-')))
    let losing = false
    let commits = 0
    const current = await open(root, storage => ({
      database: storage.database,
      registerCombination: input => storage.registerCombination(input),
      read: (input, options) => storage.read(input, options),
      query: identity => storage.query(identity),
      async commit(input, options) {
        if (input.identity.operation === 'context.compaction.change') commits += 1
        if (!losing || input.identity.operation !== `context.compaction.${write}`)
          return storage.commit(input, options)
        losing = false
        if (applied) expect((await storage.commit(input, options)).kind).toBe('committed')
        return { kind: 'unknown', identity: input.identity, diagnostic: 'lost' }
      },
    }))
    try {
      const input = taskNamed('lost')
      ok(await current.service.admit({ ...access, request: input }))
      losing = true
      commits = 0
      expect(ok(await remember(current, input.ref, large('kept')))).toBe('2')
      expect(losing).toBe(false)
      expect(commits).toBe(write === 'change' && !applied ? 2 : 1)
      expect(ok(await current.store.read(input.ref))).toMatchObject({
        execution: large('kept'),
        state: { revision: '2' },
      })
    } finally {
      await current.control.close(STOP)
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000,
)

it('brings along of the contents kept for a tenant those the tasks still name', () => {
  const database = new DatabaseSync(':memory:')
  const port: MigrationPort = {
    execute(sql, parameters) {
      const statement = database.prepare(sql)
      statement.setReturnArrays(true)
      return { rows: statement.all(...(parameters as string[])), changes: 0 } as never
    },
  }
  tasksMigration.up(port)
  const manifest = JSON.stringify([
    { digest: 'long', bytes: 40_000, parts: 2 },
    { digest: 'null', bytes: 4, parts: 1 },
    { digest: 'null', bytes: 4, parts: 1 },
  ])
  const task = database.prepare("INSERT INTO cc_task VALUES (?, 'a', ?, ?, 'd', '1', 1, 'r', ?)")
  task.run('k1', 'mine', 't1', manifest)
  task.run('k2', 'mine', 't2', manifest)
  task.run('k3', 'theirs', 't3', JSON.stringify([{ digest: 'null', bytes: 4, parts: 1 }]))
  const content = database.prepare('INSERT INTO cc_content VALUES (?, ?, ?, ?)')
  for (const row of [
    ['mine', 'long', 0, 'l0'],
    ['mine', 'long', 1, 'l1'],
    ['mine', 'null', 0, 'n'],
    ['mine', 'earlier', 0, 'gone'],
    ['theirs', 'null', 0, 'n'],
  ] as const)
    content.run(...row)
  contentOfTaskMigration.up(port)
  expect(contentOfTaskMigration.verify(port)).toEqual({ kind: 'verified' })
  const kept = database
    .prepare('SELECT * FROM cc_task_content ORDER BY task_key, digest, part')
    .all()
    .map(row => Object.values(row))
  const ofMine = (key: string) => [
    [key, 'long', 0, 'l0'],
    [key, 'long', 1, 'l1'],
    [key, 'null', 0, 'n'],
  ]
  expect(kept).toEqual([...ofMine('k1'), ...ofMine('k2'), ['k3', 'null', 0, 'n']])
  database.close()
})
