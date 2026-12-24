import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, statSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDrbServices } from '@omne-harness/drb'
import { kindsOf } from '@omne-harness/drb/testing'
import {
  type Actor,
  type Asker,
  type DrbId,
  type DrbServices,
  type Instant,
  type Outcome,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import {
  createSqlDrbStore,
  drbPersistenceParticipant,
  drbSqlMaterials,
  mintDrbId,
} from '@omne-harness/drb-local'
import { succeed } from '@omne-harness/operation-result'
import type {
  SessionCommand,
  SessionDirectory,
  SessionManagement,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  createPolicySessionAccessCheck,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  sessionId,
  testingDerivedInputs,
  testingInputSources,
  withMemberSubject,
} from '@omne-harness/session-contract/testing'
import { createFixedSessionCursorSigning } from '@omne-harness/session-cordis-contract/testing'
import { createSessionStorage, sessionStorageMaterials } from '@omne-harness/session-storage-sql'
import { SESSION_LOG_PARTICIPANTS } from '@omne-harness/session-storage-sql/participants'
import {
  combinationManifest,
  manifestDigest,
  sessionDomainOf,
  type DomainRef,
  type SqlMaterialCatalog,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { createSqliteStorage, domainFileOf } from '@omne-harness/sqlite-provider'
import { instanceId, loadBasis } from '@omne-harness/workspace-contract'
import { createWorkspaceKind, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { sessionConsumers, workFactsOf } from '../../../src/rows/drb-session/consumers.ts'
import { drbTargetsOf, drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { providerConfig } from '../storage/fixtures/tree.ts'

const TENANT = fixtureTenant('a')
const TENANT_TEXT = drbTenantOf(TENANT)!
export const SESSION = 'session-1'
export const ASKER: Asker = { tenant: TENANT_TEXT, principal: 'person-1' }
export const PERSON: Actor = { kind: 'person', principal: 'person-1' }
const SYSTEM: Actor = { kind: 'system', component: 'drb' }
const OF_TENANT = { kind: 'tenant', tenant: TENANT_TEXT } as const
const DRB_DOMAIN: DomainRef = {
  scope: OF_TENANT,
  transactionDomain: `tenant/${TENANT_TEXT}`,
}
const SESSION_DOMAIN: DomainRef = {
  scope: OF_TENANT,
  transactionDomain: sessionDomainOf(TENANT_TEXT, SESSION),
}
const COMBINATION = 'two-stores/1'

const INSTANCES: Readonly<Record<string, string>> = {
  'wsp-one': 'wsi_0123456789abcdefghjkmnpqrs',
  'wsp-two': 'wsi_1123456789abcdefghjkmnpqrs',
  'wsp-three': 'wsi_2123456789abcdefghjkmnpqrs',
}
export const workspace = (name: keyof typeof INSTANCES): ResourceRef => ({
  kind: WORKSPACE_KIND,
  identity: name,
  scope: { instance: INSTANCES[name]! },
})

const workspaces = createWorkspaceKind({
  async verify(_asker, at) {
    if (INSTANCES[at.workspace] !== at.instance) return { kind: 'not-permitted' }
    const instance = instanceId(at.instance)!
    return {
      kind: 'attachable',
      directory: `/work/${at.workspace}`,
      attachment: { instance, basis: loadBasis('basis') },
      evidence: evidence(at.workspace),
    }
  },
  reach: async (_asker, root) => ({ kind: 'read', value: { read: root, write: root } }),
  now: () => '2026-12-24T09:00:00.000Z',
})

type Held = Readonly<{ participants: readonly string[]; digest: string }>

function catalogOf(): Readonly<{ catalog: SqlMaterialCatalog; drb: Held; session: Held }> {
  const drb = drbSqlMaterials()
  const session = sessionStorageMaterials({ readOutputLimitBytes: 20 << 20 })
  const catalog: SqlMaterialCatalog = {
    catalogProtocol: 'sql-catalog/1',
    participants: [...drb.participants, ...session.participants],
    migrations: [...drb.migrations, ...session.migrations],
    readHandlers: [...drb.readHandlers, ...session.readHandlers],
    declaredCombinations: { tenant: null, system: null },
  }
  const digestOf = (participants: readonly string[]) => {
    const manifest = combinationManifest({ catalog, participants })
    if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
    return manifestDigest(manifest.manifest)
  }
  return {
    catalog,
    drb: {
      participants: [drbPersistenceParticipant],
      digest: digestOf([drbPersistenceParticipant]),
    },
    session: {
      participants: SESSION_LOG_PARTICIPANTS,
      digest: digestOf(SESSION_LOG_PARTICIPANTS),
    },
  }
}

/** Where a run stopped, and the disk as a kill or a power cut leaves it: a power cut takes what the session committed after its last sync. */
export type Stop = Readonly<{
  after: string
  by: 'kill' | 'power cut'
  answered: readonly string[]
  root: string
}>

export type TwoStores = Awaited<ReturnType<typeof openTwoStores>>

export function newRoot(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'two-stores-')))
}

/**
 * The DRBs of a tenant in its shared domain and one session in a domain of its own, over one real
 * provider, joined by the adapters the deployment uses. Every commit that landed since `watch` leaves
 * the disk as a kill and as a power cut would: opened again, nothing in memory is left.
 */
export async function openTwoStores(root: string) {
  const { catalog, drb, session } = catalogOf()
  const sessionFile = domainFileOf(root, SESSION_DOMAIN.transactionDomain)
  let sessionOnDisk = 0
  const created = await createSqliteStorage({
    // No checkpoint: what a session committed stays in its log, so a power cut is that log cut short.
    config: providerConfig(root, {
      walAutocheckpointPages: 100_000,
      checkpointIntervalMs: 3_600_000,
    }),
    materials: catalog,
    closeLeases: { admit: () => ({}), release: () => undefined },
    async syncLog(file) {
      if (file === sessionFile)
        sessionOnDisk = statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0
    },
  })
  if (created.kind !== 'created') throw new Error(created.problems.join('; '))
  const { storage: real, control } = created

  const stops: Stop[] = []
  const answered: string[] = []
  let watching = false
  const stopHere = (after: string) => {
    if (!watching) return
    for (const by of ['kill', 'power cut'] as const) {
      const copy = newRoot()
      execFileSync('cp', ['-r', `${root}/.`, copy])
      if (by === 'power cut')
        truncateSync(`${domainFileOf(copy, SESSION_DOMAIN.transactionDomain)}-wal`, sessionOnDisk)
      stops.push({ after, by, answered: [...answered], root: copy })
    }
  }
  const storage: SqlStorage = {
    database: real.database,
    registerCombination: input => real.registerCombination(input),
    query: identity => real.query(identity),
    read: (input, options) => real.read(input, options),
    async commit(request) {
      const result = await real.commit(request)
      if (result.kind === 'committed') {
        const { transactionDomain, operation } = request.identity
        stopHere(transactionDomain === DRB_DOMAIN.transactionDomain ? operation : 'session')
      }
      return result
    },
  }

  const register = async (domain: DomainRef, { participants, digest }: Held) => {
    const answer = await real.registerCombination({
      ...domain,
      combinationVersion: COMBINATION,
      manifestDigest: digest,
      participants: [...participants],
    })
    if (answer.kind !== 'registered') throw new Error(JSON.stringify(answer))
  }
  await register(DRB_DOMAIN, drb)
  await register(SESSION_DOMAIN, session)

  const port = createSessionStorage<unknown>({
    storage,
    domains: {
      resolve: async () => ({ kind: 'ready', entry: { tenant: TENANT_TEXT, domain: DRB_DOMAIN } }),
      snapshot: async () => ({
        kind: 'ready',
        value: { revision: '1', entries: [{ tenant: TENANT_TEXT, domain: DRB_DOMAIN }] },
      }),
    },
    ownerDomains: {
      session: async () => ({ kind: 'ready', domain: SESSION_DOMAIN }),
      slot: async () => ({ kind: 'unavailable', diagnostic: 'this fixture has no slot' }),
    },
    accessCheck: withMemberSubject(
      createPolicySessionAccessCheck(({ operation }) => ({
        kind: 'allowed',
        evidence: evidence(`access/${operation}`),
      })),
    ),
    cursorSigning: createFixedSessionCursorSigning(),
    sources: testingInputSources(),
    derived: testingDerivedInputs(),
    combination: { combinationVersion: COMBINATION, manifestDigest: session.digest },
  })
  const access = { principal: ASKER.principal, tenant: TENANT, session: sessionId(SESSION) }
  const workFacts = async () => {
    const work = await port.readWork(access)
    return 'failure' in work ? work : succeed(workFactsOf(work.ok))
  }

  const management: Pick<SessionManagement<unknown>, 'change'> = {
    async change({ principal: _principal, ...input }) {
      const command = { kind: 'change', input } as const
      const answer = await port.commit({ access, command, guards: [] })
      if ('ok' in answer) await followed()
      return answer
    },
  }
  const only = {
    session: access.session,
    lifecycle: 'dormant',
    lastActivityAt: '2026-12-24T09:00:00.000Z',
  }
  const services: DrbServices = createDrbServices({
    store: createSqlDrbStore({
      storage,
      bind: async () => ({
        transactionDomain: DRB_DOMAIN.transactionDomain,
        combinationVersion: COMBINATION,
        manifestDigest: drb.digest,
      }),
    }),
    kinds: kindsOf({ [WORKSPACE_KIND]: workspaces }),
    ports: () => ({
      consumers: sessionConsumers({
        system: ASKER.principal,
        directory: () =>
          ({
            list: async () => succeed({ items: [only], next: null, completeness: 'complete' }),
          }) as unknown as SessionDirectory<unknown>,
        readWork: workFacts,
        targets: drbTargetsOf(() => services),
        workspaces: () => undefined,
        management: () => management,
      }),
      subscriptions: undefined,
      handoffs: undefined,
      schedules: undefined,
      programCalls: undefined,
    }),
    clock: { now: () => new Date().toISOString() as Instant },
    mint: mintDrbId,
    kindTimeoutMs: 5000,
  })

  /** What the session side does after a commit of the session: tells DRB what it selects now. */
  async function followed() {
    const work = await workFacts()
    if ('failure' in work) return
    const { selection } = work.ok
    const to = selection.kind === 'drb' ? (selection.drb as DrbId) : null
    await services.use.moved(ASKER, SYSTEM, SESSION, to)
  }

  return {
    services,
    async createSession() {
      const command: SessionCommand = {
        kind: 'create',
        input: {
          tenant: TENANT,
          session: access.session,
          operation: operationId('create'),
          creation: creation(),
        },
      }
      const facts = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
      const answer = await port.commit({
        access,
        command,
        guards: [initializationFixtureGuard(facts)],
      })
      if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
      await control.sync()
    },
    /** From here every commit leaves two stops, and so does every answer. */
    watch() {
      watching = true
    },
    stops: stops as readonly Stop[],
    answer(what: string, outcome: Outcome<unknown>) {
      answered.push(`${what}: ${outcome.kind}`)
      stopHere(`the answer of ${what}`)
    },
    /** The passes a deployment makes when it is started again. */
    catchUp: () => services.close.idle(ASKER, SYSTEM),
    async standing() {
      const work = await workFacts()
      if ('failure' in work) throw new Error(JSON.stringify(work.failure))
      const { selection } = work.ok
      const selects = selection.kind === 'drb' ? selection.drb : null
      const read = await services.manage.list(ASKER, {
        state: 'open',
        text: '',
        limit: 100,
        unnamed: true,
      })
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      const open = read.value.drbs.map(each => each.id)
      return { selects, open, unused: open.filter(id => id !== selects) }
    },
    async close() {
      const closed = await control.close({ initiator: 'assembly' })
      if (closed.kind !== 'closed') throw new Error(JSON.stringify(closed))
    },
  }
}

export function dropRoots(roots: readonly string[]): void {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
}
