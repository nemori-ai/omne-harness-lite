import { independentPageKey } from '@omne-harness/settings'
import type { SettingsPage, SettingsPageKey } from '@omne-harness/settings'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import {
  SettingsOwnerProjectionSchema,
  settingsAssetsProjectionFact,
  settingsStandaloneProjectionFact,
  type SettingsProjectionBinding,
} from './projection.ts'
import { equal } from './encoding.ts'
export function targetViews(port: ParticipantPort, binding: SettingsProjectionBinding) {
  const sources = [settingsStandaloneProjectionFact, settingsAssetsProjectionFact].map(key =>
    SettingsOwnerProjectionSchema.parse(port.requireFact(key)),
  )
  if (sources.some(source => !equal(source.binding, binding)))
    throw new Error('Settings projection binding mismatch')
  const views = sources.flatMap(source => source.views)
  const keys = views.map(view => JSON.stringify(view.target))
  if (new Set(keys).size !== keys.length) throw new Error('Settings target has multiple owners')
  if (views.length > 128) throw new Error('Settings projection limit exceeded')
  return views
}
export type CapturedTarget = ReturnType<typeof targetViews>[number]

/** Where a captured target stands among those of its kind. */
export const pageKeyOf = ({ target, asset }: CapturedTarget): SettingsPageKey | undefined =>
  target.kind === 'independent' ? independentPageKey(target) : asset && [asset.category, asset.name]

/** What the owner of the kind asked for says of the page it captured; undefined when no page was asked for. */
export function capturedPage(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
): SettingsPage | undefined {
  const { page } = binding.request
  if (page === undefined) return undefined
  const fact =
    page.kind === 'asset' ? settingsAssetsProjectionFact : settingsStandaloneProjectionFact
  const captured = SettingsOwnerProjectionSchema.parse(port.requireFact(fact)).page
  if (captured === undefined) throw new Error('Settings projection without its page')
  return captured
}
