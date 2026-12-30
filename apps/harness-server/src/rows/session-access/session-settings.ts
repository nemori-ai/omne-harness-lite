import type { Context } from '@deepseek-ai/cordis'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionSetting, SessionSettings } from '@omne-harness/session-access'
import { threadSetting, type WorkSnapshot } from '@omne-harness/session-contract'
import {
  evaluateForSession,
  SESSION_LAYER,
  sessionTakes,
  type SettingDefinitions,
  type SettingItem,
  type SettingSource,
} from '@omne-harness/settings'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'

type Work = Pick<WorkSnapshot, 'changes' | 'definition' | 'creation'>
type Presence = SessionSetting['own']

const presenceOf = (value: unknown): Presence =>
  value === undefined ? { kind: 'unset' } : { kind: 'set', value }

/** Whether a session can have the item of its own: one kept to some agents is for the sessions a person leads with them. */
const openTo = (item: SettingItem, { definition, creation }: Work): boolean =>
  item.perSession === true &&
  item.presentation.retired === undefined &&
  (item.sessionsOf === undefined ||
    (item.sessionsOf.includes(definition.name) && creation.relation?.kind !== 'child'))

const openIn = ({ items }: SettingDefinitions, work: Work): readonly SettingItem[] =>
  items.filter(item => openTo(item, work))

/** Each setting of a declaration that a session can have of its own, with what holds with and without that. */
export function sessionSettingsIn(
  definition: SettingDefinitions,
  sources: readonly SettingSource[],
  work: Work,
): readonly SessionSetting[] | undefined {
  const { providerId, definitionId } = definition
  const items = openIn(definition, work)
  const nameOf = ({ id }: SettingItem) => ({ providerId, definitionId, itemId: id })
  const own = Object.fromEntries(
    items.flatMap(item => {
      const value = threadSetting(work, nameOf(item))
      return value === undefined ? [] : [[item.id, value]]
    }),
  )
  const [outer, inner] = [{}, own].map(session =>
    evaluateForSession({ definition, sources, session }),
  )
  if (outer?.kind !== 'complete' || inner?.kind !== 'complete') return undefined
  const resolved = ({ entries }: typeof outer, item: SettingItem) =>
    entries.find(({ itemId }) => itemId === item.id)!
  return items.map(item => {
    const [without, now] = [resolved(outer, item), resolved(inner, item)]
    const { title, description, impact, experiment, opening } = item.presentation
    const source = now.source === SESSION_LAYER || now.source === 'default' ? now.source : 'tenant'
    const stored = own[item.id]
    return {
      name: nameOf(item),
      title,
      purpose: description,
      appliesAt: impact,
      consequence: experiment?.consequence ?? null,
      valueSchema: item.valueSchema,
      own: presenceOf(stored),
      outer: without.value.kind === 'value' ? presenceOf(without.value.value) : { kind: 'unset' },
      effective: {
        value: now.value.kind === 'value' ? presenceOf(now.value.value) : { kind: 'unset' },
        source: now.source === null ? null : source,
      },
      locked: without.lockedBy !== null,
      ...(opening === undefined ? {} : { opening }),
      takes: value => sessionTakes(item, value),
    } satisfies SessionSetting
  })
}

/** The settings the declarations open to a session, whichever domain brought them. */
export function sessionSettings(ctx: Context): SessionSettings {
  return {
    async read(tenant, work) {
      const text = tenantCodec.encode(tenant)
      const declared = ctx.get(independentSettingsKey)
      const service = ctx.get(tenantIndependentSettingsKey)
      if (!text.ok || declared === undefined || service === undefined) return undefined
      const read = await Promise.all(
        declared.view
          .list(text.value)
          .filter(definition => openIn(definition, work).length > 0)
          .map(async definition => {
            const layers = await service.layersOf(text.value, definition)
            if (layers === 'unknown') return undefined
            return sessionSettingsIn(definition, layers.sources, work)
          }),
      )
      return read.some(each => each === undefined) ? undefined : read.flatMap(each => each ?? [])
    },
  }
}
