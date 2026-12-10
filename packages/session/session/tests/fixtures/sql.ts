import {
  testingDerivedInputs,
  testingInputSources,
  withMemberSubject,
} from '@omne-harness/session-contract/testing'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { createFixedSessionCursorSigning } from '@omne-harness/session-cordis-contract/testing'
import {
  createSessionStoragePair,
  registerSessionProjector,
  SESSION_DIRECTORY,
  sessionStorageMaterials,
} from '@omne-harness/session-storage-sql'
import {
  combinationManifest,
  manifestDigest,
  type CloseLeasePort,
  type CommitResultV2,
  type SqlMaterialCatalog,
  type SqlStorage,
  type TenantDomain,
  type TenantDomainAccess,
} from '@omne-harness/sql-contract'
import { createSqliteStorage, type SqliteStorageConfig } from '@omne-harness/sqlite-provider'
import { fixtureInitializationGuard, type BackendFactory } from './backends.ts'
import { TENANT_A, TENANT_B } from './harness.ts'
import { SESSION_LOG_PARTICIPANTS } from '@omne-harness/session-storage-sql/participants'

const COMBINATION = 'c1'
const DIRECTORY_COMBINATION = 'directory/1'

function textOf(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('not a minted tenant')
  return encoded.value
}

function config(storageRoot: string): SqliteStorageConfig {
  return {
    storageRoot,
    admissionQueueLimit: 64,
    admissionPerShare: 64,
    globalAdmissionLimit: 256,
    admissionWaitMs: 1000,
    lockWaitMs: 5000,
    maxCommandsPerCommit: 16,
    maxCommandBytes: 1048576,
    maxRequestBytes: 4194304,
    globalInFlightWriteBytes: 67108864,
    maxJsonDepth: 64,
    maxResponseBytes: 65536,
    maxOperationResponseBytes: 1048576,
    globalWriteResponseBytes: 33554432,
    maxDiagnosticBytes: 4096,
    maxWorkers: 16,
    reservedWriterSlots: 4,
    maxReadWorkersPerDomain: 2,
    readQueuePerDomain: 32,
    readQueuePerShare: 32,
    readQueueGlobal: 256,
    readQueueTimeoutMs: 5000,
    maxReadInputBytes: 262144,
    maxReadResultBytes: 20971520,
    globalReadResultBytes: 268435456,
    readObservationMs: 5000,
    readerIdleMs: 30000,
    queryQueuePerDomain: 16,
    queryQueueGlobal: 64,
    controlQueuePerDomain: 8,
    controlQueueGlobal: 32,
    writesPerControlTurn: 4,
    groupMaxOperations: 8,
    groupCollectMs: 5,
    groupMaxInputBytes: 4194304,
    groupMaxResponseReservationBytes: 8388608,
    groupMaxExecutionSliceMs: 5,
    walAutocheckpointPages: 100000,
    journalSizeLimitBytes: 67108864,
    checkpointIntervalMs: 3_600_000,
    checkpointWalBytes: 16777216,
    walReadPauseBytes: 67108864,
    walWriteStopBytes: 134217728,
    closeDeadlineMs: 10000,
  }
}

function catalogOf(): { catalog: SqlMaterialCatalog; digest: string; directory: string } {
  const materials = sessionStorageMaterials({ readOutputLimitBytes: 20971520 })
  const catalog: SqlMaterialCatalog = {
    catalogProtocol: 'sql-catalog/1',
    participants: materials.participants,
    migrations: materials.migrations,
    readHandlers: materials.readHandlers,
    declaredCombinations: {
      tenant: { combinationVersion: COMBINATION, participants: [...SESSION_LOG_PARTICIPANTS] },
      system: null,
    },
  }
  const manifest = combinationManifest({ catalog, participants: [...SESSION_LOG_PARTICIPANTS] })
  if (manifest.kind !== 'manifest') throw new Error(`combination is ${manifest.kind}`)
  const view = combinationManifest({ catalog, participants: [SESSION_DIRECTORY] })
  if (view.kind !== 'manifest') throw new Error(`the directory combination is ${view.kind}`)
  return {
    catalog,
    digest: manifestDigest(manifest.manifest),
    directory: manifestDigest(view.manifest),
  }
}

/**
 * Writes what each session commit leaves for the tenant's view, as the assembly's projector does,
 * and holds every read until those writes landed: the pair alone keeps no list of the tenant.
 */
