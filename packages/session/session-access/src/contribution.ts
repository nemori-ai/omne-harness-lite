import { createChangeObservation } from '@omne-harness/access-cordis-contract'
import type {
  AccessContribution,
  EndOf,
  FrameOf,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { MentionSearch, SessionId } from '@omne-harness/session-contract'
import type {
  SessionObservation,
  SessionObservationEnd,
  SessionObservationFrame,
} from '@omne-harness/session-observation'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { HistorySearch } from '@omne-harness/session-search'
import { tenantTextOf } from './derivation.ts'
import { entryPart } from './entry-part.ts'
import { describedBy, UNAVAILABLE, type Admitted, type Refusal, type Target } from './answers.ts'
import { cancelRun } from './cancel-run.ts'
import { createSession, queryCreateSession } from './create-session.ts'
import { retryRun } from './retry-run.ts'
import { reloadSession } from './reload-session.ts'
import { compactSession } from './compact-session.ts'
import { takeBackInput } from './take-back-input.ts'
import { withdrawInput } from './withdraw-input.ts'
import { backgroundCall, listBackgroundCalls } from './background-calls.ts'
import { readModelSelection, selectModel } from './select-model.ts'
import { readResourceSelection, selectResource } from './select-resource.ts'
import { readLoopSelection, selectLoop } from './select-loop.ts'
import { stopCall } from './stop-call.ts'
import { archiveSession, unarchiveSession } from './archive.ts'
import type {
  DefinitionResolver,
  PrincipalFacts,
  ModelTargets,
  WorkspaceTargets,
  ResourceSelections,
  DrbTargets,
  KeptValues,
  LoopSelections,
  OpenedWork,
  SessionSettings,
  LoopTargets,
  RunFailureCauses,
  SessionAccessFaces,
  SessionAccessSettings,
  SessionListChanges,
  SessionListing,
  SessionPermissionModes,
  TargetTenantPrincipals,
} from './ports.ts'
import { changePermissionMode, readPermissionMode } from './permission-mode.ts'
import { pinSession } from './pin-session.ts'
import { listSessionSettings, setSessionSetting } from './session-settings.ts'
import { renameSession } from './rename-session.ts'
import { readCallRecord } from './read-call-record.ts'
import { readHistoryEntry } from './read-history-entry.ts'
import { listDeliveredFiles } from './list-delivered-files.ts'
import { readTouchedFile } from './read-touched-file.ts'
import { locateMention, searchMentions } from './find-mentions.ts'
import { readHistory } from './read-history.ts'
import { sessionReadOperations } from './intake-reads.ts'
import type { RequestDrain } from './request-drain.ts'
import { tenantReadOperations } from './tenant-reads.ts'
import { interruptInput, querySendInput, sendInput } from './send-input.ts'

export type SessionContributionInput = Readonly<{
  faces: () => SessionAccessFaces | undefined
  observation: () => SessionObservation<Principal> | undefined
  definitions: () => DefinitionResolver | undefined
  defaultDefinition: () => string | undefined
  listing: () => SessionListing | undefined
  searching: () => HistorySearch<Principal> | undefined
  causes: () => RunFailureCauses | undefined
  modelTargets: () => ModelTargets | undefined
  workspaceTargets: () => WorkspaceTargets | undefined
  drbTargets: () => DrbTargets | undefined
  resourceSelections: () => ResourceSelections | undefined
  loopTargets: () => LoopTargets | undefined
  loopSelections: () => LoopSelections | undefined
  openedWork: () => OpenedWork | undefined
  sessionSettings: () => SessionSettings | undefined
  mentions: () => MentionSearch<Principal> | undefined
  keptValues: () => KeptValues | undefined
  permissionModes: () => SessionPermissionModes | undefined
  listChanges: () => SessionListChanges | undefined
  principals: TargetTenantPrincipals
  facts: PrincipalFacts
  settings: SessionAccessSettings
  requests: Pick<RequestDrain, 'enqueue' | 'isQueued'>
}>

type ObserveSessions = SessionProtocol['observations']['observe-sessions']
type ObserveSession = SessionProtocol['observations']['observe-session']

type TenantPrincipal = Readonly<{ principal: Principal; tenantText: string }>

type Frame = FrameOf<ObserveSession>
type SnapshotFrame = Extract<Frame, { kind: 'snapshot' }>
const NO_VALUE = Object.freeze({ kind: 'null' as const })

/** A snapshot whose JSON text is over the bound goes as consecutive parts of that text; the last carries the anchor. */
function* partsOf(frame: Frame, bound: number): Generator<Frame> {
  if (frame.kind !== 'snapshot') return yield frame
  const text = writeJsonText(frame.value)
  if (Buffer.byteLength(text) <= bound) return yield frame
  const { anchor, ...head } = frame
  let offset: number | null = 0
  while (offset !== null) {
    const read = entryPart(text, offset, bound)
    if (read === null) throw new Error('a snapshot part did not move')
    const part = { text: read.part, last: read.next === null }
    const shown: SnapshotFrame = { ...head, value: NO_VALUE, part }
    yield read.next === null && anchor !== undefined ? { ...shown, anchor } : shown
    offset = read.next
  }
}

async function* framesOf(
  frames: AsyncGenerator<SessionObservationFrame, SessionObservationEnd | undefined>,
  bound: number,
): AsyncGenerator<FrameOf<ObserveSession>, EndOf<ObserveSession>> {
  try {
    for (;;) {
      const step = await frames.next()
      if (step.done !== true) {
        yield* partsOf(frameOf(step.value), bound)
        continue
      }
      return step.value ?? 'unavailable'
    }
  } finally {
    await frames.return(undefined)
  }
}

type StateFrame = Extract<SessionObservationFrame, { kind: 'state' }>

// Of the last fault the protocol gives the cause and the upstream status, as the diagnostics read does.
function progressOf(
  attempts: StateFrame['attempts'],
): Pick<Extract<FrameOf<ObserveSession>, { kind: 'state' }>, 'attempts'> {
  if (attempts === null) return {}
  const { allowed, made, last, notBefore } = attempts
  const fault = last === null ? null : { cause: last.cause, upstreamStatus: last.upstreamStatus }
  return { attempts: { allowed, made, last: fault, notBefore } }
}

function frameOf(frame: SessionObservationFrame): FrameOf<ObserveSession> {
  switch (frame.kind) {
    case 'state':
      return {
        kind: 'state',
        run: frame.run,
        revision: frame.revision,
        phase: frame.phase,
        ...progressOf(frame.attempts),
        target: frame.target === null ? null : { projection: frame.target.projection },
      }
    case 'snapshot': {
      const { kind, projection, value, anchor } = frame
      return { kind, projection, value, anchor }
    }
    case 'delta':
      return { kind: 'delta', projection: frame.projection, value: frame.value }
    case 'gap':
      return { kind: 'gap', reason: frame.reason }
    case 'refreshing':
      return { kind: 'refreshing' }
  }
}

export function createSessionContribution(
  input: SessionContributionInput,
): Omit<AccessContribution<SessionProtocol>, 'protocol'> {
  const { principals, facts, settings } = input

  async function principalFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<TenantPrincipal | Refusal> {
    const tenantText = tenantTextOf(tenant)
    let issued: Awaited<ReturnType<TargetTenantPrincipals['actingFor']>>
    try {
      issued = await principals.actingFor(login, tenantText)
    } catch {
      return UNAVAILABLE
    }
    if ('refused' in issued) return { outcome: issued.refused }
    return { principal: issued.ok, tenantText }
  }

  async function target(
    login: LoginIdentity,
    tenant: TenantId,
    session: string,
  ): Promise<Target | Refusal> {
    const issued = await principalFor(login, tenant)
    if ('outcome' in issued) return issued
    const access = { principal: issued.principal, tenant, session: session as SessionId }
    return { access, tenantText: issued.tenantText }
  }

  async function admit(
    login: LoginIdentity,
    tenant: TenantId,
    session: string,
  ): Promise<Admitted | Refusal> {
    const admitted = await target(login, tenant, session)
    if ('outcome' in admitted) return admitted
    const faces = input.faces()
    return faces === undefined ? UNAVAILABLE : { ...admitted, faces }
  }

  const factOf = (principal: Principal) => describedBy(facts, principal)
  const held = {
    admit,
    factOf,
    causes: input.causes,
    modes: input.permissionModes,
    targets: input.modelTargets,
    workspaces: input.workspaceTargets,
    drbs: input.drbTargets,
    selections: input.resourceSelections,
    loops: input.loopTargets,
    loopSelections: input.loopSelections,
    openedWork: input.openedWork,
    sessionSettings: input.sessionSettings,
    mentions: input.mentions,
  }
  const sending = { target, factOf, faces: input.faces, requests: input.requests }
  const tenant = {
    principalFor,
    listing: input.listing,
    searching: input.searching,
    settings,
    defaultDefinition: input.defaultDefinition,
  }

  const creating = {
    ...held,
    faces: input.faces,
    definitions: input.definitions,
    defaultDefinition: input.defaultDefinition,
  }

  return {
    operations: {
      'create-session': (call, body) => createSession(creating, call.principal, body),
      'query-create-session': (call, body) => queryCreateSession(held, call.principal, body),
      'send-input': (call, body) => sendInput(sending, call.principal, body),
      'interrupt-input': (call, body) => interruptInput(sending, call.principal, body),
      'query-send-input': (call, body) => querySendInput(sending, call.principal, body),
      'withdraw-input': (call, body) => withdrawInput(held, call.principal, body),
      'take-back-input': (call, body) => takeBackInput(held, call.principal, body),
      'read-history': (call, body) => readHistory({ admit, settings }, call.principal, body),
      'read-history-entry': (call, body) =>
        readHistoryEntry({ admit, settings }, call.principal, body),
      'list-delivered-files': (call, body) =>
        listDeliveredFiles({ admit, settings }, call.principal, body, call.signal),
      'read-touched-file': (call, body) => readTouchedFile(held, call.principal, body),
      'search-mentions': (call, body) => searchMentions(held, call.principal, body, call.signal),
      'locate-mention': (call, body) => locateMention(held, call.principal, body, call.signal),
      'read-call-record': (call, body) =>
        readCallRecord({ admit, settings, kept: input.keptValues }, call.principal, body),
      ...sessionReadOperations(held),
      'cancel-run': (call, body) => cancelRun(held, call.principal, body),
      'stop-call': (call, body) => stopCall(held, call.principal, body),
      'select-model': (call, body) => selectModel(held, call.principal, body),
      'read-model-selection': (call, body) => readModelSelection(held, call.principal, body),
      'select-resource': (call, body) => selectResource(held, call.principal, body),
      'read-resource-selection': (call, body) => readResourceSelection(held, call.principal, body),
      'select-loop': (call, body) => selectLoop(held, call.principal, body),
      'rename-session': (call, body) => renameSession(held, call.principal, body),
      'pin-session': (call, body) => pinSession(held, call.principal, body),
      'list-session-settings': (call, body) => listSessionSettings(held, call.principal, body),
      'set-session-setting': (call, body) => setSessionSetting(held, call.principal, body),
      'read-loop-selection': (call, body) => readLoopSelection(held, call.principal, body),
      'retry-run': (call, body) => retryRun(held, call.principal, body),
      'reload-session': (call, body) => reloadSession(held, call.principal, body),
      'compact-session': (call, body) => compactSession(held, call.principal, body),
      'background-call': (call, body) => backgroundCall(held, call.principal, body),
      'list-background-calls': (call, body) => listBackgroundCalls(held, call.principal, body),
      ...tenantReadOperations(tenant),
      'archive-session': (call, body) => archiveSession(held, call.principal, body),
      'unarchive-session': (call, body) => unarchiveSession(held, call.principal, body),
      'read-permission-mode': (call, body) => readPermissionMode(held, call.principal, body),
      'change-permission-mode': (call, body) => changePermissionMode(held, call.principal, body),
    },
    observations: {
      'observe-sessions': createChangeObservation<ObserveSessions>({
        async admits(login, open) {
          const issued = await principalFor(login, open.tenant)
          return 'outcome' in issued ? issued.outcome : 'admitted'
        },
        subscribe: (open, listener) =>
          input.listChanges()?.subscribe(tenantTextOf(open.tenant), listener),
        frame: { kind: 'changed' },
      }),
      'observe-session': async (context, open) => {
        const admitted = await target(context.principal, open.tenant, open.session)
        if ('outcome' in admitted) return admitted
        const observation = input.observation()
        if (observation === undefined) return UNAVAILABLE
        let opened: Awaited<ReturnType<SessionObservation<Principal>['open']>>
        try {
          opened = await observation.open({ access: admitted.access, signal: context.signal })
        } catch {
          return UNAVAILABLE
        }
        switch (opened.kind) {
          case 'opened':
            return {
              outcome: 'succeeded',
              frames: framesOf(opened.frames, settings.maxPageBytes),
            }
          case 'denied':
            return { outcome: 'denied' }
          case 'unavailable':
            return UNAVAILABLE
        }
      },
    },
  }
}
