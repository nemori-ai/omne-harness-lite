import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import type { Scope } from '@omne-harness/dynamis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import type { Access, SourceLayer, ToolAvailability } from '@omne-harness/tool-contract'
import {
  judgeToolSourceListing,
  sameSourceLayer,
  type ToolEntrySource,
  type ToolMessageContentBlock,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { DEFAULT_ENTRY_SOURCE_POLICY } from '@omne-harness/tool-host-local'

/** The scope the point of entry sources is read with for one who asks: the layer of the tenant it acts for. */
export function entrySourceScope(access: Access<unknown>): Scope {
  const tenant = tenantCodec.encode(access.tenant)
  if (!tenant.ok) throw new TypeError('the tenant of the asker is not a minted TenantId')
  return scopeOfLayer('tenant', tenant.value)
}

export type SourcedEntries = Readonly<{
  owns(access: Access<unknown>, name: string): boolean
  /** The entry its source last listed to this asker under this name. */
  entry(access: Access<unknown>, name: string): ToolSourceEntry | undefined
}>

/** The source entry this availability is, when its source lists it so to this asker now. */
export function sourcedEntryFor(
  entries: SourcedEntries,
  access: Access<unknown>,
  availability: Pick<ToolAvailability, 'kind' | 'definition'> & Readonly<{ layer?: SourceLayer }>,
): ToolSourceEntry | undefined {
  const { layer } = availability
  if (availability.kind !== 'available' || layer === undefined) return undefined
  // A fixed request read back from the ledger carries its layer as plain data, so it is compared by text.
  if (!sameSourceLayer(layer, { kind: 'tenant', tenant: access.tenant })) return undefined
  const entry = entries.entry(access, availability.definition.name)
  return entry !== undefined &&
    canonicalDigest(entry.definition.adoption) === canonicalDigest(availability.definition.adoption)
    ? entry
    : undefined
}

/** Whether the source of this name lists it to this asker now, in its tenant: a definition kept since need not be the one it lists. */
export function sourceListsName(
  entries: SourcedEntries,
  access: Access<unknown>,
  availability: Pick<ToolAvailability, 'kind' | 'definition'> & Readonly<{ layer?: SourceLayer }>,
): boolean {
  const { layer } = availability
  if (availability.kind !== 'available' || layer === undefined) return false
  if (!sameSourceLayer(layer, { kind: 'tenant', tenant: access.tenant })) return false
  return entries.entry(access, availability.definition.name)?.availability.kind === 'available'
}

// A source that has not listed to this asker since the process started is asked to, so the next look finds its entries.
function warmed(
  source: ToolEntrySource<unknown, ToolMessageContentBlock> | undefined,
  access: Access<unknown>,
): undefined {
  if (source !== undefined)
    void Promise.resolve(access)
      .then(asker => source.list(asker))
      .catch(() => undefined)
  return undefined
}

type Source = ToolEntrySource<unknown, ToolMessageContentBlock>

function claimingSource(ctx: Context, access: Access<unknown>, name: string): Source | undefined {
  const service = ctx.get(toolEntrySourcesKey, false) as
    | ToolEntrySourcesService<unknown, ToolMessageContentBlock>
    | undefined
  const owners =
    service?.sources(entrySourceScope(access)).filter(source => name.startsWith(source.prefix)) ??
    []
  return owners.length === 1 ? owners[0] : undefined
}

export function sourcedEntriesOf(ctx: Context): SourcedEntries {
  return Object.freeze({
    owns: (access, name) => claimingSource(ctx, access, name) !== undefined,
    entry: (access, name) => {
      const source = claimingSource(ctx, access, name)
      try {
        return source?.select(access, name) ?? warmed(source, access)
      } catch {
        return undefined
      }
    },
  })
}

async function listingOf(source: Source, access: Access<unknown>) {
  let timer: NodeJS.Timeout | undefined
  const bound = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => resolve('timeout'), DEFAULT_ENTRY_SOURCE_POLICY.listTimeoutMs)
  })
  try {
    const answer = await Promise.race([source.list(access), bound])
    if (answer === 'timeout' || 'failure' in answer)
      return answer === 'timeout' ? 'timeout' : answer.failure.kind
    const judged = judgeToolSourceListing(source.prefix, answer.ok)
    return 'failure' in judged ? `breach ${judged.failure.reason}` : judged.ok
  } catch {
    return 'threw'
  } finally {
    clearTimeout(timer)
  }
}

export async function listedEntry(
  ctx: Context,
  access: Access<unknown>,
  name: string,
): Promise<ToolSourceEntry | string> {
  const source = claimingSource(ctx, access, name)
  if (source === undefined) return 'no source of tool entries claims it now'
  const listing = await listingOf(source, access)
  if (typeof listing === 'string') return `its source cannot be read now (${listing})`
  const entry = listing.entries.find(item => item.definition.name === name)
  if (entry !== undefined) return entry
  const withheld = listing.withheld.find(item => item.name === name)
  return withheld === undefined
    ? 'its source does not list it to this session'
    : `it is withheld (${withheld.reason})`
}