function projecting(
  real: SqlStorage,
  entries: readonly TenantDomain[],
  digest: string,
): SqlStorage {
  const landing = new Set<Promise<CommitResultV2>>()
  registerSessionProjector(real, facts => {
    const [op] = facts.ops
    if (op === undefined) return
    const tenant = 'row' in op ? op.row.tenant : op.tenant
    const entry = entries.find(item => item.tenant === tenant)
    if (entry === undefined) throw new Error('a projection of a tenant this fixture does not hold')
    const landed = real.commit({
      identity: {
        ...entry.domain,
        operation: 'session.directory',
        protocolVersion: '2',
        operationKey: randomUUID(),
        recall: 'never',
      },
      combinationVersion: DIRECTORY_COMBINATION,
      manifestDigest: digest,
      commands: [{ participant: SESSION_DIRECTORY, facts }],
    })
    landing.add(landed)
    void landed.finally(() => landing.delete(landed))
  })
  return {
    database: real.database,
    registerCombination: input => real.registerCombination(input),
    commit: request => real.commit(request),
    query: identity => real.query(identity),
    read: async (input, options) => {
      for (const result of await Promise.all(landing))
        if (result.kind !== 'committed')
          throw new Error(`a projection of the tenant view is ${result.kind}`)
      return real.read(input, options)
    },
  }
}

export const sqlBackend: BackendFactory = {
  name: 'real sqlite-provider pair',
  open: async given => {
    const accessCheck = withMemberSubject(given)
    const root = await realpath(await mkdtemp(join(tmpdir(), 'session-service-')))
    const { catalog, digest, directory } = catalogOf()
    const closeLeases: CloseLeasePort = {
      admit: name => ({ name }),
      release: () => undefined,
    }
    const created = await createSqliteStorage({
      config: config(join(root, 'storage')),
      materials: catalog,
      closeLeases,
    })
    if (created.kind !== 'created')
      throw new Error(`provider rejected: ${created.reason}: ${created.problems.join('; ')}`)
    const entries: TenantDomain[] = [TENANT_A, TENANT_B].map((tenant, index) => ({
      tenant: textOf(tenant),
      domain: {
        scope: { kind: 'tenant', tenant: textOf(tenant) },
        transactionDomain: `dom_${String(index)}`,
      },
    }))
    const domains: TenantDomainAccess = {
      resolve: input => {
        const entry = entries.find(item => item.tenant === input.tenant)
        return Promise.resolve(
          entry === undefined
            ? { kind: 'unavailable', diagnostic: 'no domain for the tenant' }
            : { kind: 'ready', entry },
        )
      },
      snapshot: () =>
        Promise.resolve({ kind: 'ready', value: { revision: '1', entries: [...entries] } }),
    }
    for (const entry of entries) {
      const registered = await created.storage.registerCombination({
        scope: entry.domain.scope,
        transactionDomain: entry.domain.transactionDomain,
        combinationVersion: COMBINATION,
        manifestDigest: digest,
        participants: [...SESSION_LOG_PARTICIPANTS],
      })
      if (registered.kind !== 'registered')
        throw new Error(`registration of ${entry.domain.transactionDomain} is ${registered.kind}`)
      const viewed = await created.storage.registerCombination({
        scope: entry.domain.scope,
        transactionDomain: entry.domain.transactionDomain,
        combinationVersion: DIRECTORY_COMBINATION,
        manifestDigest: directory,
        participants: [SESSION_DIRECTORY],
      })
      if (viewed.kind !== 'registered')
        throw new Error(`the directory of ${entry.domain.transactionDomain} is ${viewed.kind}`)
    }
    const { transactions, delegated } = createSessionStoragePair<string>({
      storage: projecting(created.storage, entries, directory),
      domains,
      accessCheck,
      cursorSigning: createFixedSessionCursorSigning(),
      sources: testingInputSources(),
      derived: testingDerivedInputs(),
      combination: { combinationVersion: COMBINATION, manifestDigest: digest },
    })
    return {
      name: 'real sqlite-provider pair',
      transactions,
      // The harness answers without a subject kind; this fixture admits its inputs as a member.
      delegated: {
        bind: checked => delegated.bind({ subject: { kind: 'member' }, ...checked }),
      },
      initializationGuards: command => Promise.resolve([fixtureInitializationGuard(command)]),
      dispose: async () => {
        await created.control.close({ initiator: 'disposal' }).catch(() => undefined)
        await rm(root, { recursive: true, force: true })
      },
    }
  },
}
