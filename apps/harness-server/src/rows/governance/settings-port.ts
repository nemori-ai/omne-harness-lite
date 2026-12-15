import {
  PLUGIN_CATEGORY,
  PORTS_POINT,
  type PortCaller,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import { evaluateSettings, type SettingDefinitions } from '@omne-harness/settings'
import type { TenantIndependentSettingsService } from './independent-settings-service.ts'

export const SETTINGS_PORT = 'settings'

/** The provider a plugin declares its settings under, the same text the loader marks its items `from`. */
export const pluginProvider = (plugin: string): string => `${PLUGIN_CATEGORY}:${plugin}`

export type SettingsReading = Readonly<{
  declared(tenant: string): readonly SettingDefinitions[]
  settings(): TenantIndependentSettingsService | undefined
}>

const refused = (reason: string): PortAnswer => ({ outcome: 'refused', reason })
const unavailable = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })

type View = Readonly<{ definition: unknown; state?: Readonly<{ sources?: unknown }> }>

function valueOf(basis: unknown, item: string): PortAnswer {
  if (basis === undefined) return unavailable('the settings of the tenant cannot be read now')
  const { kind, reason, views } = basis as { kind?: unknown; reason?: unknown; views?: unknown }
  if (kind === 'rejected') return unavailable(`the settings answered ${String(reason)}`)
  const [view, ...more] = Array.isArray(views) ? (views as View[]) : []
  if (view === undefined || more.length > 0)
    return unavailable('the settings did not answer for this declaration')
  const evaluated = evaluateSettings({ definition: view.definition, sources: view.state?.sources })
  const entries = evaluated.kind === 'complete' ? evaluated.entries : []
  const found = entries.find(each => each.itemId === item)
  if (found === undefined) return unavailable('the value of the setting cannot be worked out now')
  const { value } = found
  return {
    outcome: 'done',
    value:
      value.kind === 'value' ? { found: true, value: value.value as PortData } : { found: false },
  }
}

/** `read { name }`: the value of one item of the settings this plugin declared, as the tenant set it. */
async function read(reading: SettingsReading, input: PortData, caller: PortCaller) {
  const name = typeof input === 'object' && input !== null ? Reflect.get(input, 'name') : undefined
  if (typeof name !== 'string' || name === '')
    return refused('invalid: name is the id of an item, a text that is not empty')
  const provider = pluginProvider(caller.plugin)
  const holding = reading
    .declared(caller.tenant)
    .filter(each => each.providerId === provider && each.items.some(item => item.id === name))
  const [definition, ...more] = holding
  if (definition === undefined)
    return refused(`not-declared: ${name} is no item of the settings this plugin declared`)
  if (more.length > 0) return refused(`ambiguous: two settings of this plugin have an item ${name}`)
  const service = reading.settings()
  if (service === undefined) return unavailable('the settings are not there now')
  try {
    const { request } = service.bindingOf(caller.tenant, definition)
    return valueOf(await service.read(caller.tenant, request), name)
  } catch {
    return unavailable('the settings of the tenant cannot be read now')
  }
}

/** The port `settings`: a plugin reads the settings it declared, and those alone. */
export function settingsPort(reading: SettingsReading): PortFactory<PortCaller> {
  return caller => ({ read: input => read(reading, input, caller) })
}

export const settingsPortEntry = (reading: SettingsReading) => ({
  point: PORTS_POINT,
  key: SETTINGS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${SETTINGS_PORT}@governance`,
  item: {
    make: settingsPort(reading),
    methods: {
      read: {
        takes: {
          kind: 'object',
          fields: { name: { shape: { kind: 'text' }, says: 'the id of the item to read' } },
        },
        says: 'an item of a settings declaration this plugin put on settings.independent, under the provider plugin:<its name>',
        answers:
          "done with { found: true, value } or { found: false } when the item has no value and no default; refused with not-declared (it is no item this plugin declared: another plugin's settings are not read) or ambiguous (two of its declarations have it); unavailable (the settings cannot answer now)",
      },
    },
    example: '{"port": "settings", "method": "read", "input": {"name": "endpoint"}}',
  } satisfies PortItem,
})
