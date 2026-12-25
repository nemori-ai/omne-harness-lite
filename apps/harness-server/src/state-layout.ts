// Moves a state directory of layout 1 (every fact in the tenant's database) to layout 2 (a domain per
// session and per execution slot): copy aside, copy the rows, compare counts, delete, mark.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { writeWhole } from '@omne-harness/assembly-cordis'
import { sessionDirectoryExpectedText } from '@omne-harness/session-storage-sql'
import {
  sessionDomainOf,
  slotDomainOf,
  type SqlMaterialCatalog,
  type SqlStorage,
  type TenantDomainLookupResult,
} from '@omne-harness/sql-contract'
import { unpackText } from '@omne-harness/sql-contract/worker'
import {
  createSqliteStorage,
  domainFileOf,
  type SqliteStorageConfig,
} from '@omne-harness/sqlite-provider'
import { SqliteStoragePlugin } from '@omne-harness/sqlite-provider/cordis'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  SLOT_DOMAIN_PARTICIPANTS,
  TENANT_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from './rows/session-storage/composite.ts'
import { sessionStorageRowConfigSchema } from './rows/session-storage/config.ts'
import { deriveTransactionDomain, readDirectoryFile } from './rows/session-storage/directory.ts'
import { createOwnerDomains } from './rows/session-storage/owner-domains.ts'
import { storageCatalog } from './rows/storage/catalog.ts'
import { copyForkPrefix } from './state-layout-fork.ts'
import { STATE_LAYOUT } from './state-stamp.ts'
import { productionStorageCatalog } from './rows/storage/production-catalog.ts'
import type { PluginRow } from './types.ts'

export const LAYOUT_MARKER_FILE = 'layout.json'
export const LAYOUT_BACKUP_DIRECTORY = join('backups', 'state-directory-1')

type Phase = 'backed-up' | 'copied' | 'done'
type Marker = Readonly<{ format: number; phase: Phase }>

export type LayoutInput = Readonly<{
  stateRoot: string
  storage: SqliteStorageConfig
  directoryFile: string
  combinationVersion: string
  slot: string
  catalog: SqlMaterialCatalog
  reached?: (phase: Phase | 'targets') => void
}>

export type LayoutResult =
  | Readonly<{ kind: 'current' }>
  | Readonly<{
      kind: 'migrated'
      tenants: number
      sessions: number
      rows: number
      unnamed: number
      backup: string
    }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>

type Rule = 'tenant' | 'session' | 'execution' | 'digest'
type Moved = Readonly<{ table: string; columns: readonly string[]; rule: Rule; ordered: boolean }>

const SESSION_ROWS = 'tenant = ? AND session = ?'
const EXECUTION_ROWS =
  'tenant = ? AND execution IN (SELECT execution FROM main.er_execution WHERE tenant = ? AND session = ?)'

const CLOSE_LEASES = { admit: (name: string) => ({ name }), release: () => {} }
const DIGEST_TEXT = /[0-9a-f]{64}/gu

function readMarker(storageRoot: string): Marker | null {
  try {
    const parsed = JSON.parse(readFileSync(join(storageRoot, LAYOUT_MARKER_FILE), 'utf8')) as Marker
    return typeof parsed.format === 'number' && typeof parsed.phase === 'string' ? parsed : null
  } catch {
    return null
  }
}

const writeMarker = (storageRoot: string, phase: Phase): void =>
  writeWhole(
    join(storageRoot, LAYOUT_MARKER_FILE),
    `${JSON.stringify({ format: STATE_LAYOUT, phase } satisfies Marker)}\n`,
  )

function ownedBy(catalog: SqlMaterialCatalog, participants: readonly string[]): string[] {
  return participants.flatMap(
    name => catalog.participants.find(item => item.participant === name)?.ownedTables ?? [],
  )
}

function columnsOf(db: DatabaseSync, schema: 'main' | 'target', table: string): string[] {
  return db
    .prepare('SELECT name FROM pragma_table_info(?, ?)')
    .all(table, schema)
    .map(row => String(row['name']))
}

