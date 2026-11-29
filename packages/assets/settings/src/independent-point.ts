import { defineSettings } from './definition.ts'
import type { createSettingsRegistry } from './registry.ts'
import type { SettingDefinitions } from './schema.ts'

/** `list` reads for one tenant, by its text: the deployment's settings and its own; a key with two declarations is left out. */
export type IndependentSettingsView = Readonly<{
  list(tenant: string): readonly SettingDefinitions[]
}>
export type IndependentSettingsPoint = IndependentSettingsView &
  Readonly<{ contribute(definition: unknown): () => void }>

type Registry = Pick<
  ReturnType<typeof createSettingsRegistry>,
  'registerContribution' | 'releaseContribution'
>
type Contribution = Readonly<{ registrationId: number; definition: SettingDefinitions }>

export function settingsKeyOf(
  definition: Pick<SettingDefinitions, 'providerId' | 'definitionId'>,
): string {
  return JSON.stringify([definition.providerId, definition.definitionId])
}

/** An independent declaration as a reader is given it. It throws on one that is not a declaration, or that carries a governance or secret item. */
export function independentDefinition(input: unknown): SettingDefinitions {
  const defined = defineSettings(input)
  if (defined.kind !== 'defined')
    throw new TypeError(`independent settings declaration rejected: ${defined.kind}`)
  const definition = defined.definition
  if (definition.items.some(item => item.category === 'governance'))
    throw new TypeError('independent settings carry no governance item')
  if (definition.items.some(item => item.sensitivity === 'secret'))
    throw new TypeError('independent settings carry no secret item')
  return definition
}

/** The declarations as a reader is given them: one per key, in the order of the keys; a key whose declarations differ is left out. */
export function onePerKey(
  definitions: readonly SettingDefinitions[],
): readonly SettingDefinitions[] {
  const byKey = new Map<string, SettingDefinitions[]>()
  for (const definition of definitions)
    byKey.set(settingsKeyOf(definition), [
      ...(byKey.get(settingsKeyOf(definition)) ?? []),
      definition,
    ])
  return [...byKey.entries()]
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .flatMap(([, all]) => {
      const texts = new Set(all.map(each => JSON.stringify(each)))
      return texts.size === 1 ? [all[0]!] : []
    })
}

/** The independent settings held in memory, for a use without the registry of the tree: every tenant sees them all. */
export function createIndependentSettingsPoint(registry: Registry): IndependentSettingsPoint {
  let held: readonly Contribution[] = []
  return Object.freeze({
    contribute(input: unknown) {
      const definition = independentDefinition(input)
      const registered = registry.registerContribution(definition)
      if (registered.kind !== 'registered')
        throw new Error(
          `independent settings ${settingsKeyOf(definition)} not registered: ${registered.kind}`,
        )
      const mine = { registrationId: registered.registrationId, definition }
      held = [...held, mine]
      return () => {
        if (!held.includes(mine)) return
        held = held.filter(each => each !== mine)
        registry.releaseContribution(mine.registrationId)
      }
    },
    list() {
      return onePerKey(held.map(each => each.definition))
    },
  })
}
