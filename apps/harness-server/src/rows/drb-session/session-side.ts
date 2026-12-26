import type { Context } from '@deepseek-ai/cordis'
import type {
  ConsumerStands,
  Consumers,
  DrbId,
  PortRead,
  Selected,
} from '@omne-harness/drb-contract'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  attachedChangeOperation,
  writtenAttached,
  judgeRunStart,
  selectedResource,
  type DeclarationChange,
  type SessionFailure,
  type SessionId,
  type SessionManagement,
  type SessionOperationId,
  type SessionWork,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { CarriedMark } from '@omne-harness/session-adapters'
import type { heldNow } from '@omne-harness/session-adapters/cordis'
import { WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import {
  createSessionCalls,
  localityKey,
  type Asked,
  type Locality,
  type SessionCalls,
  type SlotAccess,
} from '../../locality/index.ts'

export type WorkFacts = Readonly<{
  selection: ReturnType<typeof selectedResource>
  name: string | null
  archived: boolean
  busy: boolean
}>

const WORKING: ReadonlySet<string> = new Set(['run-active', 'eligible', 'not-ready'])

/** What DRB needs of a session's work. It works while a Run is active or one can start by itself: Session's own judgment. One that waits for a person, or holds only inputs that start nothing, is idle. */
export function workFactsOf(work: WorkSnapshot): WorkFacts {
  return {
    selection: selectedResource(work),
    name: writtenAttached(work)?.[0]?.name ?? null,
    archived: work.lifecycle === 'archived',
    busy: WORKING.has(judgeRunStart(work, 'interactive').kind),
  }
}

export type SessionStands =
  | Extract<ConsumerStands, { kind: 'absent' }>
  | (Extract<ConsumerStands, { kind: 'there' }> & Readonly<{ busy: boolean }>)
type Declaration = Extract<DeclarationChange, { kind: 'workspace' }>
type Answer = Awaited<ReturnType<Consumers['select']>>
type Refused = Extract<Answer, { kind: 'refused' }>
type Access = Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>
/** `wanted`: what the session is to declare, or why there is nothing it can: the answer then, unless the operation was done before. */
export type SelectionChange = Access &
  Readonly<{ operation: SessionOperationId; wanted: Declaration | Refused }>

export type AttachedChange = Access & Readonly<{ wanted: Declaration }>

/** What sessions answer DRB. An answer DRB may write something on is on disk before it is given. */
export type SessionSide = Readonly<{
  self(tenant: TenantId, session: SessionId): Promise<Readonly<{ principal: unknown }> | Answer>
  stands(tenant: TenantId, session: SessionId): Promise<PortRead<SessionStands>>
  held(tenant: TenantId, session: SessionId): Promise<PortRead<readonly CarriedMark[]>>
  select(input: SelectionChange): Promise<Answer>
  /** Writes what it has attached now into its history, when that is not what it last said; it selects nothing. */
  note(input: AttachedChange): Promise<Answer>
}>

type Held = Awaited<ReturnType<typeof heldNow<unknown>>>
type Issued = Readonly<{ ok: unknown }> | Readonly<{ failure: Pick<SessionFailure, 'kind'> }>
export type SessionSidePorts = Readonly<{
  principalOf(tenant: TenantId, session: SessionId): Promise<Issued | undefined>
  readWork(
    access: Access & Readonly<{ opensAtRest: true }>,
  ): ReturnType<SessionWork<unknown>['readWork']> | undefined
  management(): Pick<SessionManagement<unknown>, 'change'> | undefined
  queryOperation(): SessionWork<unknown>['queryOperation'] | undefined
  held(access: Access, work: WorkSnapshot): Promise<Held | undefined>
  onDisk(tenant: TenantId): Promise<boolean>
}>

const unread = (reason: string) => ({ kind: 'unavailable', reason }) as const
const NOT_THERE = unread('the Session service is not there')
const NOT_ON_DISK = unread('what the session says is not on disk')

function selectedIn({ selection, name }: WorkFacts): PortRead<Selected> {
  switch (selection.kind) {
    case 'none':
      return { kind: 'read', value: { kind: 'none', emptied: selection.why === 'emptied' } }
    case 'drb':
      return { kind: 'read', value: { kind: 'drb', drb: selection.drb as DrbId } }
    case 'workspace': {
      const workspace = workspaceCodec.encode(selection.workspace)
      if (!workspace.ok) return unread('the session selected a workspace that is not one')
      const { instance } = selection.attachment
      const ref = { kind: WORKSPACE_KIND, identity: workspace.value, scope: { instance } }
      return { kind: 'read', value: { kind: 'resource', ref, name: name ?? instance } }
    }
  }
}

const REFUSALS: ReadonlySet<SessionFailure['kind']> = new Set([
  'denied',
  'invalid',
  'archived',
  'frozen',
])

/** A workspace is no plain value: it goes to another process as its text. */
function packed(input: SelectionChange): SelectionChange | null {
  const { wanted } = input
  if (wanted.kind === 'refused' || wanted.value === null) return input
  const workspace = workspaceCodec.encode(wanted.value)
  return workspace.ok ? { ...input, wanted: { ...wanted, value: workspace.value as never } } : null
}
function unpacked(input: SelectionChange): SelectionChange {
  const { wanted } = input
  if (wanted.kind === 'refused' || typeof wanted.value !== 'string') return input
  const workspace = workspaceCodec.parse(wanted.value)
  if (!workspace.ok) throw new TypeError('drb: no workspace is named so')
  return { ...input, wanted: { ...wanted, value: workspace.value } }
}

export function sessionOps(ports: SessionSidePorts) {
  async function stands(access: Access): Promise<PortRead<SessionStands>> {
    const work = await ports.readWork({ ...access, opensAtRest: true })
    if (work === undefined) return NOT_THERE
    if ('failure' in work) return unread(`session ${access.session} answered ${work.failure.kind}`)
    const facts = workFactsOf(work.ok)
    const selected = selectedIn(facts)
    if (selected.kind !== 'read') return selected
    if (!(await ports.onDisk(access.tenant))) return NOT_ON_DISK
    const { archived, busy } = facts
    return { kind: 'read', value: { kind: 'there', archived, busy, selected: selected.value } }
  }

  async function held(access: Access): Promise<PortRead<readonly CarriedMark[]>> {
    const work = await ports.readWork({ ...access, opensAtRest: true })
    if (work === undefined) return NOT_THERE
    if ('failure' in work) return unread(`session ${access.session} answered ${work.failure.kind}`)
    const carried = await ports.held(access, work.ok)
    if (carried === undefined) return unread('what the session may write cannot be worked out now')
    return carried.kind === 'read' ? carried : unread(carried.diagnostic)
  }

  async function doneBefore({ wanted: _wanted, ...access }: SelectionChange): Promise<boolean> {
    const found = await ports
      .queryOperation()?.(access)
      .catch(() => undefined)
    return found !== undefined && 'ok' in found && found.ok.kind === 'committed'
  }

  async function changed(input: SelectionChange): Promise<Answer> {
    const { wanted, ...access } = input
    if (wanted.kind === 'refused') return (await doneBefore(input)) ? { kind: 'done' } : wanted
    const management = ports.management()
    if (management === undefined) return NOT_THERE
    const result = await management
      .change({ ...access, declaration: wanted })
      .catch(() => undefined)
    if (result === undefined) return { kind: 'unknown' }
    if ('ok' in result) return { kind: 'done' }
    const { kind } = result.failure
    if (kind === 'conflict') return { kind: (await doneBefore(input)) ? 'done' : 'unknown' }
    if (kind === 'commit-unknown') return { kind: 'unknown' }
    if (kind === 'changed') return { kind: 'changed' }
    const reason = `the session answered ${kind}`
    return REFUSALS.has(kind) ? { kind: 'refused', reason } : unread(reason)
  }

  async function select(asked: SelectionChange): Promise<Answer> {
    const input = unpacked(asked)
    const answer = await changed(input)
    return answer.kind !== 'done' || (await ports.onDisk(input.tenant))
      ? answer
      : { kind: 'unknown' }
  }

  async function note({ wanted, ...access }: AttachedChange): Promise<Answer> {
    const work = await ports.readWork({ ...access, opensAtRest: true })
    if (work === undefined) return NOT_THERE
    if ('failure' in work) return unread(`session ${access.session} answered ${work.failure.kind}`)
    const tenant = tenantCodec.encode(access.tenant)
    if (!tenant.ok) return unread('the tenant has no name')
    const at = { tenant: tenant.value, session: access.session }
    const operation = attachedChangeOperation(at, work.ok, wanted)
    return operation === null ? { kind: 'done' } : changed({ ...access, wanted, operation })
  }

  return { stands, held, select, note }
}

type Ops = ReturnType<typeof sessionOps>
type Calls = SessionCalls<keyof Ops>
export const DRB_CONSUMERS_TOPIC = 'drb.consumers'
type Lost = Extract<Asked<unknown>, { kind: 'unavailable' | 'unknown' }>

/** The session side as DRB asks it from any process: each question is answered where the session is held, whose log is put on disk there. */
export function sessionSide(ports: SessionSidePorts, calls: () => Calls | undefined): SessionSide {
  const here = sessionOps(ports)
  async function asked<T>(
    over: Calls,
    op: keyof Ops,
    input: Access,
    lost: (said: Lost) => T,
  ): Promise<T> {
    const said = await over.call(op, input as SlotAccess & Access)
    if (said.kind === 'answered') return said.answer as T
    return lost(said.kind === 'absent' ? { kind: 'unknown' } : said)
  }
  async function askedAs<T>(
    tenant: TenantId,
    session: SessionId,
    op: 'stands' | 'held',
    absent: PortRead<T>,
  ): Promise<PortRead<T>> {
    const issued = await ports.principalOf(tenant, session)
    if (issued === undefined) return NOT_THERE
    if ('failure' in issued)
      return issued.failure.kind === 'denied'
        ? absent
        : unread(`session ${session} answered ${issued.failure.kind}`)
    const access = { principal: issued.ok, tenant, session }
    const over = calls()
    if (over === undefined) return here[op](access) as Promise<PortRead<T>>
    return asked(over, op, access, ({ diagnostic }) =>
      unread(diagnostic ?? 'the holder of the session did not answer'),
    )
  }
  return {
    stands: (tenant, session) =>
      askedAs<SessionStands>(tenant, session, 'stands', {
        kind: 'read',
        value: { kind: 'absent' },
      }),
    held: (tenant, session) =>
      askedAs(tenant, session, 'held', unread(`there is no session ${session}`)),
    async self(tenant, session) {
      const issued = await ports.principalOf(tenant, session)
      if (issued === undefined) return NOT_THERE
      if ('ok' in issued) return { principal: issued.ok }
      const { kind } = issued.failure
      const reason = `the session answered ${kind}`
      return kind === 'denied' ? { kind: 'refused', reason } : unread(reason)
    },
    async select(input) {
      const over = calls()
      if (over === undefined) return here.select(input)
      const change = packed(input)
      if (change === null) return { kind: 'refused', reason: 'no workspace is named so' }
      return asked(over, 'select', change, said =>
        said.kind === 'unavailable' ? unread(said.diagnostic) : { kind: 'unknown' },
      )
    },
    async note(input) {
      const over = calls()
      return over === undefined
        ? here.note(input)
        : asked(over, 'note', input, said =>
            said.kind === 'unavailable' ? unread(said.diagnostic) : { kind: 'unknown' },
          )
    },
  }
}

export function answerDrbConsumers(ctx: Context, ports: SessionSidePorts): () => Calls | undefined {
  const { stands, held: marks, select, note } = sessionOps(ports)
  const held: { calls: Calls | undefined } = { calls: undefined }
  ctx.inject([localityKey], function drbConsumerCalls(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const calls = createSessionCalls<keyof Ops>({
        locality,
        topic: DRB_CONSUMERS_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: {
          stands: input => stands(input as never),
          held: input => marks(input as never),
          select: input => select(input as never),
          note: input => note(input as never),
        },
      })
      held.calls = calls
      return () => {
        if (held.calls === calls) held.calls = undefined
        calls.withdraw()
      }
    }, 'drb-session.consumer-calls')
  })
  return () => held.calls
}