const count = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]): number =>
  Number(db.prepare(sql).get(...params)?.['n'] ?? 0)

const SESSION_RULES: readonly Rule[] = ['session', 'execution', 'digest']

function movedTables(
  db: DatabaseSync,
  tables: readonly string[],
  owner: 'session' | 'slot',
): Moved[] {
  const moved: Moved[] = []
  for (const table of new Set(tables)) {
    const columns = columnsOf(db, 'main', table)
    if (columns.length === 0) continue
    const rule = owner === 'slot' ? 'tenant' : SESSION_RULES.find(name => columns.includes(name))
    if (rule === undefined || !columns.includes('tenant'))
      throw new Error(`no rule finds the rows of a ${owner} in ${table}`)
    const sql = String(
      db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)?.[
        'sql'
      ],
    )
    moved.push({ table, columns, rule, ordered: !/WITHOUT\s+ROWID/iu.test(sql) })
  }
  return moved
}

function copyInto(db: DatabaseSync, item: Moved, where: string, params: SQLInputValue[]): number {
  const there = new Set(columnsOf(db, 'target', item.table))
  if (there.size === 0) throw new Error(`the new domain has no table ${item.table}`)
  const lost = item.columns.filter(name => !there.has(name))
  if (lost.length > 0)
    throw new Error(`the new ${item.table} has no column ${lost.join(', ')}; the rows stay`)
  const list = item.columns.join(', ')
  const order = item.ordered ? ' ORDER BY rowid' : ''
  return Number(
    db
      .prepare(
        `INSERT OR REPLACE INTO target.${item.table} (${list}) SELECT ${list} FROM main.${item.table} WHERE ${where}${order}`,
      )
      .run(...params).changes,
  )
}

function digestsIn(value: unknown, found: Set<string>): void {
  let text: string
  if (typeof value === 'string') text = value
  else if (value instanceof Uint8Array) {
    try {
      text = unpackText(value)
    } catch {
      text = Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('latin1')
    }
  } else return
  for (const match of text.matchAll(DIGEST_TEXT)) {
    found.add(match[0])
    found.add(`sha256:${match[0]}`)
  }
}

function scan(db: DatabaseSync, sql: string, params: SQLInputValue[], found: Set<string>): void {
  for (const row of db.prepare(sql).iterate(...params))
    for (const value of Object.values(row)) digestsIn(value, found)
}

/** The content a session names by digest moves with it; content names content, so this repeats. */
function copyNamedContent(
  db: DatabaseSync,
  tenant: string,
  moved: readonly Moved[],
  placed: Set<string>,
): number {
  const content = moved.filter(item => item.rule === 'digest')
  if (content.length === 0) return 0
  const named = new Set<string>()
  for (const item of moved)
    if (item.rule !== 'digest') scan(db, `SELECT * FROM target.${item.table}`, [], named)
  let copied = 0
  const taken = new Set<string>()
  for (let pending = [...named]; pending.length > 0;) {
    const next = new Set<string>()
    for (const item of content)
      for (const digest of pending) {
        const key = `${item.table}\u0000${digest}`
        if (taken.has(key)) continue
        const rows = copyInto(db, item, 'tenant = ? AND digest = ?', [tenant, digest])
        if (rows === 0) continue
        taken.add(key)
        placed.add(key)
        copied += rows
        scan(
          db,
          `SELECT * FROM target.${item.table} WHERE tenant = ? AND digest = ?`,
          [tenant, digest],
          next,
        )
      }
    pending = [...next].filter(digest => !named.has(digest))
    for (const digest of pending) named.add(digest)
  }
  return copied
}

