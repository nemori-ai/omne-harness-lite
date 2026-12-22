import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  combinationManifest,
  manifestDigest,
  type ManifestMigration,
  type MigrationDescriptor,
  type ParticipantDescriptor,
  type SqlMaterialCatalog,
  type StorageScope,
} from '@omne-harness/sql-contract'
import { decodeScope } from '../fields.ts'
import { canonicalJson } from '../json.ts'
import { DataError, describeError, isTransientError, loadFailure } from './errors.ts'
import {
  MigrationFailed,
  markerFault,
  orderMigrations,
  pendingOf,
  preloadMigrations,
  runMigrations,
} from './migrate.ts'
import { MaterialMismatch, ModuleCache } from './modules.ts'
import { applyPragmas, applySyncMode, isSupportedSqliteVersion } from './open.ts'
import type {
  OpenReply,
  RegisterBatchReply,
  RegisterReply,
  RegistrationSpec,
  WorkerEnv,
} from './protocol.ts'
import {
  precheckRegisterBatch,
  settleRegisterBatch,
  type RegisterBatchPrecheck,
} from './register-batch.ts'
import { PROVIDER_SCHEMA, findSingletons } from './schema.ts'

export type WorkerState = {
  db: DatabaseSync | null
  readonly modules: ModuleCache
  writeGeneration: number | null
  scope: StorageScope | null
}

export function readWriteGeneration(db: DatabaseSync): number {
  const row = db.prepare('select generation from _sql_generation where singleton = 1').get() as
    | { generation: number | bigint }
    | undefined
  if (row === undefined) throw new DataError('write_generation_missing')
  return Number(row.generation)
}

class CommitUncertain extends Error {}
class DomainFault extends Error {}

export function rollbackQuietly(db: DatabaseSync): void {
  try {
    if (db.isTransaction) db.exec('ROLLBACK')
  } catch {}
}

export function transact<T>(db: DatabaseSync, body: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  let result: T
  try {
    result = body()
  } catch (error) {
    rollbackQuietly(db)
    throw error
  }
  try {
    db.exec('COMMIT')
  } catch {
    rollbackQuietly(db)
    throw new CommitUncertain('commit_uncertain')
  }
  return result
}

type Plan = Readonly<{
  participants: readonly ParticipantDescriptor[]
  migrations: readonly MigrationDescriptor[]
}>

function buildPlan(
  catalog: SqlMaterialCatalog,
  combinations: readonly (readonly string[])[],
): Plan {
  const participants = new Map<string, ParticipantDescriptor>()
  const entries = new Map<string, ManifestMigration>()
  for (const names of combinations) {
    const judged = combinationManifest({ catalog, participants: names })
    if (judged.kind !== 'manifest') throw new MigrationFailed('combination_not_valid')
    for (const name of names) {
      const descriptor = catalog.participants.find(item => item.participant === name)
      if (descriptor !== undefined) participants.set(name, descriptor)
    }
    for (const entry of judged.manifest.migrations)
      entries.set(JSON.stringify([entry.owner, entry.id]), entry)
  }
  return {
    participants: [...participants.values()],
    migrations: orderMigrations([...entries.values()], catalog),
  }
}

function readBinding(db: DatabaseSync): { transaction_domain: string; scope: string } | null {
  const table = db.prepare("select name from sqlite_schema where name = '_sql_domain'").get()
  if (table === undefined) return null
  const row = db.prepare('select transaction_domain, scope from _sql_domain').get() as
    | { transaction_domain: string; scope: string }
    | undefined
  return row ?? null
}

function parseScope(text: string): StorageScope | null {
  try {
    return decodeScope(JSON.parse(text))
  } catch {
    return null
  }
}

function insertRegistration(db: DatabaseSync, spec: RegistrationSpec): void {
  db.prepare(
    'insert into _sql_registration(combination_version, manifest_digest, participants) values (?, ?, ?)',
  ).run(spec.combinationVersion, spec.manifestDigest, JSON.stringify([...spec.participants].sort()))
}

type StoredRegistration = Readonly<{ manifest_digest: string; participants: string }>

function storedRegistration(db: DatabaseSync, version: string): StoredRegistration | undefined {
  return db
    .prepare(
      'select manifest_digest, participants from _sql_registration where combination_version = ?',
    )
    .get(version) as StoredRegistration | undefined
}

function sameRegistration(stored: StoredRegistration, spec: RegistrationSpec): boolean {
  return (
    stored.manifest_digest === spec.manifestDigest &&
    stored.participants === JSON.stringify([...spec.participants].sort())
  )
}

