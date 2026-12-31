import { MAX_ASSET_PAGE } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import {
  evaluateSettings,
  settingsIdentity,
  type AssetTarget,
  type SettingDefinitions,
  type SettingsDefinitionRef,
  type SettingsRebase,
  type SettingsState,
  type SettingsTarget,
} from '@omne-harness/settings'
import type {
  ReleaseSettingsObservation,
  ReleaseSettingsRebaseDecision,
  ReleaseSettingsRebaseResult,
} from './settings-rebase.ts'

export type ReleaseSettingsMaintenance<T extends SettingsTarget = AssetTarget> = Readonly<{
  observe(target: T): Promise<ReleaseSettingsObservation>
  rebase(target: T, decide: ReleaseSettingsRebaseDecision): Promise<ReleaseSettingsRebaseResult>
}>
export type GovernedToolSettings = Readonly<{
  name: string
  assetRef: string
  target: AssetTarget
}>
type Reconciliation = Readonly<{
  releaseSettings: ReleaseSettingsMaintenance
  assets: Pick<AssetsLocal, 'listVersions' | 'readVersion'>
  tenantRef: string
  warn(message: string): void
}>

type Item = SettingDefinitions['items'][number]
type Stored = SettingsState['sources'][number]

/** A number in another unit is another number, though a unit is only shown. */
const meaningOf = (definition: SettingDefinitions, item: Item) =>
  canonicalText([
    settingsIdentity({ ...definition, items: [item] }).items,
    item.presentation.unit ?? null,
  ])

type Schema = Item['valueSchema']
const objectOf = (value: unknown): Schema | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Schema)
    : undefined

/** The later schema without the members that closed objects of the earlier one did not name: no value held under the earlier one has them. */
function withoutNewMembers(before: Schema, after: Schema): Schema {
  const [was, is] = [objectOf(before['properties']), objectOf(after['properties'])]
  if (before['additionalProperties'] !== false || was === undefined || is === undefined)
    return after
  const known = Object.entries(is).flatMap(([name, member]) => {
    if (!Object.hasOwn(was, name)) return []
    const [earlier, later] = [objectOf(was[name]), objectOf(member)]
    const kept = earlier && later ? withoutNewMembers(earlier, later) : member
    return [[name, kept] as const]
  })
  return { ...after, properties: Object.fromEntries(known) }
}

const takes = (definition: SettingDefinitions, item: Item, stored: Stored) =>
  evaluateSettings({ definition: { ...definition, items: [item] }, sources: [stored] }).kind ===
  'complete'

/** What a value of a gate does is the same for every gate and in every release, so what a person decided of one stays as
 * long as the gate takes it. A value of another item stays while the item means the same, or only takes further members. */
export function releaseRebaseAssignments(
  previous: SettingDefinitions,
  state: SettingsState,
  next: SettingDefinitions,
): SettingsRebase['assignments'] {
  const declared = (definition: SettingDefinitions, itemId: string) =>
    definition.items.find(item => item.id === itemId)
  const stays = (stored: Stored, itemId: string): boolean => {
    const [before, after] = [declared(previous, itemId), declared(next, itemId)]
    if (before === undefined || after === undefined) return false
    return before.category === 'governance' && after.category === 'governance'
      ? takes(next, after, stored)
      : meaningOf(previous, before) ===
          meaningOf(next, {
            ...after,
            valueSchema: withoutNewMembers(before.valueSchema, after.valueSchema),
          })
  }
  return state.sources.flatMap(({ id, values }) =>
    values.map(value => ({
      sourceId: id,
      itemId: value.itemId,
      disposition: stays({ id, values: [value] }, value.itemId) ? 'retain' : 'discard',
    })),
  )
}

async function declaredBy(
  assets: Reconciliation['assets'],
  assetRef: string,
  definitionRef: SettingsDefinitionRef,
): Promise<
  | Readonly<{ kind: 'found'; definition: SettingDefinitions }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unknown' }>
> {
  let after: string | null = null
  do {
    const page = await assets.listVersions({ assetRef, after, limit: MAX_ASSET_PAGE })
    if (page.kind !== 'page') return { kind: 'unknown' }
    for (const version of page.versions) {
      const read = await assets.readVersion({ assetRef, version })
      if (read.kind !== 'version') return { kind: 'unknown' }
      const { declaration } = read.version
      if (
        declaration.kind === 'declared' &&
        canonicalText(declaration.definitionRef) === canonicalText(definitionRef)
      )
        return { kind: 'found', definition: declaration.definition }
    }
    after = page.next
  } while (after !== null)
  return { kind: 'absent' }
}

export async function reconcileToolSettings(
  input: Reconciliation,
  tool: GovernedToolSettings,
): Promise<void> {
  const unfinished = (step: string) =>
    input.warn(
      `tool installation could not reconcile the settings of ${tool.assetRef} in tenant ${input.tenantRef}: ${step} unavailable; the next open of governance tries again`,
    )
  const observed = await input.releaseSettings.observe(tool.target)
  if (observed.kind === 'unknown') return unfinished('settings projection')
  if (observed.kind !== 'changed') return
  const { definitionRef } = observed.stored
  const previous = await declaredBy(input.assets, tool.assetRef, definitionRef)
  if (previous.kind === 'unknown') return unfinished(`versions of ${tool.assetRef}`)
  if (previous.kind === 'absent') {
    input.warn(
      `tool installation left the settings of ${tool.assetRef} in tenant ${input.tenantRef} as stored: no version of ${tool.assetRef} declares ${canonicalText(definitionRef)}`,
    )
    return
  }
  let lost: readonly string[] = []
  const rebased = await input.releaseSettings.rebase(tool.target, (stored, definition) => {
    if (canonicalText(stored.definitionRef) !== canonicalText(definitionRef)) return undefined
    const assignments = releaseRebaseAssignments(previous.definition, stored.state, definition)
    lost = assignments.flatMap(({ itemId, disposition }) =>
      disposition === 'discard' ? [itemId] : [],
    )
    return assignments
  })
  if (rebased.kind === 'unavailable') return unfinished(`rebase ${rebased.phase}`)
  if (rebased.kind === 'rebased' && lost.length > 0)
    input.warn(
      `the settings of ${tool.assetRef} in tenant ${input.tenantRef} were moved to their new declaration without what was set of ${lost.join(', ')}: it takes them no more`,
    )
}
