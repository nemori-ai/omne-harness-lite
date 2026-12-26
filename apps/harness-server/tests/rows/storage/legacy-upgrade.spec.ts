// A state directory of layout 1 keeps every fact of a tenant in the tenant's database. This build
// keeps a session's facts in the session's own domain, so it moves an old directory once, before
// any row opens it. The directory under test is the one the build before the change wrote, kept as
// text in fixtures/layout-1.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import type { SessionTransactionPort } from '@omne-harness/session-contract'
import { sessionTransactionsKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDirectoryExpectedText,
  type SessionDirectoryExpected,
} from '@omne-harness/session-storage-sql'
import { sessionDomainOf, slotDomainOf } from '@omne-harness/sql-contract'
import { packText } from '@omne-harness/sql-contract/worker'
import { domainFileOf } from '@omne-harness/sqlite-provider'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  SLOT_DOMAIN_PARTICIPANTS,
  TENANT_DOMAIN_PARTICIPANTS,
} from '../../../src/rows/session-storage/composite.ts'
import { storageCatalog } from '../../../src/rows/storage/catalog.ts'
import {
  LAYOUT_BACKUP_DIRECTORY,
  migrateStateLayout,
  type LayoutInput,
} from '../../../src/state-layout.ts'
import { LAYOUT_MARKER_FILE } from '../../../src/state-layout-marker.ts'
import {
  TENANT_A,
  TENANT_B,
  access,
  createCommand,
  createGuards,
  loadStorageTree,
  providerConfig,
  textOf,
  type LoadedTree,
} from './fixtures/tree.ts'
import { layout1TenantFile, writeLayout1 } from './fixtures/layout-1.ts'

const VERSION = 'session-composite/38'
const live: LoadedTree[] = []
const workspaces: string[] = []

function workspace() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'legacy-upgrade-')))
  workspaces.push(base)
  const storageRoot = join(base, 'storage')
  return { stateRoot: base, storageRoot, directoryFile: writeLayout1(storageRoot) }
}

type Workspace = ReturnType<typeof workspace>

const inputOf = (ws: Workspace, reached?: LayoutInput['reached']): LayoutInput => ({
  stateRoot: ws.stateRoot,
  storage: providerConfig(ws.storageRoot),
  directoryFile: ws.directoryFile,
  combinationVersion: VERSION,
  slot: 'local',
  catalog: storageCatalog(),
  ...(reached === undefined ? {} : { reached }),
})

afterEach(async () => {
  while (live.length > 0) await live.pop()!.dispose()
  while (workspaces.length > 0) rmSync(workspaces.pop()!, { recursive: true, force: true })
})

/** Every row of every table of one database file, as text a comparison can hold. */
function rowsOf(file: string, where = ''): Map<string, string[]> {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_sql\\_%' ESCAPE '\\' ORDER BY name",
      )
      .all()
      .map(row => String(row['name']))
    const found = new Map<string, string[]>()
    for (const table of tables) {
      const rows = db
        .prepare(`SELECT * FROM "${table}" ${where}`)
        .all()
        .map(row =>
          JSON.stringify(row, (_key, value: unknown) =>
            value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value,
          ),
        )
        .toSorted()
      if (rows.length > 0) found.set(table, rows)
    }
    return found
  } finally {
    db.close()
  }
}

const tenantFile = (ws: Workspace, tenant: string): string =>
  layout1TenantFile(ws.storageRoot, tenant)

function digestOfTree(directory: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true }))
    if (entry.isFile() && !/-(wal|shm)$/u.test(entry.name)) {
      const file = join(entry.parentPath, entry.name)
      found.set(
        file.slice(directory.length),
        createHash('sha256').update(readFileSync(file)).digest('hex'),
      )
    }
  return found
}

async function load(ws: Workspace): Promise<LoadedTree> {
  const tree = await loadStorageTree({ ...ws, combinationVersion: VERSION })
  live.push(tree)
  return tree
}

const SESSION_TABLES = [
  'sl_commit_time',
  'sl_compaction_head',
  'sl_entry',
  'sl_journal',
  'sl_operation',
  'sl_operation_evidence',
  'sl_permission_head',
  'sl_state',
  'sl_state_item',
]