function targetCombinations(
  db: DatabaseSync,
  catalog: SqlMaterialCatalog,
  scope: StorageScope,
): { combinations: string[][]; declared: RegistrationSpec | null } {
  const combinations: string[][] = []
  const rows = db
    .prepare('select manifest_digest, participants from _sql_registration')
    .all() as StoredRegistration[]
  for (const row of rows) {
    const names = JSON.parse(row.participants) as string[]
    const judged = combinationManifest({ catalog, participants: names })
    if (judged.kind === 'manifest' && manifestDigest(judged.manifest) === row.manifest_digest)
      combinations.push(names)
  }
  const declared = catalog.declaredCombinations[scope.kind === 'system' ? 'system' : 'tenant']
  if (declared === null) return { combinations, declared: null }
  const judged = combinationManifest({ catalog, participants: declared.participants })
  if (judged.kind !== 'manifest') throw new DomainFault('declared_combination_invalid')
  combinations.push([...declared.participants])
  return {
    combinations,
    declared: {
      scope,
      combinationVersion: declared.combinationVersion,
      manifestDigest: manifestDigest(judged.manifest),
      participants: [...declared.participants].sort(),
    },
  }
}

function isStatic(error: unknown): boolean {
  return (
    error instanceof MigrationFailed ||
    error instanceof MaterialMismatch ||
    error instanceof DomainFault ||
    error instanceof DataError
  )
}

function fileIdentityOf(file: string): Readonly<{ dev: number; ino: number }> | undefined {
  try {
    const stats = statSync(file)
    return { dev: Number(stats.dev), ino: Number(stats.ino) }
  } catch {
    return undefined
  }
}

function failure(env: WorkerEnv, step: string, error: unknown, creating: boolean): OpenReply {
  const diagnostic =
    error instanceof Error && isStatic(error) ? error.message : describeError(step, error)
  if (error instanceof CommitUncertain)
    return creating ? { kind: 'unknown', diagnostic } : { kind: 'transient', diagnostic }
  if (creating) {
    const identity = fileIdentityOf(env.file)
    return {
      kind: 'create_failed',
      diagnostic,
      ...(identity === undefined ? {} : { identity }),
    }
  }
  if (!isStatic(error) && (isTransientError(error) || loadFailure(error) === 'transient'))
    return { kind: 'transient', diagnostic }
  return { kind: 'quarantined', diagnostic }
}

async function createDomain(
  env: WorkerEnv,
  state: WorkerState,
  db: DatabaseSync,
  create: RegistrationSpec,
): Promise<OpenReply> {
  const plan = buildPlan(env.catalog, [create.participants])
  const loaded = await preloadMigrations(state.modules, plan.migrations)
  transact(db, () => {
    db.exec(PROVIDER_SCHEMA)
    db.exec('insert into _sql_generation(singleton, generation) values (1, 1)')
    runMigrations(db, env.catalog, plan.migrations, loaded)
    db.prepare(
      'insert into _sql_domain(singleton, transaction_domain, scope) values (1, ?, ?)',
    ).run(env.domain, canonicalJson(create.scope))
    insertRegistration(db, create)
  })
  state.writeGeneration = 1
  const identity = fileIdentityOf(env.file)
  return {
    kind: 'ready',
    scope: create.scope,
    singletons: findSingletons(db, plan.participants),
    created: true,
    ...(identity === undefined ? {} : { identity }),
  }
}

async function reopenDomain(
  env: WorkerEnv,
  state: WorkerState,
  db: DatabaseSync,
  scope: StorageScope,
): Promise<OpenReply> {
  state.writeGeneration = transact(db, () => {
    db.exec('update _sql_generation set generation = generation + 1')
    return readWriteGeneration(db)
  })
  const fault = markerFault(db, env.catalog)
  if (fault !== null) return { kind: 'quarantined', diagnostic: fault }
  const { combinations, declared } = targetCombinations(db, env.catalog, scope)
  const plan = buildPlan(env.catalog, combinations)
  const loaded = await preloadMigrations(state.modules, pendingOf(db, plan.migrations))
  transact(db, () => {
    runMigrations(db, env.catalog, pendingOf(db, plan.migrations), loaded)
    if (declared === null) return
    const stored = storedRegistration(db, declared.combinationVersion)
    if (stored === undefined) insertRegistration(db, declared)
    else if (!sameRegistration(stored, declared))
      throw new DomainFault('declared_registration_conflict')
  })
  const identity = fileIdentityOf(env.file)
  return {
    kind: 'ready',
    scope,
    singletons: findSingletons(db, plan.participants),
    created: false,
    ...(identity === undefined ? {} : { identity }),
  }
}

