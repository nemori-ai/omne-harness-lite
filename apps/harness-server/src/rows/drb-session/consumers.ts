import {
  instantSchema,
  type Actor,
  type PortAnswer,
  type Consumer,
  type Consumers,
  type DrbId,
  type Instant,
  type PortRead,
  type ResourceRef,
  type Selected,
  type Selecting,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { DrbTargets, WorkspaceTargets } from '@omne-harness/session-access'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { opens } from './widening.ts'
import {
  attachedWorkspaces,
  deriveSessionOperation,
  judgeRunStart,
  selectedResource,
  type DeclarationChange,
  type DurableEvidence,
  type SeenSelection,
  type SessionDirectory,
  type SessionFailure,
  type SessionId,
  type SessionListItem,
  type SessionManagement,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

/** What the port needs of a session's work: what it selected, whether it is archived, and whether it works now. A session works while a Run is active or one can start by itself: Session's own judgment. One that waits for a person, or holds only inputs that start nothing, is idle. */
export type WorkFacts = Readonly<{
  selection: ReturnType<typeof selectedResource>
  name: string | null
  archived: boolean
  busy: boolean
}>

const WORKING: ReadonlySet<string> = new Set(['run-active', 'eligible', 'not-ready'])

export function workFactsOf(work: WorkSnapshot): WorkFacts {
  return {
    selection: selectedResource(work),
    name: attachedWorkspaces(work)[0]?.name ?? null,
    archived: work.lifecycle === 'archived',
    busy: WORKING.has(judgeRunStart(work, 'interactive').kind),
  }
}

/** How the port reads Session: the directory as DRB's system principal, one session's work as that session. */
export type ConsumerReads = Readonly<{
  directory(): SessionDirectory<unknown> | undefined
  system: unknown
  readWork(
    tenant: TenantId,
    session: SessionId,
  ): Promise<Outcome<WorkFacts, Pick<SessionFailure, 'kind'>> | undefined>
  targets: DrbTargets
  workspaces(): WorkspaceTargets | undefined
  management(): Pick<SessionManagement<unknown>, 'change'> | undefined
}>

const PAGE = 200
type Unread = Readonly<{ kind: 'unavailable'; reason: string }>
const unread = (reason: string): Unread => ({ kind: 'unavailable', reason })
export const answered = (failure: Readonly<{ kind: string; diagnostic?: string }>): string =>
  failure.diagnostic === undefined ? failure.kind : `${failure.kind}: ${failure.diagnostic}`
const read = <T>(value: T): PortRead<T> => ({ kind: 'read', value })

export async function unarchived(
  reads: Pick<ConsumerReads, 'directory' | 'system'>,
  tenant: TenantId,
): Promise<readonly SessionListItem[] | Unread> {
  const directory = reads.directory()
  if (directory === undefined) return unread('the session directory is not there')
  const items: SessionListItem[] = []
  let after: string | null = null
  do {
    const page = await directory.list({ principal: reads.system, tenant, after, limit: PAGE })
    if ('failure' in page) return unread(`the session directory answered ${answered(page.failure)}`)
    items.push(...page.ok.items)
    if (page.ok.next === null && page.ok.completeness === 'partial')
      return unread('the session directory gave a partial list')
    after = page.ok.next
  } while (after !== null)
  return items
}

/** A session is idle from its last activity while it does not work. */
function idleSince(work: WorkFacts, item: SessionListItem): Instant | null | Unread {
  if (work.busy) return null
  const millis = item.lastActivityAt === null ? Number.NaN : Date.parse(item.lastActivityAt)
  if (Number.isNaN(millis)) return unread(`session ${item.session} has no last activity time`)
  return instantSchema.parse(new Date(millis).toISOString())
}

async function workOf(
  reads: ConsumerReads,
  tenant: TenantId,
  session: SessionId,
): Promise<WorkFacts | Unread> {
  const work = await reads.readWork(tenant, session)
  if (work === undefined) return unread('the Session service is not there')
  if ('failure' in work) return unread(`session ${session} answered ${work.failure.kind}`)
  return work.ok
}

function legalTenant(tenant: DrbTenantId): TenantId | null {
  const parsed = tenantCodec.parse(tenant)
  return parsed.ok ? parsed.value : null
}

/** DRB's consumers port over Session: the sessions not archived that selected a DRB, each read once. */
export function sessionConsumers(reads: ConsumerReads): Consumers {
  return {
    async using(tenant, drbs) {
      const legal = legalTenant(tenant)
      if (legal === null) return unread('the tenant is no tenant of Session')
      const items = await unarchived(reads, legal)
      if ('kind' in items) return items
      const using: Consumer[] = []
      for (const item of items) {
        if (item.lifecycle === 'archived') continue
        const work = await workOf(reads, legal, item.session)
        if ('kind' in work) return work
        const { selection } = work
        if (selection.kind !== 'drb' || !drbs.includes(selection.drb as DrbId)) continue
        const since = idleSince(work, item)
        if (since !== null && typeof since === 'object') return since
        using.push({ ref: item.session, idleSince: since })
      }
      return read(using)
    },
    async selected(tenant, consumer) {
      const legal = legalTenant(tenant)
      if (legal === null) return unread('the tenant is no tenant of Session')
      const work = await workOf(reads, legal, consumer as SessionId)
      if ('kind' in work) return work
      return selectedIn(work)
    },
    select: (asker, by, consumer, to, request, seen) =>
      selectFor(reads, { ...asker, by }, consumer as SessionId, { to, request, seen }),
    selectable: async (_asker, ref) => read(instanceOf(ref) !== null),
    opens,
  }
}

/** The whole instance a member points to, to edit: what a session can select with no DRB around it. */
function instanceOf(ref: ResourceRef) {
  const target = ref.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null
  return target?.directory === null && target.use === 'edits' ? target : null
}

function selectedIn({ selection, name }: WorkFacts): PortRead<Selected> {
  switch (selection.kind) {
    case 'none':
      return read({ kind: 'none', emptied: selection.why === 'emptied' })
    case 'drb':
      return read({ kind: 'drb', drb: selection.drb as DrbId })
    case 'workspace': {
      const workspace = workspaceCodec.encode(selection.workspace)
      if (!workspace.ok) return unread('the session selected a workspace that is not one')
      const { instance } = selection.attachment
      const ref = { kind: WORKSPACE_KIND, identity: workspace.value, scope: { instance } }
      return read({ kind: 'resource', ref, name: name ?? instance })
    }
  }
}

const NO_DRB: DurableEvidence = Object.freeze({
  owner: '@omne-harness/drb',
  record: 'select/none',
  revision: '1',
  digest: '0'.repeat(64),
})
const SESSION_REFUSALS: ReadonlySet<SessionFailure['kind']> = new Set([
  'denied',
  'invalid',
  'archived',
  'frozen',
  'conflict',
])
const NOT_WHOLE = 'only a whole workspace that may be written can be selected by itself'
type Declaration = Extract<DeclarationChange, { kind: 'workspace' }>
type Asking = Readonly<{ tenant: DrbTenantId; principal: unknown; by: Actor }>
type Asked = Readonly<{ to: Selecting; request: string; seen: Selected | undefined }>

async function declarationOf(
  reads: ConsumerReads,
  asker: Asking,
  tenant: TenantId,
  to: Selecting,
): Promise<Declaration | PortAnswer> {
  const by = { who: asker.by.kind === 'agent' ? 'agent' : 'person', session: 'this' } as const
  const none = { kind: 'workspace', value: null, workspaceAttachment: null, by } as const
  const caller = { principal: asker.principal as Principal, tenant }
  if (to.kind === 'emptied') return { ...none, emptied: true, attached: [], basis: NO_DRB }
  if (to.kind === 'resource') {
    const target = instanceOf(to.ref)
    const workspace = workspaceCodec.parse(target?.workspace ?? '')
    if (target === null || !workspace.ok) return { kind: 'refused', reason: NOT_WHOLE }
    const at = { ...caller, workspace: workspace.value, instance: target.instance }
    const found = await (async () => reads.workspaces()?.check(at))().catch(() => undefined)
    if (found?.kind === 'refused') return { kind: 'refused', reason: found.reason }
    if (found?.kind !== 'attachable')
      return { kind: 'unavailable', reason: 'the workspace cannot tell now whether it can be used' }
    const { attachment, attached, basis } = found
    const held = { value: workspace.value, workspaceAttachment: attachment, attached: [attached] }
    return { ...none, ...held, basis }
  }
  const check = await reads.targets
    .check({ ...caller, drb: to.drb })
    .catch(() => ({ kind: 'unavailable' }) as const)
  if (check.kind === 'refused') return { kind: 'refused', reason: check.reason }
  if (check.kind !== 'selectable')
    return { kind: 'unavailable', reason: 'DRB cannot tell now whether it can be selected' }
  return { ...none, drb: check.selected, attached: check.attached, basis: check.basis }
}

const seenIn = (seen: Selected): SeenSelection => {
  if (seen.kind !== 'resource') return seen
  const target = instanceOf(seen.ref)
  if (target === null) throw new TypeError('a session selected no such resource')
  return { kind: 'workspace', workspace: target.workspace, instance: target.instance }
}

/** Asks the session to select this, or takes away what it has attached, in the name of who asks; the request key makes it one operation of the session. */
async function selectFor(
  reads: ConsumerReads,
  asker: Asking,
  session: SessionId,
  { to, request, seen }: Asked,
): ReturnType<Consumers['select']> {
  const tenant = legalTenant(asker.tenant)
  if (tenant === null) return { kind: 'unavailable', reason: 'the tenant is no tenant of Session' }
  const declared = await declarationOf(reads, asker, tenant, to)
  if (!('value' in declared)) return declared
  const declaration = { ...declared, ...(seen === undefined ? {} : { seen: seenIn(seen) }) }
  const management = reads.management()
  if (management === undefined)
    return { kind: 'unavailable', reason: 'the Session service is not there' }
  const elements = { kind: 'selection-request', tenant: asker.tenant, session, request } as const
  const operation = deriveSessionOperation({ ...elements, owner: '@omne-harness/drb' })
  const change = { principal: asker.principal, tenant, session, operation, declaration }
  const result = await management.change(change).catch(() => undefined)
  if (result === undefined) return { kind: 'unknown' }
  if ('ok' in result) return { kind: 'done' }
  const { kind } = result.failure
  if (kind === 'commit-unknown') return { kind: 'unknown' }
  if (kind === 'changed') return { kind: 'changed' }
  return SESSION_REFUSALS.has(kind)
    ? { kind: 'refused', reason: `the session answered ${kind}` }
    : { kind: 'unavailable', reason: `the session answered ${kind}` }
}
