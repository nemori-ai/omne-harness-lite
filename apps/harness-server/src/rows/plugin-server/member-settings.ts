import { digestBytes, type BodyContract } from '@omne-harness/assets'
import { INDEPENDENT_SETTINGS_POINT } from '@omne-harness/assets-cordis-contract/cordis'
import { dataBody, type Alongside } from '@omne-harness/plugin-host-local'
import { defineSettings, settingsKeyOf } from '@omne-harness/settings'

/** What a member of data brings when its category declares settings: one independent declaration of the plugin for the member. */
// Secret and governance items are left out (an independent declaration carries neither); the owner of the category decides what it can do without them.
export async function memberSettings(
  contract: BodyContract | undefined,
  from: string,
  key: string,
  data: unknown,
): Promise<readonly Alongside[]> {
  const read = dataBody(data)
  if (contract?.settings === undefined || read.kind !== 'ok') return []
  const provided = await contract.settings(read.value, { capabilityName: key })
  if (provided === null || provided === undefined) return []
  const content = {
    ...provided,
    providerId: from,
    definitionId: `${contract.category}:${key}`,
    items: provided.items
      .filter(item => item.sensitivity !== 'secret' && item.category !== 'governance')
      .map(item => ({
        ...item,
        presentation: { ...item.presentation, title: `${key}：${item.presentation.title}` },
      })),
  }
  const version = digestBytes(new TextEncoder().encode(JSON.stringify(content)))
  const definition = defineSettings({ ...content, version })
  if (definition.kind !== 'defined')
    throw new Error(
      `the settings of the category ${contract.category} cannot be declared for it (${definition.kind})`,
    )
  const item = definition.definition
  return [{ point: INDEPENDENT_SETTINGS_POINT, key: settingsKeyOf(item), id: '', item }]
}
