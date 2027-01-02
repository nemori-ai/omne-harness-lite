import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, statSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDrbServices } from '@omne-harness/drb'
import { kindsOf } from '@omne-harness/drb/testing'
import {
  readsOnly,
  selectedDrb,
  type Actor,
  type Asker,
  type AttachInput,
  type AttachOperation,
  type Consumers,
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
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import type { WorkspaceTargets } from '@omne-harness/session-access'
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
import { heldNow } from '@omne-harness/session-adapters/cordis'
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
import { drainOutbox } from '../../../src/rows/drb-notification/outbox.ts'
import { sessionConsumers } from '../../../src/rows/drb-session/consumers.ts'
import { sessionSide, type SessionStands } from '../../../src/rows/drb-session/session-side.ts'
import {
  drbDirectoryTargetsOf,
  drbTargetsOf,
  drbTenantOf,
} from '../../../src/rows/drb-session/targets.ts'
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

export type Place = 'one' | 'two' | 'three'
const NAMES = {
  one: `wsp_${'1'.repeat(26)}`,
  two: `wsp_${'2'.repeat(26)}`,
  three: `wsp_${'3'.repeat(26)}`,
} as const satisfies Record<Place, string>
const instanceOf = (workspace: string) => workspace.replace('wsp_', 'wsi_')
export const workspace = (name: Place): ResourceRef => ({
  kind: WORKSPACE_KIND,
  identity: NAMES[name],
  scope: { instance: instanceOf(NAMES[name]) },
})
const placeNamed = (text: string) =>
  (Object.keys(NAMES) as Place[]).find(name => NAMES[name] === text)!
function legalWorkspace(name: Place): WorkspaceId {
  const parsed = workspaceCodec.parse(NAMES[name])
  if (!parsed.ok) throw new Error(`no workspace ${name}`)
  return parsed.value
}

const workspaces = createWorkspaceKind({
  async verify(_asker, at) {
    const instance = instanceId(at.instance)!
    return {
      kind: 'attachable',
      directory: `/work/${placeNamed(at.workspace)}`,
      attachment: { instance, basis: loadBasis('basis') },
      evidence: evidence(at.workspace),
    }
  },
  place: async (_asker, directory) => ({
    kind: 'read',
    value: { directory, files: { read: directory, write: directory } },
  }),
  locate: async () => ({ kind: 'read', value: null }),
  brought: async () => null,
  now: () => '2026-12-24T09:00:00.000Z',
})

const attachable = (name: Place) =>
  ({
    kind: 'attachable',
    directory: `/work/${name}`,
    attachment: { instance: instanceOf(NAMES[name]), basis: 'basis' },
    attached: {
      workspace: NAMES[name],
      instance: instanceOf(NAMES[name]),
      name,
      writable: true,
    },
    basis: evidence(name),
  }) as const
const workspaceTargets: WorkspaceTargets = {
  check: async at => attachable(placeNamed(at.workspace.text)),
}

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

export type Standing = Readonly<{
  attached: string
  limited: boolean
  dangles: boolean
  unused: number
}>

/** Where a run stopped, and the disk as a kill or a power cut leaves it: a power cut takes what the session committed after its last sync. */
export type Stop = Readonly<{
  after: string
  by: Ending
  answered: readonly string[]
  root: string
}>

export type Ending = 'kill' | 'power cut'

/** What is left out, for a test that shows it is needed: `todo`, nobody finds what a session is still to select; `gate`, a session answers before its log is on disk; `key`, it is asked under another key each time. */
export type Flaw = 'todo' | 'gate' | 'key'

export type TwoStores = Awaited<ReturnType<typeof openTwoStores>>

export function newRoot(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'two-stores-')))
}

/**
 * The DRBs of a tenant in its shared domain and one session in a domain of its own, over one real
 * provider, joined by the adapters the deployment uses. Every commit that landed since `watch` leaves
 * the disk as a kill and as a power cut would: opened again, nothing in memory is left.
 */