describe('a state directory of the layout before', () => {
  test('every row of a session is in the domain of that session afterwards, and nowhere else', async () => {
    const ws = workspace()
    const a = textOf(TENANT_A)
    const before = rowsOf(tenantFile(ws, a))
    expect([...before.keys()].filter(table => SESSION_TABLES.includes(table))).toEqual(
      SESSION_TABLES,
    )

    expect(await migrateStateLayout(inputOf(ws))).toEqual({
      kind: 'migrated',
      tenants: 2,
      sessions: 4,
      rows: 48,
      unnamed: 0,
      backup: join(ws.stateRoot, LAYOUT_BACKUP_DIRECTORY),
    })

    const after = rowsOf(tenantFile(ws, a))
    expect([...after.keys()].filter(table => SESSION_TABLES.includes(table))).toEqual([])
    for (const table of SESSION_TABLES) {
      const moved = ['s1', 's2', 's3'].flatMap(session =>
        rowsOf(domainFileOf(ws.storageRoot, sessionDomainOf(a, session))).get(table)!,
      )
      expect(moved.toSorted(), table).toEqual(before.get(table))
    }
    // A session's domain holds that session alone.
    const own = rowsOf(domainFileOf(ws.storageRoot, sessionDomainOf(a, 's1')))
    expect(JSON.parse(own.get('sl_journal')![0]!)).toMatchObject({ session: 's1' })
    expect(own.get('sl_journal')).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(ws.storageRoot, LAYOUT_MARKER_FILE), 'utf8'))).toEqual({
      format: 2,
      phase: 'done',
    })
  })

  test('the tenant keeps its list of sessions, and each session expects exactly what the list holds', async () => {
    const ws = workspace()
    const a = textOf(TENANT_A)
    const listed = rowsOf(tenantFile(ws, a)).get('sl_session_list')!
    expect(await migrateStateLayout(inputOf(ws))).toMatchObject({ kind: 'migrated' })
    const tenant = rowsOf(tenantFile(ws, a))
    const rows = tenant
      .get('sl_session_list')!
      .map(row => JSON.parse(row) as SessionDirectoryExpected['directory'])
    // The list is the one from before, with the commit of the session it shows; what a session had attached and selected was not kept then and is said not to be known, nothing is pinned or in the background.
    expect(rows.map(({ seq: _seq, ...row }) => row)).toEqual(
      listed.map(row => ({
        ...JSON.parse(row),
        attached: null,
        selected_drb: '?',
        pinned_at: null,
        background_calls: 0,
      })),
    )
    expect(rows.map(row => [row.session, row.seq])).toEqual([
      ['s1', 1],
      ['s2', 1],
      ['s3', 1],
    ])
    const scopes = tenant.get('sl_scope_idx')!.map(row => JSON.parse(row) as Record<string, string>)
    for (const row of rows) {
      const { session } = row
      const cache = rowsOf(domainFileOf(ws.storageRoot, sessionDomainOf(a, session)))
      const kept = JSON.parse(cache.get('sl_directory_cache')![0]!) as Record<string, string>
      // The periodic comparison of the two sides starts from equal: it has nothing to write back.
      expect(JSON.parse(kept['state']!)).toEqual(
        JSON.parse(
          sessionDirectoryExpectedText({
            directory: row,
            archive: null,
            pending: [],
            scopes: scopes
              .filter(scope => scope['session'] === session)
              .map(scope => ({ scope: scope['scope']!, generation: scope['generation']! })),
          }),
        ),
      )
    }
  })

  test('a session written before the upgrade is read after it, and a new one is created beside it', async () => {
    const ws = workspace()
    expect(await migrateStateLayout(inputOf(ws))).toMatchObject({ kind: 'migrated' })
    const tree = await load(ws)
    expect(tree.result.kind).toBe('started')
    const transactions = tree.service<SessionTransactionPort<string>>(sessionTransactionsKey)
    for (const [tenant, session] of [
      [TENANT_A, 's1'],
      [TENANT_A, 's3'],
      [TENANT_B, 's1'],
    ] as const) {
      const work = await transactions.readWork(access(tenant, session))
      expect(work).toMatchObject({ ok: { session, lifecycle: 'dormant', revision: '1' } })
    }
    const command = createCommand(TENANT_A, 's9')
    const created = await transactions.commit({
      access: access(TENANT_A, 's9'),
      command,
      guards: createGuards(command),
    })
    expect('ok' in created, JSON.stringify(created)).toBe(true)
  })

  test('the storage as it was is kept aside, byte for byte', async () => {
    const ws = workspace()
    const original = digestOfTree(ws.storageRoot)
    const answered = await migrateStateLayout(inputOf(ws))
    expect(answered, JSON.stringify(answered)).toMatchObject({ kind: 'migrated' })
    expect(digestOfTree(join(ws.stateRoot, LAYOUT_BACKUP_DIRECTORY, 'storage'))).toEqual(original)
  })

  test('a second start finds nothing to move', async () => {
    const ws = workspace()
    expect(await migrateStateLayout(inputOf(ws))).toMatchObject({ kind: 'migrated' })
    const moved = digestOfTree(join(ws.stateRoot, LAYOUT_BACKUP_DIRECTORY))
    expect(await migrateStateLayout(inputOf(ws))).toEqual({ kind: 'current' })
    expect(digestOfTree(join(ws.stateRoot, LAYOUT_BACKUP_DIRECTORY))).toEqual(moved)
  })

  test.each(['backed-up', 'targets', 'copied'] as const)(
    'stopped at %s, the next start finishes the move and loses no row',
    async phase => {
      const ws = workspace()
      const a = textOf(TENANT_A)
      const before = rowsOf(tenantFile(ws, a))
      const original = digestOfTree(ws.storageRoot)
      const stopped = await migrateStateLayout(
        inputOf(ws, reached => {
          if (reached === phase) throw new Error(`stopped at ${phase}`)
        }),
      )
      expect(stopped).toEqual({ kind: 'failed', diagnostic: `stopped at ${phase}` })
      // Nothing was deleted: the tenant's database still holds every row it held.
      expect(rowsOf(tenantFile(ws, a)).get('sl_entry')).toEqual(before.get('sl_entry'))

      expect(await migrateStateLayout(inputOf(ws))).toMatchObject({
        kind: 'migrated',
        tenants: 2,
        sessions: 4,
      })
      for (const table of SESSION_TABLES) {
        const moved = ['s1', 's2', 's3'].flatMap(session =>
          rowsOf(domainFileOf(ws.storageRoot, sessionDomainOf(a, session))).get(table)!,
        )
        expect(moved.toSorted(), table).toEqual(before.get(table))
      }
      expect(digestOfTree(join(ws.stateRoot, LAYOUT_BACKUP_DIRECTORY, 'storage'))).toEqual(original)
      const tree = await load(ws)
      const transactions = tree.service<SessionTransactionPort<string>>(sessionTransactionsKey)
      expect(await transactions.readWork(access(TENANT_A, 's2'))).toMatchObject({
        ok: { session: 's2', lifecycle: 'dormant', revision: '1' },
      })
    },
  )
})