function seedExpectation(db: DatabaseSync, tenant: string, session: string): void {
  const row = db
    .prepare('SELECT * FROM main.sl_session_list WHERE tenant = ? AND session = ?')
    .get(tenant, session)
  if (row === undefined) return
  const text = (value: unknown): string | null =>
    value === null || value === undefined ? null : String(value)
  const archive = db
    .prepare(
      'SELECT archived_at, archived_by FROM main.sl_session_archive WHERE tenant = ? AND session = ?',
    )
    .get(tenant, session)
  const state = sessionDirectoryExpectedText({
    directory: {
      tenant,
      session,
      created_at: text(row['created_at']),
      last_activity_at: text(row['last_activity_at']),
      lifecycle: String(row['lifecycle']),
      title: text(row['title']),
      version: Number(row['version']),
      seq: count(
        db,
        `SELECT commit_seq AS n FROM main.sl_journal WHERE ${SESSION_ROWS}`,
        tenant,
        session,
      ),
      relation_kind: String(row['relation_kind']),
      parent: text(row['parent']),
      origin: text(row['origin']),
      root: String(row['root']),
      depth: Number(row['depth']),
      attendance: String(row['attendance']),
      definition: String(row['definition']),
      pinned_at: null,
      background_calls: 0,
      attached: '[]',
    },
    archive:
      archive === undefined
        ? null
        : {
            tenant,
            session,
            archived_at: text(archive['archived_at']),
            archived_by: text(archive['archived_by']),
          },
    pending: db
      .prepare('SELECT reason FROM main.sl_pending_idx WHERE tenant = ? AND session = ?')
      .all(tenant, session)
      .map(each => String(each['reason'])),
    scopes: db
      .prepare('SELECT scope, generation FROM main.sl_scope_idx WHERE tenant = ? AND session = ?')
      .all(tenant, session)
      .map(each => ({ scope: String(each['scope']), generation: String(each['generation']) })),
  })
  db.prepare(
    'INSERT OR REPLACE INTO target.sl_directory_cache (tenant, session, created_at, last_activity_at, title, definition, state) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    tenant,
    session,
    text(row['created_at']),
    text(row['last_activity_at']),
    text(row['title']),
    String(row['definition']),
    state,
  )
}

function inTarget<T>(db: DatabaseSync, file: string, run: () => T): T {
  db.prepare('ATTACH DATABASE ? AS target').run(file)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = run()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.exec('DETACH DATABASE target')
  }
}

type Plan = Readonly<{
  tenant: string
  file: string
  sessions: readonly string[]
  session: readonly Moved[]
  slot: readonly Moved[]
}>

function planOf(input: LayoutInput, tenant: string): Plan | null {
  const file = domainFileOf(input.storage.storageRoot, deriveTransactionDomain(tenant))
  if (!existsSync(file)) return null
  const kept = new Set(ownedBy(input.catalog, TENANT_DOMAIN_PARTICIPANTS))
  const db = new DatabaseSync(file)
  try {
    const session = movedTables(
      db,
      ownedBy(input.catalog, SESSION_DOMAIN_PARTICIPANTS).filter(table => !kept.has(table)),
      'session',
    )
    const slot = movedTables(db, ownedBy(input.catalog, SLOT_DOMAIN_PARTICIPANTS), 'slot')
    const holds = (item: Moved): boolean =>
      count(db, `SELECT count(*) AS n FROM main.${item.table} WHERE tenant = ?`, tenant) > 0
    if (![...session, ...slot].some(holds)) return null
    const named = session.filter(item => item.rule === 'session')
    const sessions = db
      .prepare(
        `${named.map(item => `SELECT session FROM main.${item.table} WHERE tenant = ?`).join(' UNION ')} ORDER BY 1`,
      )
      .all(...named.map(() => tenant))
      .map(row => String(row['session']))
    return { tenant, file, sessions, session, slot }
  } finally {
    db.close()
  }
}

const why = (answer: TenantDomainLookupResult): string =>
  answer.kind === 'unavailable' ? answer.diagnostic : answer.kind

async function createTargets(input: LayoutInput, plans: readonly Plan[]): Promise<void> {
  const made = await createSqliteStorage({
    config: input.storage,
    materials: input.catalog,
    closeLeases: CLOSE_LEASES,
  })
  if (made.kind !== 'created') throw new Error(`the storage did not open: ${made.reason}`)
  let failed: unknown = null
  try {
    await registerTargets(made.storage, input, plans)
  } catch (error) {
    failed = error
  }
  const closed = await made.control.close({ initiator: 'assembly' })
  if (failed !== null) throw failed
  if (closed.kind !== 'closed') throw new Error(`the storage did not close: ${closed.kind}`)
}

