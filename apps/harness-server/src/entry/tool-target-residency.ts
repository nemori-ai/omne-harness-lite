import { fail, succeed } from '@omne-harness/operation-result'
import type { Access, Reply, ToolAvailability } from '@omne-harness/tool-contract'
import { sameBindingKey } from '@omne-harness/tool-contract/provider'
import type { LocalToolCatalogViewSource } from '@omne-harness/tool-host-local'
import { sourcedEntryFor, type SourcedEntries } from './tool-entry-sources.ts'

/** The view of a session, with the tools the request it adopted last declares to the model; undefined where that cannot be read. */
export type TargetView = LocalToolCatalogViewSource<unknown> &
  Readonly<{ declared?(access: Access<unknown>): Promise<ReadonlySet<string> | undefined> }>

export async function targetResidency(
  source: TargetView | undefined,
  access: Access<unknown>,
  target: ToolAvailability,
  required: 'resident' | 'nonresident' | 'listed',
  sourced?: SourcedEntries,
): Reply<void> {
  if (target.kind !== 'available') return fail({ kind: 'denied', action: 'target-unavailable' })
  const fromSource = sourced !== undefined && sourcedEntryFor(sourced, access, target) !== undefined
  if (source === undefined && !fromSource)
    return fail({
      kind: 'unavailable',
      dependency: 'toolCatalogView',
      diagnostic: 'The current target view is absent.',
    })
  const current = await source?.read(access)
  if (current !== undefined && 'failure' in current) return current
  const entry = current?.ok.entries.find(item =>
    fromSource
      ? item.sourced === true && item.key.asset.name === target.definition.name
      : sameBindingKey(item.key, {
          layer: target.layer,
          asset: { name: target.definition.name, adoption: target.definition.adoption },
        }),
  )
  // A tool of the registry must be in the view; a source entry the session does not keep is simply not resident.
  if (entry === undefined && !fromSource)
    return fail({ kind: 'denied', action: 'target-not-included' })
  const resident = entry?.resident === true
  if (required === 'listed' || resident === (required === 'resident')) return succeed(undefined)
  if (!resident) return fail({ kind: 'denied', action: 'nonresident-tools-require-forwarding' })
  // A tool adopted after the declarations of the epoch were fixed is not declared yet: it is called through Tools.
  if (source?.declared !== undefined) {
    const declared = await source.declared(access)
    if (declared?.has(target.definition.name) !== true) return succeed(undefined)
  }
  return fail({ kind: 'denied', action: 'resident-tools-require-direct-call' })
}