// Columns a later migration added: a row the move copies in takes their default.
const ADDED: Readonly<Record<string, Readonly<Record<string, number | string>>>> = {
  md_call: { producer: 0 },
  sl_model_view: { shape: '{}' },
}
const withAdded = (table: string, rows: readonly string[] | undefined) =>
  rows?.map(row => JSON.stringify({ ...JSON.parse(row), ...ADDED[table] }))

// The values the tables' own checks ask of a first row: a first chunk, an open item.
const CHECKED: Readonly<Record<string, string | number>> = { ord: 0, seq: 0, kind: 'open' }

/** One row for a table of the old layout: the named columns as given, every other by its type. */
function fill(db: DatabaseSync, table: string, named: Readonly<Record<string, string>>): void {
  const columns = db.prepare('SELECT name, type FROM pragma_table_info(?)').all(table)
  const values = columns.map(column => {
    const name = String(column['name'])
    const given = named[name] ?? CHECKED[name]
    if (given !== undefined) return given
    const type = String(column['type']).toUpperCase()
    return type === 'INTEGER' ? 1 : type === 'BLOB' ? new Uint8Array([0, 120]) : `${table}.${name}`
  })
  db.prepare(
    `INSERT INTO "${table}" (${columns.map(column => String(column['name'])).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
  ).run(...values)
}

const digestOf = (letter: string): string => `sha256:${letter.repeat(64)}`

describe('every table the layout before kept in the tenant database', () => {
  test('a row of each lands with its owner: by session, by execution, by named content, or with the slot', async () => {
    const ws = workspace()
    const a = textOf(TENANT_A)
    const catalog = storageCatalog()
    const ownedBy = (names: readonly string[]): string[] =>
      names.flatMap(
        name => catalog.participants.find(item => item.participant === name)?.ownedTables ?? [],
      )
    const kept = new Set(ownedBy(TENANT_DOMAIN_PARTICIPANTS))
    const db = new DatabaseSync(tenantFile(ws, a))
    const held = (table: string): string[] =>
      db
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)
        .map(row => String(row['name']))
    const empty = (table: string): boolean =>
      held(table).length > 0 &&
      Number(db.prepare(`SELECT count(*) AS n FROM "${table}"`).get()?.['n']) === 0
    const sessionTables = [...new Set(ownedBy(SESSION_DOMAIN_PARTICIPANTS))].filter(
      table => !kept.has(table) && held(table).length > 0,
    )
    const slotTables = [...new Set(ownedBy(SLOT_DOMAIN_PARTICIPANTS))].filter(
      table => held(table).length > 0,
    )
    // s2 ran one execution; the tables that name no session name it.
    for (const table of sessionTables.filter(empty)) {
      const columns = held(table)
      if (columns.includes('session') || columns.includes('execution'))
        fill(db, table, {
          tenant: a,
          session: 's2',
          execution: 'exe-of-s2',
          shape_digest: 'd'.repeat(64),
        })
    }
    for (const table of slotTables.filter(empty)) fill(db, table, { tenant: a })
    // s2 names one body, which names a second; nothing names the third.
    db.prepare(
      'UPDATE sl_entry SET entry = ? WHERE tenant = ? AND session = ? AND position = 1',
    ).run(packText(JSON.stringify({ body: digestOf('a') })), a, 's2')
    for (const [letter, payload] of [
      ['a', JSON.stringify({ parts: [digestOf('b')] })],
      ['b', 'the second body'],
      ['c', 'a body nothing names'],
    ] as const)
      db.prepare(
        'INSERT INTO sl_blob (tenant, digest, media, size, payload) VALUES (?, ?, ?, ?, ?)',
      ).run(a, digestOf(letter), 'text/plain', payload.length, packText(payload))
    // The shape s2's resident names, and one no session names.
    for (const letter of ['d', 'e'])
      fill(db, 'sl_resident_shape', { tenant: a, digest: letter.repeat(64) })
    db.close()
    const before = rowsOf(tenantFile(ws, a))
    const filled = [...sessionTables, ...slotTables].filter(table => before.has(table))
    // The fixture and the rows above reach every table the move knows of that the old build created.
    expect([...sessionTables, ...slotTables].filter(table => !before.has(table))).toEqual([])

    const answered = await migrateStateLayout(inputOf(ws))
    expect(answered, JSON.stringify(answered)).toMatchObject({ kind: 'migrated', unnamed: 2 })

    const after = rowsOf(tenantFile(ws, a))
    expect(filled.filter(table => after.has(table))).toEqual([])
    const sessions = Object.fromEntries(
      ['s1', 's2', 's3'].map(session => [
        session,
        rowsOf(domainFileOf(ws.storageRoot, sessionDomainOf(a, session))),
      ]),
    )
    const slot = rowsOf(domainFileOf(ws.storageRoot, slotDomainOf(a, 'local')))
    for (const table of slotTables)
      expect(slot.get(table), table).toEqual(withAdded(table, before.get(table)))
    const content = ['sl_blob', 'sl_resident_shape']
    for (const table of sessionTables.filter(name => !content.includes(name))) {
      const moved = Object.values(sessions).flatMap(rows => rows.get(table) ?? [])
      expect(moved.toSorted(), table).toEqual(withAdded(table, before.get(table)))
      // A row that names s2 or its execution is in the domain of s2 and in no other.
      for (const [session, rows] of Object.entries(sessions))
        for (const row of rows.get(table) ?? []) {
          const parsed = JSON.parse(row) as Record<string, unknown>
          expect(parsed['session'] ?? (parsed['execution'] === 'exe-of-s2' ? 's2' : session)).toBe(
            session,
          )
        }
    }
    const named = (session: string): unknown[] =>
      content.flatMap(table =>
        (sessions[session]!.get(table) ?? []).map(
          row => (JSON.parse(row) as Record<string, unknown>)['digest'],
        ),
      )
    expect(named('s2')).toEqual([digestOf('a'), digestOf('b'), 'd'.repeat(64)])
    expect(named('s1')).toEqual([])
    expect(named('s3')).toEqual([])
  })

  test('a fork takes the rows before its point with it: the view of its source, their entries, pairings and bodies, and none after the point', async () => {
    const ws = workspace()
    const a = textOf(TENANT_A)
    const db = new DatabaseSync(tenantFile(ws, a))
    const view = db.prepare(
      "INSERT INTO sl_model_view (tenant, session, epoch, seq, entry, bytes, prefix_digest, message) VALUES (?, 's1', 'epoch:0', ?, ?, 1, ?, ?)",
    )
    const entry = db.prepare(
      "INSERT INTO sl_entry (tenant, session, position, revision, kind, entry, bytes) VALUES (?, 's1', ?, 1, 'message.user', ?, 1)",
    )
    // Three rows of the view of s1; s3 forked after the second, whose message is a body by digest.
    for (const [seq, position, message] of [
      [1, 101, '{"role":"user"}'],
      [2, 102, digestOf('f')],
      [3, 103, digestOf('e')],
    ] as const) {
      view.run(a, seq, String(position), `digest-${String(seq)}`, message)
      entry.run(a, position, packText(`entry ${String(position)}`))
      db.prepare(
        "INSERT INTO sl_message_pairing (tenant, session, result, call_entry) VALUES (?, 's1', ?, NULL)",
      ).run(a, String(position))
    }
    for (const letter of ['f', 'e'])
      db.prepare(
        'INSERT INTO sl_blob (tenant, digest, media, size, payload) VALUES (?, ?, ?, ?, ?)',
      ).run(a, digestOf(letter), 'text/plain', 4, packText(`body ${letter}`))
    db.prepare(
      "INSERT INTO sl_fork (tenant, session, src_session, src_epoch, upper, position, origin) VALUES (?, 's3', 's1', 'epoch:0', 2, 102, '1')",
    ).run(a)
    db.prepare(
      "INSERT INTO sl_view_segment (tenant, session, epoch, upto, src_session, src_epoch) VALUES (?, 's3', 'epoch:0', 2, 's1', 'epoch:0')",
    ).run(a)
    db.close()

    const answered = await migrateStateLayout(inputOf(ws))
    expect(answered, JSON.stringify(answered)).toMatchObject({ kind: 'migrated' })

    const forked = new DatabaseSync(domainFileOf(ws.storageRoot, sessionDomainOf(a, 's3')))
    const under = (table: string, column: string): unknown[] =>
      forked
        .prepare(`SELECT ${column} AS value FROM ${table} WHERE session = 's1' ORDER BY 1`)
        .all()
        .map(row => (typeof row['value'] === 'bigint' ? Number(row['value']) : row['value']))
    expect(under('sl_model_view', 'seq')).toEqual([1, 2])
    expect(under('sl_entry', 'position')).toEqual([101, 102])
    expect(under('sl_message_pairing', 'result')).toEqual(['101', '102'])
    expect(under('sl_journal', 'tail')).toEqual([])
    const bodies = forked.prepare('SELECT digest FROM sl_blob ORDER BY digest').all()
    expect(bodies.map(row => row['digest'])).toEqual([digestOf('f')])
    forked.close()
    // The source keeps all three rows in its own domain.
    const source = new DatabaseSync(domainFileOf(ws.storageRoot, sessionDomainOf(a, 's1')))
    expect(
      Number(
        source.prepare("SELECT count(*) AS n FROM sl_model_view WHERE session = 's1'").get()?.['n'],
      ),
    ).toBe(3)
    source.close()
  })

  test('every migration the build before recorded is still in the catalogue under the same checksum', () => {
    const ws = workspace()
    const catalog = storageCatalog()
    const db = new DatabaseSync(tenantFile(ws, textOf(TENANT_A)), { readOnly: true, timeout: 5000 })
    const recorded = db.prepare('SELECT owner, id, checksum FROM _sql_migration').all()
    db.close()
    expect(recorded).toHaveLength(38)
    // A marker the catalogue no longer holds, or holds under another checksum, quarantines the domain.
    expect(
      recorded.filter(
        marker =>
          catalog.migrations.find(
            item => item.owner === marker['owner'] && item.id === marker['id'],
          )?.checksum !== marker['checksum'],
      ),
    ).toEqual([])
  })
})