async function registerTargets(
  storage: SqlStorage,
  input: LayoutInput,
  plans: readonly Plan[],
): Promise<void> {
  const tenantManifest = compositeManifestDigest(storageCatalog(), TENANT_DOMAIN_PARTICIPANTS)
  if (tenantManifest.kind !== 'manifest') throw new Error(tenantManifest.diagnostic)
  const owners = createOwnerDomains({
    storage,
    combinationVersion: input.combinationVersion,
    isOpen: () => true,
  })
  for (const plan of plans) {
    const registered = await storage.registerCombination({
      scope: { kind: 'tenant', tenant: plan.tenant },
      transactionDomain: deriveTransactionDomain(plan.tenant),
      combinationVersion: input.combinationVersion,
      manifestDigest: tenantManifest.digest,
      participants: [...TENANT_DOMAIN_PARTICIPANTS],
    })
    if (registered.kind !== 'registered')
      throw new Error(`the tenant domain did not register: ${registered.kind}`)
    const slot = await owners.slot({ tenant: plan.tenant, slot: input.slot })
    if (slot.kind !== 'ready') throw new Error(`the slot domain did not register: ${why(slot)}`)
    for (const session of plan.sessions) {
      const placed = await owners.session({ tenant: plan.tenant, session })
      if (placed.kind !== 'ready')
        throw new Error(`the domain of session ${session} did not register: ${why(placed)}`)
    }
  }
}

/** Copies and counts; the old rows stay until every tenant is copied. */
function copyTenant(input: LayoutInput, plan: Plan): Readonly<{ rows: number; unnamed: number }> {
  const root = input.storage.storageRoot
  const { tenant } = plan
  const db = new DatabaseSync(plan.file)
  try {
    let rows = 0
    const copied = new Map<string, number>()
    const placed = new Set<string>()
    for (const session of plan.sessions)
      rows += inTarget(db, domainFileOf(root, sessionDomainOf(tenant, session)), () => {
        let own = 0
        for (const item of plan.session) {
          if (item.rule === 'digest') continue
          const moved =
            item.rule === 'session'
              ? copyInto(db, item, SESSION_ROWS, [tenant, session])
              : copyInto(db, item, EXECUTION_ROWS, [tenant, tenant, session])
          copied.set(item.table, (copied.get(item.table) ?? 0) + moved)
          own += moved
        }
        copyForkPrefix(db, { tenant, session }, (table, where, params) => {
          const item = plan.session.find(moved => moved.table === table)
          return item === undefined ? 0 : copyInto(db, item, where, params)
        })
        seedExpectation(db, tenant, session)
        return own + copyNamedContent(db, tenant, plan.session, placed)
      })
    let unnamed = 0
    for (const item of plan.session) {
      const held = count(
        db,
        `SELECT count(*) AS n FROM main.${item.table} WHERE tenant = ?`,
        tenant,
      )
      if (item.rule === 'digest') {
        const prefix = `${item.table}\u0000`
        unnamed += held - [...placed].filter(key => key.startsWith(prefix)).length
        continue
      }
      if (held !== (copied.get(item.table) ?? 0))
        throw new Error(
          `${item.table}: the tenant holds ${String(held)} rows and its sessions took ${String(copied.get(item.table) ?? 0)}`,
        )
    }
    rows += inTarget(db, domainFileOf(root, slotDomainOf(tenant, input.slot)), () => {
      let own = 0
      for (const item of plan.slot) {
        const moved = copyInto(db, item, 'tenant = ?', [tenant])
        const held = count(
          db,
          `SELECT count(*) AS n FROM main.${item.table} WHERE tenant = ?`,
          tenant,
        )
        if (held !== moved)
          throw new Error(`${item.table}: ${String(held)} rows held, ${String(moved)} copied`)
        own += moved
      }
      return own
    })
    db.prepare(
      'UPDATE main.sl_session_list SET seq = coalesce((SELECT commit_seq FROM main.sl_journal AS j WHERE j.tenant = sl_session_list.tenant AND j.session = sl_session_list.session), 0) WHERE tenant = ?',
    ).run(tenant)
    db.prepare(
      'INSERT OR REPLACE INTO main.sl_execution_session (tenant, execution, session, run, position) SELECT tenant, execution, session, run, position FROM main.sl_execution_idx WHERE tenant = ?',
    ).run(tenant)
    return { rows, unnamed }
  } finally {
    db.close()
  }
}

