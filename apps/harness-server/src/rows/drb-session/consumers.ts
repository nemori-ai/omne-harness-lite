import {
  instantSchema,
  type Actor,
  type PortAnswer,
  type Consumer,
  type ConsumerLine,
  type Consumers,
  type DrbId,
  type Instant,
  type PortRead,
  type Selected,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { DrbTargets } from '@omne-harness/session-access'
import {
  deriveSessionOperation,
  judgeRunStart,
  selectedResource,
  type DeclarationChange,
  type DurableEvidence,
  type SessionDirectory,
  type SessionFailure,
  type SessionId,
  type SessionListItem,
  type SessionManagement,
  type WorkPort,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

/** What the port needs of a session's work: what it selected, whether it is archived, and whether it works now. A session works while a Run is active or one can start by itself: Session's own judgment. One that waits for a person, or holds only inputs that start nothing, is idle. */
export type WorkFacts = Readonly<{
  selection: ReturnType<typeof selectedResource>
  archived: boolean
  busy: boolean
}>

const WORKING: ReadonlySet<string> = new Set(['run-active', 'eligible', 'not-ready'])

export function workFactsOf(work: WorkSnapshot): WorkFacts {
  return {
    selection: selectedResource(work),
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
  lines: Pick<WorkPort, 'standing'>
  targets: DrbTargets
  management(): Pick<SessionManagement<unknown>, 'change'> | undefined
}>

const PAGE = 200
type Unread = Readonly<{ kind: 'unavailable'; reason: string }>
const unread = (reason: string): Unread => ({ kind: 'unavailable', reason })
export const answered = (failure: Readonly<{ kind: string; diagnostic?: string }>): string =>
  failure.diagnostic === undefined ? failure.kind : `${failure.kind}: ${failure.diagnostic}`
const read = <T>(value: T): PortRead<T> => ({ kind: 'read', value })

/** Every session of the tenant that is not archived, or why they cannot all be read. */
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

async function lineNow(
  lines: ConsumerReads['lines'],
  tenant: TenantId,
  session: string,
): Promise<PortRead<ConsumerLine>> {
  const at = await lines.standing({ tenant, session: session as SessionId })
  if (at.kind === 'work') return read({ line: at.line, head: at.session })
  if (at.kind === 'none') return unread(`session ${session} is not there`)
  return at.kind === 'on-the-way'
    ? unread(`the session that goes on from ${at.from} is not created yet`)
    : unread(`the work of session ${session} cannot be read now`)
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
    async lineOf(tenant, consumer) {
      const legal = legalTenant(tenant)
      return legal === null
        ? unread('the tenant is no tenant of Session')
        : lineNow(reads.lines, legal, consumer)
    },
    select: (asker, by, consumer, drb, request) =>
      selectFor(reads, { ...asker, by }, consumer as SessionId, drb, request),
  }
}

function selectedIn({ selection }: WorkFacts): PortRead<Selected> {
  switch (selection.kind) {
    case 'none':
      return read({ kind: 'none', emptied: selection.why === 'emptied' })
    case 'drb':
      return read({ kind: 'drb', drb: selection.drb as DrbId })
    case 'workspace': {
      const workspace = workspaceCodec.encode(selection.workspace)
      if (!workspace.ok) return unread('the session selected a workspace that is not one')
      const { instance } = selection.attachment
      return read({ kind: 'workspace', workspace: workspace.value, instance })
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
type Declaration = Extract<DeclarationChange, { kind: 'workspace' }>
type Asking = Readonly<{ tenant: DrbTenantId; principal: unknown; by: Actor }>

async function declarationOf(
  reads: ConsumerReads,
  asker: Asking,
  tenant: TenantId,
  drb: DrbId | null,
): Promise<Declaration | PortAnswer> {
  const by = { who: asker.by.kind === 'agent' ? 'agent' : 'person', session: 'this' } as const
  const none = { kind: 'workspace', value: null, workspaceAttachment: null, by } as const
  if (drb === null) return { ...none, emptied: true, attached: [], basis: NO_DRB }
  const check = await reads.targets
    .check({ principal: asker.principal as Principal, tenant, drb })
    .catch(() => ({ kind: 'unavailable' }) as const)
  if (check.kind === 'refused') return { kind: 'refused', reason: check.reason }
  if (check.kind !== 'selectable')
    return { kind: 'unavailable', reason: 'DRB cannot tell now whether it can be selected' }
  return { ...none, drb: check.selected, attached: check.attached, basis: check.basis }
}

/** Asks the session to select a DRB, or takes away what it has attached, in the name of who asks; the request key makes it one operation of the session. */
async function selectFor(
  reads: ConsumerReads,
  asker: Asking,
  session: SessionId,
  drb: DrbId | null,
  request: string,
): Promise<PortAnswer> {
  const tenant = legalTenant(asker.tenant)
  if (tenant === null) return { kind: 'unavailable', reason: 'the tenant is no tenant of Session' }
  const declaration = await declarationOf(reads, asker, tenant, drb)
  if (!('value' in declaration)) return declaration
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
  return SESSION_REFUSALS.has(kind)
    ? { kind: 'refused', reason: `the session answered ${kind}` }
    : { kind: 'unavailable', reason: `the session answered ${kind}` }
}
