import {
  instantSchema,
  type Actor,
  type Consumer,
  type ConsumerLine,
  type Consumers,
  type DrbId,
  type Freed,
  type Instant,
  type PortAnswer,
  type PortRead,
  type ResourceRef,
  type Selected,
  type Selecting,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { DrbTargets, WorkspaceTargets } from '@omne-harness/session-access'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'
import { heldBy } from './held.ts'
import {
  deriveSessionOperation,
  type DeclarationChange,
  type DurableEvidence,
  type SeenSelection,
  type SessionDirectory,
  type SessionId,
  type SessionListItem,
  type WorkPort,
} from '@omne-harness/session-contract'
import type { SessionSide, SessionStands } from './session-side.ts'

/** How the port reads Session: the directory as DRB's system principal, one session's work as that session. */
export type ConsumerReads = Readonly<{
  directory(): SessionDirectory<unknown> | undefined
  system: unknown
  session: SessionSide
  lines: Pick<WorkPort, 'standing'>
  targets: DrbTargets
  workspaces(): WorkspaceTargets | undefined
}>

const PAGE = 200
type Unread = Readonly<{ kind: 'unavailable'; reason: string }>
const unread = (reason: string): Unread => ({ kind: 'unavailable', reason })
export const answered = (failure: Readonly<{ kind: string; diagnostic?: string }>): string =>
  failure.diagnostic === undefined ? failure.kind : `${failure.kind}: ${failure.diagnostic}`
const read = <T>(value: T): PortRead<T> => ({ kind: 'read', value })

type Chosen = Readonly<{ item: SessionListItem; drb: DrbId; working: boolean }>

/** The sessions that select one of these DRBs, as the directory keeps them; one it does not know of is asked by its name. */
async function selecting(
  { directory, system, session }: Pick<ConsumerReads, 'directory' | 'system' | 'session'>,
  tenant: TenantId,
  drbs: readonly DrbId[] | 'any',
  how: 'list' | 'listArchived',
): Promise<readonly Chosen[] | Unread> {
  const listing = directory()
  if (listing === undefined) return unread('the session directory is not there')
  const found: Chosen[] = []
  let after: string | null = null
  do {
    const asked: Parameters<typeof listing.list>[0] = {
      principal: system,
      tenant,
      after,
      limit: PAGE,
      filter: { drbs },
    }
    const page: Awaited<ReturnType<typeof listing.list>> = await (how === 'list'
      ? listing.list(asked)
      : listing.listArchived({ ...asked, from: null, to: null, by: null, titleContains: null }))
    if ('failure' in page) return unread(`the session directory answered ${answered(page.failure)}`)
    for (const item of page.ok.items) {
      const { drb = null, working = false } = item.selects ?? {}
      if (drb !== null) {
        found.push({ item, drb: drb as DrbId, working })
        continue
      }
      const stood = await session.stands(tenant, item.session)
      if (stood.kind !== 'read') return stood
      if (stood.value.kind === 'absent') continue
      const { selected, busy } = stood.value
      if (selected.kind === 'drb' && (drbs === 'any' || drbs.includes(selected.drb)))
        found.push({ item, drb: selected.drb, working: busy })
    }
    if (page.ok.next === null && page.ok.completeness === 'partial')
      return unread('the session directory gave a partial list')
    after = page.ok.next
  } while (after !== null)
  return found
}

/** A session is idle from its last activity while it does not work. */
function idleSince({ working, item }: Chosen): Instant | null | Unread {
  if (working) return null
  const millis = item.lastActivityAt === null ? Number.NaN : Date.parse(item.lastActivityAt)
  if (Number.isNaN(millis)) return unread(`session ${item.session} has no last activity time`)
  return instantSchema.parse(new Date(millis).toISOString())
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

/** DRB's consumers port over Session: who selects a DRB is told by the session directory, so no session is waked for it; what is asked of one session is asked by its name. */
export function sessionConsumers(reads: ConsumerReads): Consumers {
  const standing = async (
    tenant: DrbTenantId,
    consumer: string,
  ): Promise<PortRead<SessionStands>> => {
    const legal = legalTenant(tenant)
    return legal === null
      ? unread('the tenant is no tenant of Session')
      : reads.session.stands(legal, consumer as SessionId)
  }
  return {
    async using(tenant, drbs) {
      const legal = legalTenant(tenant)
      if (legal === null) return unread('the tenant is no tenant of Session')
      const found = await selecting(reads, legal, drbs, 'list')
      if ('kind' in found) return found
      const using: Consumer[] = []
      for (const each of found) {
        const since = idleSince(each)
        if (since !== null && typeof since === 'object') return since
        using.push({ ref: each.item.session, drb: each.drb, idleSince: since })
      }
      return read(using)
    },
    async kept(tenant, drbs) {
      const legal = legalTenant(tenant)
      if (legal === null) return unread('the tenant is no tenant of Session')
      const found = await selecting(reads, legal, drbs, 'listArchived')
      return 'kind' in found ? found : read(new Set(found.map(({ drb }) => drb)))
    },
    async selected(tenant, consumer): Promise<PortRead<Selected>> {
      const stood = await standing(tenant, consumer)
      if (stood.kind !== 'read') return stood
      const { value } = stood
      return value.kind === 'absent'
        ? unread(`there is no session ${consumer}`)
        : read(value.selected)
    },
    stands: standing,
    async lineOf(tenant, consumer) {
      const legal = legalTenant(tenant)
      return legal === null
        ? unread('the tenant is no tenant of Session')
        : lineNow(reads.lines, legal, consumer)
    },
    select: (asker, by, consumer, to, request, seen, frees = []) =>
      selectFor(reads, { ...asker, by }, consumer as SessionId, { to, request, seen, frees }),
    selectable: async (_asker, ref) => read(instanceOf(ref) !== null),
    async held({ tenant }, consumer, over) {
      const legal = legalTenant(tenant)
      if (legal === null) return unread('the tenant is no tenant of Session')
      const carried = await reads.session.held(legal, consumer as SessionId)
      return carried.kind === 'read' ? read(heldBy(carried.value, over)) : carried
    },
  }
}

/** The whole instance a member points to, to edit: what a session can select with no DRB around it. */
function instanceOf(ref: ResourceRef) {
  const target = ref.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null
  return target?.directory === null && target.use === 'edits' ? target : null
}

const NO_DRB: DurableEvidence = Object.freeze({
  owner: '@omne-harness/drb',
  record: 'select/none',
  revision: '1',
  digest: '0'.repeat(64),
})
const NOT_WHOLE = 'only a whole workspace that may be written can be selected by itself'
type Declaration = Extract<DeclarationChange, { kind: 'workspace' }>
type Asking = Readonly<{ tenant: DrbTenantId; principal: unknown; by: Actor }>
type Asked = Readonly<{
  to: Selecting
  request: string
  seen: Selected | undefined
  frees: readonly Freed[]
}>

async function declarationOf(
  reads: ConsumerReads,
  asker: Asking,
  tenant: TenantId,
  to: Selecting,
): Promise<Declaration | PortAnswer> {
  const by = { who: asker.by.kind === 'agent' ? 'agent' : 'person', session: 'this' } as const
  const none = { kind: 'workspace', value: null, workspaceAttachment: null, by } as const
  const caller = { principal: asker.principal as Principal, tenant }
  if (to.kind === 'none') return { ...none, attached: [], basis: NO_DRB }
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
  { to, request, seen, frees }: Asked,
): ReturnType<Consumers['select']> {
  const tenant = legalTenant(asker.tenant)
  if (tenant === null) return { kind: 'unavailable', reason: 'the tenant is no tenant of Session' }
  const self = asker.principal ?? null
  const issued = self === null ? await reads.session.self(tenant, session) : { principal: self }
  if ('kind' in issued) return issued
  const { principal } = issued
  const declared = await declarationOf(reads, { ...asker, principal }, tenant, to)
  if (!('value' in declared) && declared.kind !== 'refused') return declared
  const elements = { kind: 'selection-request', tenant: asker.tenant, session, request } as const
  const operation = deriveSessionOperation({ ...elements, owner: '@omne-harness/drb' })
  const over = {
    ...(seen === undefined ? {} : { seen: seenIn(seen) }),
    ...(frees.length === 0 ? {} : { frees }),
  }
  const wanted = 'value' in declared ? { ...declared, ...over } : declared
  return reads.session.select({ principal, tenant, session, operation, wanted })
}
