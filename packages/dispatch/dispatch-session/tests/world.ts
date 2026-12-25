import type { PortRead } from '@omne-harness/dispatch'
import { acceptedDispatch, sessionNamed, tenantOf } from '@omne-harness/dispatch/testing'
import type { Dispatch, SessionRef, TenantId } from '@omne-harness/dispatch-contract'
import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import {
  createWorkLines,
  placeText,
  type HistoryPage,
  type InputFate,
  type Modes,
  type SavedModelSelection,
  type SessionFailure,
  type SessionPlace,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  createDispatchSessions,
  type Called,
  type PlaceCheck,
  type SessionCalls,
} from '../src/index.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
export const LEGAL_TENANT = tenant(organization.value, account.value)
const encoded = tenantCodec.encode(LEGAL_TENANT)
if (!encoded.ok) throw new Error('the test tenant has no text')
export const TENANT = encoded.value as TenantId
export const OTHER_TENANT = tenantOf('not-a-tenant-text')
export const PARENT = 'a'.repeat(64) as SessionRef
export const PEER = 'b'.repeat(64) as SessionRef
export const MODES: Modes = {
  permission: 'auto_permission',
  environment: { owner: 'env', name: 'local', revision: '1', digest: 'sha256:env' },
  collaboration: 'auto-drive',
}

export const NOWHERE: SessionPlace = { workspace: null, workspaceAttachment: null }

export function work(session: string, change: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    session,
    lifecycle: 'dormant',
    frozen: null,
    definition: { name: 'coding', adopted: MODES.environment },
    creation: NOWHERE,
    run: { kind: 'none' },
    pending: [],
    ...change,
  } as unknown as WorkSnapshot
}

export const dispatchOf = (change: Partial<Dispatch> = {}): Dispatch =>
  acceptedDispatch(1, {
    tenant: TENANT,
    dispatcher: PARENT,
    place: placeText(NOWHERE),
    ...change,
  })

type Scripted = {
  works: Map<string, PortRead<WorkSnapshot | null>>
  modes: PortRead<Modes>
  create: Called<unknown> | Error
  accept: Called<unknown> | Error
  /** What one session answers to an input, in place of `accept`. */
  accepts: Map<string, Called<unknown>>
  fates: Map<string, Called<InputFate> | Error>
  cancel: Called<unknown> | Error
  pages: (Called<HistoryPage> | Error)[]
  selection: PortRead<SavedModelSelection | null> | Error
  /** Null: every place can be used as it is. */
  place: PortRead<PlaceCheck> | Error | null
}

export function world() {
  const script: Scripted = {
    works: new Map([[PARENT, { kind: 'read', value: work(PARENT) }]]),
    modes: { kind: 'read', value: MODES },
    create: { ok: null },
    accept: { ok: null },
    accepts: new Map(),
    fates: new Map(),
    cancel: { ok: null },
    pages: [],
    selection: { kind: 'read', value: null },
    place: null,
  }
  const calls: { name: string; input: unknown }[] = []
  const answer = async <T>(name: string, input: unknown, value: T | Error): Promise<T> => {
    calls.push({ name, input })
    if (value instanceof Error) throw value
    return value
  }
  const denied: { failure: SessionFailure } = { failure: { kind: 'denied', action: 'read' } }
  const workOf = (session: string) =>
    script.works.get(session) ?? ({ kind: 'read', value: null } as const)
  const lines = createWorkLines<unknown>({
    async read({ session }) {
      const found = workOf(session)
      return found.kind === 'read' ? (found.value ?? 'none') : 'unavailable'
    },
    async accept({ principal: _system, ...input }) {
      const said = script.accepts.get(input.session) ?? script.accept
      const answered = await answer('accept', input, said)
      const { operation } = input
      return answered === 'unknown' ? { failure: { kind: 'commit-unknown', operation } } : answered
    },
    cancelRun: async () => ({ ok: null }),
    fate: async () => ({ failure: { kind: 'denied', action: 'fate' } }),
  })
  const port: SessionCalls = {
    create: input => answer('create', input, script.create),
    lines: { ...lines, send: request => lines.send({ principal: null, ...request }) },
    fate: input => answer('fate', input, script.fates.get(input.input) ?? denied),
    work: input => answer('work', input, workOf(input.session)),
    modes: input => answer('modes', input, script.modes),
    checkPlace: input =>
      answer(
        'checkPlace',
        input,
        script.place ?? { kind: 'read', value: { kind: 'usable', place: input.place } },
      ),
    cancelRun: input => answer('cancelRun', input, script.cancel),
    history: input => answer('history', input, script.pages.shift() ?? denied),
    forkPoint: input => answer('forkPoint', input, { kind: 'unavailable' } as const),
    modelSelection: input => answer('modelSelection', input, script.selection),
  }
  const sessions = createDispatchSessions(port)
  const made = (name: string) => calls.filter(call => call.name === name).map(call => call.input)
  return { script, calls, made, sessions, port }
}

export { sessionNamed }
