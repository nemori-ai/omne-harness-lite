import type { Context } from '@deepseek-ai/cordis'
import type { StaticReaderRequest } from '@omne-harness/runtime-context-contract'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { listedWorkSchema } from '@omne-harness/session-cordis-contract/cordis'
import {
  ListedWorkService,
  unavailable,
  type ListedWorkReads,
  type WorkAsked,
  type WorkListed,
} from '../../entry/listed-work.ts'
import { failureWords } from '@omne-harness/operation-result'
import { listingOf } from '../../entry/official-listing.ts'
import { tenantScopePrincipalsKey } from '../../entry/tenant-scope-principals.ts'
import { workReadsOf } from '../session-provider/work-port.ts'

const NOT_LISTED: WorkListed = { kind: 'not-listed' }

const REQUESTS_KEPT = 64
const requests = new Map<string, StaticReaderRequest>()
/** The scope keeps the reader of a request by the object it was asked with. */
function requestOf(need: string): StaticReaderRequest {
  const kept = requests.get(need)
  if (kept !== undefined) return kept
  if (requests.size >= REQUESTS_KEPT) requests.clear()
  const made: StaticReaderRequest = { consumer: 'coordinator', blocks: [], needs: [need] }
  requests.set(need, made)
  return made
}

type Lists = Readonly<{ kind: 'read'; items: ReadonlyMap<string, string | null> }> | WorkListed

async function listsOf(ctx: Context, tenant: WorkAsked['tenant'], need: string): Promise<Lists> {
  const scope = ctx.get(runtimeContextTenantScopeKey, false)
  const principal = ctx.get(tenantScopePrincipalsKey, false)?.forTenant(tenant)
  if (scope === undefined || principal === undefined)
    return unavailable('the tenant-level scope of Runtime Context is not here now')
  const read = await scope.read(principal, tenant, requestOf(need))
  if ('failure' in read) return unavailable(`${need}: ${failureWords(read.failure)}`)
  if (read.ok.missing.needs.includes(need))
    return listingOf(ctx).supplies(need)
      ? unavailable(`what answers ${need} is not up`)
      : NOT_LISTED
  const items = new Map<string, string | null>()
  for (const entry of read.ok.entries) {
    const list = entry.kind === 'value' ? listedWorkSchema.safeParse(entry.value) : undefined
    if (list?.success !== true) return unavailable(`${need} is ${entry.kind}`)
    for (const { line, says } of list.data) items.set(line, says)
  }
  return { kind: 'read', items }
}

/** Reads whether the work of a session is on the list that answers a need. No list at all is that nobody has one, unless the deployment lists who brings it; a list that cannot be read is never an empty one. */
export function listedWorkIn(ctx: Context): ListedWorkReads {
  return async ({ tenant, session }, need) => {
    const lists = await listsOf(ctx, tenant, need).catch((error: unknown) =>
      unavailable(String(error)),
    )
    if (lists.kind !== 'read') return lists
    if (lists.items.size === 0) return NOT_LISTED
    const voice = await workReadsOf(ctx).voiceOf({ tenant, session })
    if (voice.kind === 'moved') return NOT_LISTED
    if (voice.kind !== 'acts') return unavailable('whether the work goes on here is not known')
    const says = lists.items.get(voice.line)
    return says === undefined ? NOT_LISTED : { kind: 'listed', says }
  }
}

export class TenantListedWork extends ListedWorkService {
  readonly read: ListedWorkReads
  constructor(ctx: Context) {
    super(ctx)
    this.read = listedWorkIn(ctx)
  }
}