/** The scope a domain opens under: its binding's, else the one it is created with. */
function scopeOfBinding(
  binding: ReturnType<typeof readBinding>,
  domain: string,
  create: RegistrationSpec | null,
): Readonly<{ scope: StorageScope }> | (OpenReply & { kind: 'absent' | 'quarantined' }) {
  if (binding === null && create === null) return { kind: 'absent' }
  if (binding !== null && binding.transaction_domain !== domain)
    return { kind: 'quarantined', diagnostic: 'binding_domain_mismatch' }
  const scope = binding === null ? create?.scope : parseScope(binding.scope)
  if (scope === undefined || scope === null)
    return { kind: 'quarantined', diagnostic: 'binding_scope_invalid' }
  return { scope }
}

export async function openDomain(
  env: WorkerEnv,
  state: WorkerState,
  create: RegistrationSpec | null,
): Promise<OpenReply> {
  const creating = create !== null
  let db: DatabaseSync
  try {
    db = new DatabaseSync(env.file, { timeout: env.lockWaitMs })
  } catch (error) {
    return failure(env, 'open_failed', error, creating)
  }
  state.db = db
  try {
    // Set before the first access, so the lock is taken with it and no other connection maps the log.
    if (env.exclusive) db.exec('pragma locking_mode = EXCLUSIVE')
    const version = (db.prepare('select sqlite_version() as v').get() as { v: string }).v
    if (!isSupportedSqliteVersion(version))
      return { kind: 'quarantined', diagnostic: 'sqlite_version_below_floor' }
    const pragmas = applyPragmas(db, env)
    if (pragmas.kind === 'mismatch') return { kind: 'quarantined', diagnostic: pragmas.diagnostic }
    const binding = readBinding(db)
    const bound = scopeOfBinding(binding, env.domain, create)
    if ('kind' in bound) return bound
    const { scope } = bound
    const mode = applySyncMode(db, scope, env.domain)
    if (mode.kind === 'mismatch') return { kind: 'quarantined', diagnostic: mode.diagnostic }
    state.scope = scope
    return binding === null && create !== null
      ? await createDomain(env, state, db, create)
      : await reopenDomain(env, state, db, scope)
  } catch (error) {
    return failure(env, 'open_error', error, creating)
  }
}

export type RegisterBatchOutcome = Readonly<{ reply: RegisterBatchReply; migrated: boolean }>

function batchFailure(error: unknown): RegisterReply {
  if (error instanceof CommitUncertain)
    return { kind: 'unknown', diagnostic: 'registration_commit_uncertain' }
  return {
    kind: 'unavailable',
    diagnostic:
      error instanceof Error && isStatic(error) ? error.message : describeError('register', error),
  }
}

export async function registerBatchInDomain(
  env: WorkerEnv,
  state: WorkerState,
  registrations: readonly RegistrationSpec[],
  readersPaused: boolean,
): Promise<RegisterBatchOutcome> {
  const db = state.db as DatabaseSync
  let migrated = false
  let precheck: RegisterBatchPrecheck | null = null
  const outcome = (replacement: RegisterReply): RegisterBatchOutcome => ({
    reply: settleRegisterBatch(precheck!, replacement),
    migrated,
  })
  try {
    precheck = precheckRegisterBatch(
      registrations.map(spec => {
        const stored = storedRegistration(db, spec.combinationVersion)
        return {
          spec,
          stored:
            stored === undefined
              ? undefined
              : { manifestDigest: stored.manifest_digest, participants: stored.participants },
        }
      }),
    )
    if (precheck.fresh.length === 0) return outcome({ kind: 'registered' })
    const plan = buildPlan(
      env.catalog,
      precheck.fresh.map(spec => spec.participants),
    )
    const pending = pendingOf(db, plan.migrations)
    if (pending.length > 0 && !readersPaused) return outcome({ kind: 'migration_pending' })
    const loaded = await preloadMigrations(state.modules, pending)
    transact(db, () => {
      const due = pendingOf(db, plan.migrations)
      migrated = due.length > 0
      runMigrations(db, env.catalog, due, loaded)
      for (const spec of precheck!.fresh) insertRegistration(db, spec)
    })
    return outcome({ kind: 'registered' })
  } catch (error) {
    const failure = batchFailure(error)
    if (precheck === null)
      return {
        reply: { kind: 'batch', replies: registrations.map(() => failure) },
        migrated,
      }
    return outcome(failure)
  }
}