function deleteMoved(plan: Plan): void {
  const db = new DatabaseSync(plan.file)
  try {
    db.exec('BEGIN IMMEDIATE')
    for (const item of [...plan.session, ...plan.slot])
      db.prepare(`DELETE FROM main.${item.table} WHERE tenant = ?`).run(plan.tenant)
    db.exec('COMMIT')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}

function backUp(input: LayoutInput): string {
  const backup = join(input.stateRoot, LAYOUT_BACKUP_DIRECTORY)
  rmSync(backup, { recursive: true, force: true })
  mkdirSync(backup, { recursive: true })
  cpSync(input.storage.storageRoot, join(backup, 'storage'), { recursive: true })
  const stamp = join(input.stateRoot, 'state-stamp.json')
  if (existsSync(stamp)) cpSync(stamp, join(backup, 'state-stamp.json'))
  return backup
}

export async function migrateStateLayout(input: LayoutInput): Promise<LayoutResult> {
  const root = input.storage.storageRoot
  if (!existsSync(root) || !existsSync(input.directoryFile)) return { kind: 'current' }
  const marker = readMarker(root)
  if (marker?.phase === 'done') return { kind: 'current' }
  let tenants: readonly string[]
  try {
    tenants = readDirectoryFile(input.directoryFile)
  } catch {
    // The row that owns the directory reports a file it cannot read; nothing is moved or marked.
    return { kind: 'current' }
  }
  try {
    const plans = tenants.map(tenant => planOf(input, tenant)).filter(plan => plan !== null)
    if (plans.length === 0) {
      writeMarker(root, 'done')
      return { kind: 'current' }
    }
    const backup = join(input.stateRoot, LAYOUT_BACKUP_DIRECTORY)
    let rows = 0
    let unnamed = 0
    if (marker?.phase !== 'copied') {
      // A second try keeps the first, untouched copy.
      if (marker === null) backUp(input)
      writeMarker(root, 'backed-up')
      input.reached?.('backed-up')
      await createTargets(input, plans)
      input.reached?.('targets')
      for (const plan of plans) {
        const copied = copyTenant(input, plan)
        rows += copied.rows
        unnamed += copied.unnamed
      }
      writeMarker(root, 'copied')
      input.reached?.('copied')
    }
    for (const plan of plans) deleteMoved(plan)
    writeMarker(root, 'done')
    input.reached?.('done')
    return {
      kind: 'migrated',
      tenants: plans.length,
      sessions: plans.reduce((sum, plan) => sum + plan.sessions.length, 0),
      rows,
      unnamed,
      backup,
    }
  } catch (error) {
    return { kind: 'failed', diagnostic: error instanceof Error ? error.message : String(error) }
  }
}

export async function migrateServeState(
  stateRoot: string,
  rows: readonly PluginRow[],
): Promise<LayoutResult> {
  const storage = rows.find(row => row.id === 'storage' && row.plugin === 'storageRow')
  const sessions = rows.find(
    row => row.id === 'session-storage' && row.plugin === 'sessionStorageRow',
  )
  if (storage === undefined || sessions === undefined) return { kind: 'current' }
  const provider = await SqliteStoragePlugin.Config['~standard'].validate(storage.config)
  const row = sessionStorageRowConfigSchema.safeParse(sessions.config)
  if (!('value' in provider) || !row.success) return { kind: 'current' }
  return migrateStateLayout({
    stateRoot,
    storage: provider.value,
    directoryFile: row.data.directoryFile,
    combinationVersion: row.data.combinationVersion,
    slot: row.data.slot,
    catalog: await productionStorageCatalog(),
  })
}
