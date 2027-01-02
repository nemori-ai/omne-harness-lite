import { canonicalText } from '@omne-harness/authorization'
import {
  evaluateSettings,
  settingsIdentity,
  type SettingDefinitions,
  type SettingsDefinitionRef,
  type SettingsRebase,
  type SettingsState,
} from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'

type Item = SettingDefinitions['items'][number]
type Stored = SettingsState['sources'][number]

export function settingsDefinitionRef(definition: SettingDefinitions): SettingsDefinitionRef {
  return {
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    version: definition.version,
    digest: canonicalDigest(definition).slice('sha256:'.length),
  }
}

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

export const isTakenBy = (definition: SettingDefinitions, item: Item, stored: Stored) =>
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
      ? isTakenBy(next, after, stored)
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
