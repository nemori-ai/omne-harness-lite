import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import type { Scope } from '@omne-harness/dynamis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import type { Access, SourceLayer, ToolAvailability } from '@omne-harness/tool-contract'
import {
  sameSourceLayer,
  type ToolEntrySource,
  type ToolMessageContentBlock,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import {
  toolBindingsKey,
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import type { SourcedLook } from '@omne-harness/tool-host-local'
import type { LocalToolBindingsService } from '@omne-harness/tool-host-local/cordis'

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
  look(access: Access<unknown>, name: string): Promise<SourcedLook>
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
    look: (access, name) =>
      bindingsOf(ctx)?.lookAtSource(access, name) ??
      Promise.resolve({ kind: 'unread', why: 'the tool bindings are not in service' }),
  })
}

type Bindings = LocalToolBindingsService<unknown, unknown, ToolMessageContentBlock>

const bindingsOf = (ctx: Context): Bindings | undefined =>
  ctx.get(toolBindingsKey, false) as Bindings | undefined

export async function listedEntry(
  ctx: Context,
  access: Access<unknown>,
  name: string,
): Promise<ToolSourceEntry | string> {
  const bindings = bindingsOf(ctx)
  if (bindings === undefined || typeof bindings.sourcedEntry !== 'function')
    return 'its source cannot be read now (the tool bindings are not in service)'
  return bindings.sourcedEntry(access, name)
}
