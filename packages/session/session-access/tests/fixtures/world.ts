import type { HistorySearch, Language, Reworded } from '@omne-harness/session-search'
import type {
  InProcessAnswer,
  InProcessCall,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import { inProcessPrincipalAuthority, type ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  accountCodec,
  accountEquals,
  organizationCodec,
  tenant,
  tenantCodec,
  type AccountId,
  type TenantId,
} from '@omne-harness/legal-identity'
import type {
  SessionObservation,
  SessionObservationEnd,
  SessionObservationFrame,
} from '@omne-harness/session-observation'
import type {
  MentionPlace,
  MentionsAsked,
  MentionSearch,
  SessionAccess,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { createSessionContribution } from '../../src/contribution.ts'
import type {
  DefinitionResolver,
  ModelTargetCheck,
  ModelTargets,
  WorkspaceTargetCheck,
  WorkspaceTargets,
  PermissionModeReading,
  PrincipalFacts,
  RequestJournal,
  ResolvedDefinition,
  RunFailureCauses,
  SearchRereading,
  SearchRewording,
  RunFailureReading,
  SessionAccessSettings,
  SessionListing,
  SessionListPage,
  SessionListChanges,
  SessionPermissionModes,
  TargetTenantPrincipals,
  DrbTargetCheck,
  DrbTargets,
  ResourceSelectionReading,
  ResourceSelections,
  LoopSelectionReading,
  LoopSelections,
  OpenedWork,
  SessionSetting,
  SessionDenial,
  SessionDenials,
  SessionSettings,
  LoopTargetCheck,
  LoopTargets,
} from '../../src/ports.ts'
import { createRequestDrain, type RequestDrain } from '../../src/request-drain.ts'
import type { QueuedRequest } from '../../src/request-queue.ts'
import { admitRequest } from '../../src/send-input.ts'
import { createJournalDouble, type JournalDouble } from './journal-double.ts'
import { createSessionDouble, type SessionDouble } from './session-double.ts'

export const DEFINITION = 'assistant'
export const DEFAULT_DEFINITION = 'coding'

/** One that is only handed work: no person starts a session with it. */
export const HANDED_DEFINITION = 'reviewer'
export const INITIAL_MODEL_SELECTION = {
  name: 'fixture/model',
  basis: { owner: 'fixture', record: 'model-selection', revision: '1', digest: 'sha256:selection' },
} as const

function definitionOf(name: string): ResolvedDefinition {
  return {
    type: name === HANDED_DEFINITION ? 'non-master' : 'master',
    candidate: { owner: 'fixture', name: `${name}@1`, revision: '1', digest: `sha256:${name}` },
    execution: { owner: 'fixture', name: 'execution', revision: '1', digest: 'sha256:execution' },
    entryContract: { owner: 'fixture', name: 'entry', revision: '1', digest: 'sha256:entry' },
    tenantDefaults: {
      owner: 'fixture',
      name: 'defaults',
      revision: '1',
      digest: 'sha256:defaults',
    },
    initialModelSelection: INITIAL_MODEL_SELECTION,
  }
}

export const resolveDefinition = (name: string) =>
  [DEFINITION, DEFAULT_DEFINITION, HANDED_DEFINITION].includes(name)
    ? definitionOf(name)
    : undefined

export type FixtureLogin = Readonly<{
  account: AccountId
  loginText: string
  tenant: TenantId
  tenantText: string
}>

function parsed<T>(result: { ok: true; value: T } | { ok: false }, text: string): T {
  if (!result.ok) throw new Error(`fixture ${text} did not parse`)
  return result.value
}

const BODY = 'abcdefghjkmnpqrstvwxyz2345'

export function fixtureLogin(letter: string, loginText = `login-${letter}`): FixtureLogin {
  const suffix = `${letter}${BODY.slice(1)}`
  const account = parsed(accountCodec.parse(`acc_${suffix}`), suffix)
  const organization = parsed(organizationCodec.parse(`org_${suffix}`), suffix)
  const minted = tenant(organization, account)
  const tenantText = tenantCodec.encode(minted)
  if (!tenantText.ok) throw new Error('fixture tenant did not encode')
  return { account, loginText, tenant: minted, tenantText: tenantText.value }
}

export function loginIdentity(login: FixtureLogin): LoginIdentity {
  return login as unknown as LoginIdentity
}

export function memberKey(target: TenantId): string {
  return `${target.organization.text}/${target.account.text}`
}

export type ListingScript =
  | Readonly<{ ok: SessionListPage }>
  | Readonly<{ refused: 'invalid' | 'denied' | 'basis-unavailable' }>
  | 'throw'

export type ListingCall =
  | Parameters<SessionListing['list']>[0]
  | Parameters<SessionListing['listArchived']>[0]

export type CauseScript = RunFailureReading | 'throw'

export type CauseCall = Parameters<RunFailureCauses['read']>[0]

export type ModeScript = PermissionModeReading | 'throw'

export type ObservationScript =
  | Readonly<{
      kind: 'opened'
      frames: readonly SessionObservationFrame[]
      end?: SessionObservationEnd
    }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable' }>

type Port =
  | 'faces'
  | 'observation'
  | 'definitions'
  | 'listing'
  | 'searching'
  | 'rewording'
  | 'rereading'
  | 'causes'
  | 'permissionModes'
  | 'listChanges'
  | 'modelTargets'
  | 'workspaceTargets'
  | 'drbTargets'
  | 'resourceSelections'
  | 'loopTargets'
  | 'loopSelections'
  | 'openedWork'
  | 'sessionSettings'
  | 'denials'
  | 'mentions'

type RewordCall = Parameters<SearchRewording['reword']>[0]
type RereadCall = Parameters<SearchRereading['reread']>[0]
type SearchCall = Parameters<HistorySearch<Principal>['search']>[0]
type SearchScript = Awaited<ReturnType<HistorySearch<Principal>['search']>> | 'throw'

export type TargetScript = ModelTargetCheck | 'throw'
export type TargetCall = Parameters<ModelTargets['check']>[0]
export type WorkspaceScript = WorkspaceTargetCheck | 'throw'
export type WorkspaceCall = Parameters<WorkspaceTargets['check']>[0]
export type DrbScript = DrbTargetCheck | 'throw'
export type DrbCall = Parameters<DrbTargets['check']>[0]

/** The judgment a selectable loop answers with, and the definition a session of these tests runs. */
export const LOOP_BASIS = {
  owner: 'fixture-loops',
  record: 'careful',
  revision: '3',
  digest: 'sha256:careful',
}
export const SESSION_DEFINITION = {
  owner: 'fixture',
  name: 'assistant@1',
  revision: '1',
  digest: 'sha256:assistant',
}

/** The basis a selectable target answers with in these tests. */
export const WORKSPACE = 'wsp_00000000000000000000000001'
export const WORKSPACE_INSTANCE = 'wsi_00000000000000000000000001'
export const WORKSPACE_DIRECTORY = '/srv/blog'
export const WORKSPACE_ATTACHMENT = { instance: WORKSPACE_INSTANCE, basis: 'unpinned' }
/** The instance as its owner names it at the check. */
export const WORKSPACE_ATTACHED = {
  workspace: WORKSPACE,
  instance: WORKSPACE_INSTANCE,
  name: 'blog',
  writable: true,
}
export const WORKSPACE_BASIS = {
  owner: 'workspace',
  record: `${WORKSPACE}/${WORKSPACE_INSTANCE}`,
  revision: '1',
  digest: 'b'.repeat(64),
}
export const DRB = 'drb_00000000000000000000000001'
export const DRB_DIRECTORY = '/srv/drb/repo'
export const DRB_SELECTED = { drb: DRB, basis: 'drb-revision-3' }
export const DRB_ATTACHED = [
  WORKSPACE_ATTACHED,
  { ...WORKSPACE_ATTACHED, instance: 'wsi_notes', name: 'notes', writable: false },
]
export const DRB_BASIS = { owner: 'drb', record: DRB, revision: '3', digest: 'c'.repeat(64) }
export const TARGET_BASIS = {
  owner: 'model-profiles',
  record: 'anthropic/claude-sonnet-5',
  revision: '1',
  digest: 'a'.repeat(64),
}

type MentionAnswers = Readonly<{
  find: Awaited<ReturnType<MentionSearch<Principal>['find']>> | 'throw'
  locate: Awaited<ReturnType<MentionSearch<Principal>['locate']>> | 'throw'
}>

export type SelectionScript = ResourceSelectionReading | 'throw'
export type LoopCheckAnswer = LoopTargetCheck | 'throw'
export type LoopCall = Parameters<LoopTargets['check']>[0]
export type LoopSelectionScript = LoopSelectionReading | 'throw'

export type World = Readonly<{
  /** Tells who observes the tenant's list that it changed. */
  listChanged(tenant: string): void
  observedLists(): readonly string[]
  session: SessionDouble
  /** What the resource selection port answers from now on. */
  holdSelection(next: SelectionScript): void
  /** Who asked the resource selection port, in order. */
  selectionReads(): readonly SessionAccess<Principal>[]
  issue(login: FixtureLogin, target?: TenantId): Principal
  refuseTargets(refusal: 'denied' | 'basis-unavailable' | 'throw' | undefined): void
  refuseResumes(refusal: 'denied' | 'basis-unavailable' | 'throw' | undefined): void
  breakFacts(fault: 'throw' | 'undescribed' | undefined): void
  useDefinitions(resolver: DefinitionResolver): void
  resumes(): readonly Readonly<{ tenant: string; login: string }>[]
  remove(port: Port): void
  put(port: Port): void
  journal: JournalDouble
  requests: RequestDrain
  admissions(): readonly QueuedRequest[]
  restart(): void
  listing: Readonly<{
    calls(): readonly ListingCall[]
    answer(script: ListingScript): void
    places(): readonly Parameters<SessionListing['place']>[0][]
    place(script: Awaited<ReturnType<SessionListing['place']>> | 'throw'): void
  }>
  searching: Readonly<{
    calls(): readonly SearchCall[]
    answer(script: SearchScript): void
    speak(languages: readonly Language[] | null | 'throw'): void
  }>
  rewording: Readonly<{
    calls(): readonly RewordCall[]
    answer(reworded: Reworded | null | 'throw'): void
  }>
  rereading: Readonly<{
    calls(): readonly RereadCall[]
    /** How many it reads, and in what order it gives them. */
    answer(reads: number | 'throw', order?: readonly number[] | null | 'throw'): void
  }>
  causes: Readonly<{
    calls(): readonly CauseCall[]
    answer(script: CauseScript): void
  }>
  targets: Readonly<{
    calls(): readonly TargetCall[]
    answer(script: TargetScript): void
  }>
  workspaces: Readonly<{
    calls(): readonly WorkspaceCall[]
    answer(script: WorkspaceScript): void
  }>
  /** The DRB target port: who asked it, and what it answers from now on. */
  drbs: Readonly<{
    calls(): readonly DrbCall[]
    answer(script: DrbScript): void
  }>
  /** The loop target port: who asked it, and what it answers from now on. */
  loops: Readonly<{
    calls(): readonly LoopCall[]
    answer(script: LoopCheckAnswer): void
  }>
  /** The loop selection port: who read it, and what it answers from now on. */
  loopReads: Readonly<{
    calls(): readonly SessionAccess<Principal>[]
    answer(script: LoopSelectionScript): void
  }>
  modes: Readonly<{
    calls(): readonly SessionAccess<Principal>[]
    answer(script: ModeScript): void
  }>
  script(script: ObservationScript): void
  opens(): readonly SessionAccess<Principal>[]
  openedWorks: readonly SessionAccess<Principal>[]
  holdSettings(next: readonly SessionSetting[] | undefined | 'throw'): void
  holdDenials(next: readonly SessionDenial[]): void
  /** What was looked for, and by which session. */
  mentionCalls: readonly Readonly<{
    access: SessionAccess<Principal>
    asked: MentionsAsked | MentionPlace
  }>[]
  holdMentions(answers: Partial<MentionAnswers>): void
  holdWork(answer: Awaited<ReturnType<OpenedWork>>): void
  closed(): boolean
  contribution: ReturnType<typeof createSessionContribution>
}>

export function createWorld(
  {
    defaultDefinition,
    ...settings
  }: Partial<SessionAccessSettings> & Readonly<{ defaultDefinition?: string }> = {},
  journal?: RequestJournal,
): World {
  const members = new Map<string, Set<string>>()
  const session = createSessionDouble({ members })
  const authority = inProcessPrincipalAuthority()
  const system = authority.issuer.issueSystem({ component: 'session-access-fixture' })
  if ('failure' in system) throw new Error('fixture system principal not issued')
  let refusal: 'denied' | 'basis-unavailable' | 'throw' | undefined
  let resumeRefusal: 'denied' | 'basis-unavailable' | 'throw' | undefined
  let factsFault: 'throw' | 'undescribed' | undefined
  let resolver: DefinitionResolver = resolveDefinition
  const resumes: { tenant: string; login: string }[] = []
  const admissions: QueuedRequest[] = []
  const store = createJournalDouble()
  const removed = new Set<string>()
  let scripted: ObservationScript = { kind: 'opened', frames: [], end: 'refresh-exhausted' }
  const opens: SessionAccess<Principal>[] = []
  let closed = false
  const listingCalls: ListingCall[] = []
  let listed: ListingScript = { ok: { items: [], next: null, completeness: 'complete' } }
  const causeCalls: CauseCall[] = []
  let caused: CauseScript = { kind: 'none' }
  const targetCalls: TargetCall[] = []
  let targeted: TargetScript = { kind: 'selectable', credential: 'available', basis: TARGET_BASIS }

  const issue = (login: FixtureLogin, target: TenantId = login.tenant): Principal => {
    const key = memberKey(target)
    members.set(key, (members.get(key) ?? new Set()).add(login.account.text))
    const issued = authority.issuer.issueActingForTenant({
      actor: system.ok,
      tenant: target,
      work: { owner: 'identity-login', work: login.loginText },
    })
    if ('failure' in issued) throw new Error('fixture principal not issued')
    return issued.ok as unknown as Principal
  }

  const principals: TargetTenantPrincipals = {
    async actingFor(login, tenantText) {
      if (refusal === 'throw') throw new Error('identity fault')
      if (refusal !== undefined) return { refused: refusal }
      const caller = login as unknown as FixtureLogin
      const target = tenantCodec.parse(tenantText)
      if (!target.ok || !accountEquals(target.value.account, caller.account))
        return { refused: 'denied' }
      return { ok: issue(caller, target.value) }
    },
    async resume(tenantText, loginText) {
      resumes.push({ tenant: tenantText, login: loginText })
      if (resumeRefusal === 'throw') throw new Error('identity fault')
      if (resumeRefusal !== undefined) return { refused: resumeRefusal }
      const target = tenantCodec.parse(tenantText)
      if (!target.ok) return { refused: 'denied' }
      const { account } = target.value
      return { ok: issue({ account, loginText, tenant: target.value, tenantText }) }
    },
  }

  const facts: PrincipalFacts = {
    describe(principal) {
      if (factsFault === 'throw') throw new Error('identity fault')
      if (factsFault === 'undescribed') return undefined
      const acting = principal as unknown as ActingForTenantPrincipal
      if (acting.kind !== 'acting-for-tenant' || acting.work.owner !== 'identity-login')
        return undefined
      return { tenant: acting.tenant, account: acting.tenant.account.text, login: acting.work.work }
    },
  }

  const observation: SessionObservation<Principal> = {
    async open({ access, signal }) {
      opens.push(access)
      const script = scripted
      if (script.kind !== 'opened') return script
      const frames = async function* (): AsyncGenerator<
        SessionObservationFrame,
        SessionObservationEnd | undefined
      > {
        try {
          for (const frame of script.frames) yield frame
          if (script.end !== undefined) return script.end
          await new Promise<void>(resolve => {
            if (signal.aborted) return resolve()
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
          return undefined
        } finally {
          closed = true
        }
      }
      return { kind: 'opened', frames: frames() }
    },
  }

  const read = async (call: ListingCall) => {
    listingCalls.push(call)
    if (listed === 'throw') throw new Error('directory fault')
    return listed
  }
  type PlaceScript = Awaited<ReturnType<SessionListing['place']>> | 'throw'
  let placed: PlaceScript = { refused: 'basis-unavailable' }
  const placeCalls: Parameters<SessionListing['place']>[0][] = []
  const listing: SessionListing = {
    list: read,
    listArchived: read,
    place: async input => {
      placeCalls.push(input)
      if (placed === 'throw') throw new Error('directory fault')
      return placed
    },
  }

  const searchCalls: SearchCall[] = []
  let searched: SearchScript = {
    ok: {
      hits: [],
      next: null,
      complete: true,
      incomplete: null,
      nowhere: [],
      unplaced: 0,
    },
  }
  let languages: readonly Language[] | null | 'throw' = ['English']
  const searching: HistorySearch<Principal> = {
    async search(call) {
      searchCalls.push(call)
      if (searched === 'throw') throw new Error('search fault')
      return searched
    },
    async languages() {
      if (languages === 'throw') throw new Error('languages fault')
      return languages
    },
  }

  const rewordCalls: RewordCall[] = []
  let reworded: Reworded | null | 'throw' = { words: [], said: [] }
  const rewording: SearchRewording = {
    async reword(call) {
      rewordCalls.push(call)
      if (reworded === 'throw') throw new Error('rewording fault')
      return reworded
    },
  }

  const rereadCalls: RereadCall[] = []
  let reads: number | 'throw' = 0
  let order: readonly number[] | null | 'throw' = null
  const rereading: SearchRereading = {
    async reads() {
      if (reads === 'throw') throw new Error('settings fault')
      return reads
    },
    async reread(call) {
      rereadCalls.push(call)
      if (order === 'throw') throw new Error('rereading fault')
      return order
    },
  }

  const causes: RunFailureCauses = {
    async read(call) {
      causeCalls.push(call)
      if (caused === 'throw') throw new Error('agent journal fault')
      return caused
    },
  }

  const modelTargets: ModelTargets = {
    async check(call) {
      targetCalls.push(call)
      if (targeted === 'throw') throw new Error('model profiles fault')
      return targeted
    },
  }

  const workspaceCalls: WorkspaceCall[] = []
  let attached: WorkspaceScript = {
    kind: 'attachable',
    directory: WORKSPACE_DIRECTORY,
    attachment: WORKSPACE_ATTACHMENT,
    attached: WORKSPACE_ATTACHED,
    basis: WORKSPACE_BASIS,
  }
  const workspaceTargets: WorkspaceTargets = {
    async check(call) {
      workspaceCalls.push(call)
      if (attached === 'throw') throw new Error('workspace fault')
      return attached
    },
  }

  const drbCalls: DrbCall[] = []
  let drbChecked: DrbScript = {
    kind: 'selectable',
    selected: DRB_SELECTED,
    attached: DRB_ATTACHED,
    basis: DRB_BASIS,
    directory: DRB_DIRECTORY,
  }
  const drbTargets: DrbTargets = {
    async check(call) {
      drbCalls.push(call)
      if (drbChecked === 'throw') throw new Error('drb fault')
      return drbChecked
    },
  }

  const loopCalls: LoopCall[] = []
  let loopChecked: LoopCheckAnswer = { kind: 'selectable', basis: LOOP_BASIS }
  const loopTargets: LoopTargets = {
    async check(call) {
      loopCalls.push(call)
      if (loopChecked === 'throw') throw new Error('loop targets fault')
      return loopChecked
    },
  }
  const loopReadCalls: SessionAccess<Principal>[] = []
  let loopHeld: LoopSelectionScript = {
    kind: 'read',
    loop: null,
    selected: 'none',
    revision: '1',
    definition: SESSION_DEFINITION,
  }
  const mentionCalls: { access: SessionAccess<Principal>; asked: MentionsAsked | MentionPlace }[] =
    []
  let mentionAnswers: MentionAnswers = {
    find: { kind: 'found', sources: [] },
    locate: { kind: 'located', found: null },
  }
  const mentions: MentionSearch<Principal> = {
    async find(access, asked) {
      mentionCalls.push({ access, asked })
      if (mentionAnswers.find === 'throw') throw new Error('no answer')
      return mentionAnswers.find
    },
    async locate(access, asked) {
      mentionCalls.push({ access, asked })
      if (mentionAnswers.locate === 'throw') throw new Error('no answer')
      return mentionAnswers.locate
    },
  }
  const openedWorks: SessionAccess<Principal>[] = []
  let work: Awaited<ReturnType<OpenedWork>> = {
    ok: { run: { kind: 'idle' } } as unknown as WorkSnapshot,
  }
  const openedWork: OpenedWork = async access => {
    openedWorks.push(access)
    return work
  }
  let openToSession: readonly SessionSetting[] | undefined | 'throw' = []
  const sessionSettings: SessionSettings = {
    async read() {
      if (openToSession === 'throw') throw new Error('settings fault')
      return openToSession
    },
  }
  let deniedHere: readonly SessionDenial[] = []
  const denials: SessionDenials = { read: () => deniedHere }
  const loopSelections: LoopSelections = {
    async read(access) {
      loopReadCalls.push(access)
      if (loopHeld === 'throw') throw new Error('loop selections fault')
      return loopHeld
    },
  }

  const modeCalls: SessionAccess<Principal>[] = []
  const selectionCalls: SessionAccess<Principal>[] = []
  let held: SelectionScript = {
    kind: 'read',
    selection: { kind: 'none', why: 'never' },
    directory: { state: 'default', directory: '/srv/default' },
    attached: [],
    revision: '1',
  }
  const resourceSelections: ResourceSelections = {
    async read(access) {
      selectionCalls.push(access)
      if (held === 'throw') throw new Error('selections fault')
      return held
    },
  }

  let moded: ModeScript = { kind: 'read', mode: 'bypass-permissions', revision: '0' }
  const permissionModes: SessionPermissionModes = {
    async read(access) {
      modeCalls.push(access)
      if (moded === 'throw') throw new Error('modes fault')
      return moded
    },
  }

  const listeners = new Map<string, Parameters<SessionListChanges['subscribe']>[1]>()
  const listChanges: SessionListChanges = {
    subscribe(tenant, listener) {
      listeners.set(tenant, listener)
      return () => void listeners.delete(tenant)
    },
  }

  const faces = () => (removed.has('faces') ? undefined : session.faces)
  /** The entry's in-process call as the world gives it: the session protocol's own handler, for the login the queue kept. */
  const perform = async (call: InProcessCall): Promise<InProcessAnswer> => {
    const operations = assembled.contribution.operations as Record<string, unknown>
    const handler = Object.hasOwn(operations, call.operation)
      ? (operations[call.operation] as (
          c: unknown,
          b: unknown,
        ) => Promise<{ outcome: string; body?: unknown }>)
      : undefined
    if (call.protocol.name !== 'session' || handler === undefined)
      return { kind: 'not-executed', reason: 'not-offered' }
    const tenant = tenantCodec.parse(call.tenant)
    if (!tenant.ok) return { kind: 'answered', outcome: 'denied', body: undefined }
    const login = {
      account: tenant.value.account,
      loginText: call.login,
      tenant: tenant.value,
      tenantText: call.tenant,
    }
    const signal = new AbortController().signal
    const answer = await handler({ principal: login, messageId: call.id, signal }, call.body)
    return { kind: 'answered', outcome: answer.outcome, body: answer.body }
  }
  const complete: SessionAccessSettings = {
    maxPageBytes: 65536,
    historyKinds: ['message.user', 'message.assistant'],
    defaultListLimit: 50,
    maxListLimit: 50,
    requestQueueLimit: 8,
    requestRetryDelaysMs: [1],
    ...settings,
  }

  const assemble = (opened: RequestJournal) => {
    const requests = createRequestDrain({
      journal: opened,
      admit: request => {
        admissions.push(request)
        return admitRequest({ principals, facts, faces, perform }, request)
      },
      limit: complete.requestQueueLimit,
      retryDelaysMs: complete.requestRetryDelaysMs,
    })
    const contribution = createSessionContribution({
      faces,
      observation: () => (removed.has('observation') ? undefined : observation),
      definitions: () => (removed.has('definitions') ? undefined : resolver),
      listing: () => (removed.has('listing') ? undefined : listing),
      searching: () => (removed.has('searching') ? undefined : searching),
      rewording: () => (removed.has('rewording') ? undefined : rewording),
      rereading: () => (removed.has('rereading') ? undefined : rereading),
      causes: () => (removed.has('causes') ? undefined : causes),
      modelTargets: () => (removed.has('modelTargets') ? undefined : modelTargets),
      workspaceTargets: () => (removed.has('workspaceTargets') ? undefined : workspaceTargets),
      drbTargets: () => (removed.has('drbTargets') ? undefined : drbTargets),
      resourceSelections: () =>
        removed.has('resourceSelections') ? undefined : resourceSelections,
      loopTargets: () => (removed.has('loopTargets') ? undefined : loopTargets),
      loopSelections: () => (removed.has('loopSelections') ? undefined : loopSelections),
      openedWork: () => (removed.has('openedWork') ? undefined : openedWork),
      sessionSettings: () => (removed.has('sessionSettings') ? undefined : sessionSettings),
      denials: () => (removed.has('denials') ? undefined : denials),
      mentions: () => (removed.has('mentions') ? undefined : mentions),
      keptValues: () => undefined,
      permissionModes: () => (removed.has('permissionModes') ? undefined : permissionModes),
      listChanges: () => (removed.has('listChanges') ? undefined : listChanges),
      principals,
      facts,
      defaultDefinition: () => defaultDefinition,
      settings: complete,
      requests,
    })
    return { requests, contribution }
  }
  let assembled = assemble(journal ?? store.open())

  return {
    openedWorks,
    holdSettings: next => void (openToSession = next),
    holdDenials: next => void (deniedHere = next),
    mentionCalls,
    holdMentions: next => {
      mentionAnswers = { ...mentionAnswers, ...next }
    },
    holdWork: (next: typeof work) => {
      work = next
    },
    listChanged: (tenant: string) => listeners.get(tenant)?.changed(),
    observedLists: () => [...listeners.keys()],
    session,
    issue,
    refuseTargets: next => {
      refusal = next
    },
    holdSelection: next => {
      held = next
    },
    selectionReads: () => [...selectionCalls],
    refuseResumes: next => {
      resumeRefusal = next
    },
    breakFacts: next => {
      factsFault = next
    },
    useDefinitions: next => {
      resolver = next
    },
    resumes: () => [...resumes],
    remove: port => {
      removed.add(port)
    },
    put: port => {
      removed.delete(port)
    },
    journal: store,
    get requests() {
      return assembled.requests
    },
    admissions: () => [...admissions],
    restart: () => {
      assembled.requests.stop()
      assembled = assemble(store.open())
    },
    listing: {
      calls: () => [...listingCalls],
      answer: next => {
        listed = next
      },
      places: () => [...placeCalls],
      place: next => {
        placed = next
      },
    },
    rereading: {
      calls: () => [...rereadCalls],
      answer: (many, given = null) => {
        reads = many
        order = given
      },
    },
    rewording: {
      calls: () => [...rewordCalls],
      answer: next => {
        reworded = next
      },
    },
    searching: {
      calls: () => [...searchCalls],
      answer: next => {
        searched = next
      },
      speak: next => {
        languages = next
      },
    },
    causes: {
      calls: () => [...causeCalls],
      answer: next => {
        caused = next
      },
    },
    targets: {
      calls: () => [...targetCalls],
      answer: next => {
        targeted = next
      },
    },
    workspaces: {
      calls: () => [...workspaceCalls],
      answer: next => {
        attached = next
      },
    },
    drbs: {
      calls: () => [...drbCalls],
      answer: next => {
        drbChecked = next
      },
    },
    loops: {
      calls: () => [...loopCalls],
      answer: next => {
        loopChecked = next
      },
    },
    loopReads: {
      calls: () => [...loopReadCalls],
      answer: next => {
        loopHeld = next
      },
    },
    modes: {
      calls: () => [...modeCalls],
      answer: next => {
        moded = next
      },
    },
    script: next => {
      scripted = next
    },
    opens: () => [...opens],
    closed: () => closed,
    get contribution() {
      return assembled.contribution
    },
  }
}