export async function openTwoStores(root: string, flaw?: Flaw) {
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
  let watched = 0
  let watching: ((at: number, by: Ending) => boolean) | null = null
  const stopHere = (after: string) => {
    if (watching === null) return
    for (const by of ['kill', 'power cut'] as const) {
      if (!watching(watched++, by)) continue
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
  const onDisk = async () => {
    if (flaw === 'gate') return true
    const before = sessionOnDisk
    const synced = await control.sync({ tenant: TENANT_TEXT })
    if (sessionOnDisk !== before) stopHere('the session is on disk')
    return synced.kind === 'synced'
  }
  const change: SessionManagement<unknown>['change'] = async ({
    principal: _principal,
    ...input
  }) => port.commit({ access, command: { kind: 'change', input }, guards: [] })
  const side = sessionSide(
    {
      principalOf: async () => succeed(ASKER.principal),
      readWork: () => port.readWork(access),
      management: () => ({ change }),
      queryOperation: () => input => port.queryOperation(input),
      held: ({ principal, tenant }, snapshot) =>
        heldNow(
          {
            defaultDirectory: '/',
            targets: () => ({
              check: async ({ workspace: at }) => {
                const directory = `/work/${placeNamed(at.text)}`
                return {
                  kind: 'attachable',
                  directory,
                  files: { read: directory, write: directory },
                }
              },
            }),
            drbTargets: () => drbDirectoryTargetsOf(() => services),
          },
          { principal, tenant, snapshot },
        ),
      onDisk,
    },
    () => undefined,
  )
  const only = {
    session: access.session,
    lifecycle: 'dormant',
    lastActivityAt: '2026-12-24T09:00:00.000Z',
  }
  const adapted = sessionConsumers({
    system: ASKER.principal,
    directory: () =>
      ({
        // What it selects is asked of the session itself here: the directory of the release writes it down once it is on disk.
        list: async () => succeed({ items: [only], next: null, completeness: 'complete' }),
        listArchived: async () => succeed({ items: [], next: null, completeness: 'complete' }),
      }) as unknown as SessionDirectory<unknown>,
    session: side,
    targets: drbTargetsOf(() => services),
    workspaces: () => workspaceTargets,
  })
  let meanwhile: (() => Promise<unknown>) | null = null
  let asked = 0
  let last: AttachInput | null = null
  const consumers: Consumers = {
    ...adapted,
    async select(asker, by, consumer, to, request, seen, frees) {
      const between = meanwhile
      meanwhile = null
      await between?.()
      const key = flaw === 'key' ? `${request} ${String((asked += 1))}` : request
      const answer = await adapted.select(asker, by, consumer, to, key, seen, frees)
      stopHere(`the session answers ${answer.kind}`)
      if (answer.kind === 'done') await followed()
      return answer
    },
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
      consumers,
      subscriptions: undefined,
      handoffs: undefined,
      schedules: undefined,
      programCalls: undefined,
    }),
    clock: { now: () => new Date().toISOString() as Instant },
    mint: mintDrbId,
    kindTimeoutMs: 5000,
  })

  async function stands(): Promise<Extract<SessionStands, { kind: 'there' }>> {
    const read = await port.readWork(access)
    if ('failure' in read) throw new Error(JSON.stringify(read.failure))
    const stood = await sessionSide(
      {
        principalOf: async () => succeed(ASKER.principal),
        readWork: async () => read,
        management: () => undefined,
        queryOperation: () => undefined,
        held: async () => undefined,
        onDisk: async () => true,
      },
      () => undefined,
    ).stands(TENANT, access.session)
    if (stood.kind !== 'read' || stood.value.kind !== 'there')
      throw new Error(JSON.stringify(stood))
    return stood.value
  }

  /** What the session side does after a commit of the session: tells DRB what it selects now. */
  async function followed() {
    const { selected } = await stands()
    await services.use.moved(ASKER, SYSTEM, SESSION, selectedDrb(selected))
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
    sync: () => control.sync(),
    /** From here every commit, every time the log of the session is put on disk and every answer leaves a stop of each sort, or those of them that are asked for. */
    watch(which: (at: number, by: Ending) => boolean = () => true) {
      watched = 0
      watching = which
    },
    stops: stops as readonly Stop[],
    /** The next time the session is asked to select, this comes first. */
    before(run: () => Promise<unknown>) {
      meanwhile = run
    },
    async change(
      operation: AttachOperation,
      request: string,
      by: Actor = PERSON,
      frees?: readonly string[],
    ) {
      const now = await services.attached.read(ASKER, SESSION)
      if (now.kind !== 'done') return now
      const input = {
        operation,
        request,
        seen: now.value.seen,
        ...(frees === undefined ? {} : { frees }),
      }
      last = input
      const answer = await services.attached.change(ASKER, by, SESSION, input)
      answered.push(`${request}: ${answer.kind}`)
      stopHere(`the answer to ${request}`)
      return answer
    },
    /** What the last change was asked with, for asking it again where it stopped. */
    last: () => last!,
    again: (input: AttachInput, by: Actor = PERSON) =>
      services.attached.change(ASKER, by, SESSION, input),
    /** A person has the session work in one place by itself, by the session's own operation. */
    async switchTo(name: Place, request: string): Promise<Outcome<unknown>> {
      const { attachment, attached, basis } = attachable(name)
      const answer = await change({
        ...access,
        operation: operationId(request),
        declaration: {
          kind: 'workspace',
          value: legalWorkspace(name),
          workspaceAttachment: attachment as never,
          attached: [attached],
          basis,
          by: { who: 'person', session: 'this' },
        },
      })
      if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
      await onDisk()
      await followed()
      answered.push(`${request}: done`)
      stopHere(`the answer to ${request}`)
      return { kind: 'done', value: null }
    },
    /** What a deployment does when it is started again: what is owed is handed over, then the pass over every DRB. */
    async recover() {
      const seen: DrbServices['outbox'] = {
        ...services.outbox,
        async pending(tenant) {
          const read = await services.outbox.pending(tenant)
          if (read.kind !== 'read' || flaw !== 'todo') return read
          return { ...read, value: read.value.filter(item => item.kind !== 'select') }
        },
      }
      const reads = {
        services: () => ({ ...services, outbox: seen }),
        sending: () => undefined,
        conversation: async (_tenant: string, session: string) => session,
      }
      await drainOutbox(reads, TENANT_TEXT)
      const swept = await services.close.idle(ASKER, SYSTEM)
      if (swept.kind !== 'done') throw new Error(JSON.stringify(swept))
      return swept.value
    },
    /** What the session has, whether anything limits it, and the DRBs that are listed though it does not select them. */
    async standing(): Promise<Standing> {
      const { selected } = await stands()
      const now = await services.attached.read(ASKER, SESSION)
      if (now.kind !== 'done') throw new Error(JSON.stringify(now))
      const read = await services.manage.list(ASKER, {
        state: 'open',
        text: '',
        limit: 100,
        unnamed: true,
      })
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      const open = read.value.drbs.map(each => each.id)
      const drb = selectedDrb(selected)
      return {
        attached: now.value.places
          .map(({ ref }) => `${placeNamed(ref.identity)}${readsOnly(ref) ? ' (read)' : ''}`)
          .join(', '),
        limited: selected.kind !== 'none' || selected.emptied,
        dangles: drb !== null && !open.includes(drb),
        unused: open.filter(id => id !== drb).length,
      }
    },
    /** The marks a person would see now. */
    async held() {
      const now = await services.attached.read(ASKER, SESSION)
      if (now.kind !== 'done') throw new Error(JSON.stringify(now))
      return now.value.held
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
