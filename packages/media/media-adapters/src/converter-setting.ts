import { CONVERTER_CHOICES_FORMAT } from '@omne-harness/media-contract'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import type { ConverterChoices } from './converter-definitions.ts'

export const CONVERTER_CHOICES_ITEM = 'by-kind'
const NAME = { type: 'string', minLength: 1, maxLength: 64 } as const

/** Which converter a tenant's media go through, named by kind of medium. Media declares it; an assembly hands it to the settings. */
export const converterSettings: SettingDefinitions = SettingDefinitionsSchema.parse({
  providerId: 'media',
  definitionId: 'converters',
  version: '1',
  groups: [
    {
      id: 'converters',
      parentId: null,
      title: '转换件',
      description: '一种媒体要先换成文字或另一种样子，agent 才读得了时，用哪一份转换件来换。',
      order: 0,
    },
  ],
  items: [
    {
      id: CONVERTER_CHOICES_ITEM,
      groupId: 'converters',
      category: 'preference',
      presentation: {
        title: '每种媒体用哪一份',
        description:
          '按媒体种类点转换件的名字；没点名的用官方的。点名的那一份不在、停用或读不出时，这种媒体转不了，不会悄悄换回官方的。',
        impact: '之后上传的内容起用新的；已经发出的消息不重做。',
        clear: '全部回到官方的。',
        adoption: 'next-read',
      },
      valueSchema: {
        type: 'object',
        format: CONVERTER_CHOICES_FORMAT,
        maxProperties: 64,
        propertyNames: NAME,
        additionalProperties: NAME,
      },
      default: { kind: 'value', value: {} },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})

/** What a tenant named, from the values it set; undefined: they hold something else than names by kind. */
export function converterChoicesIn(
  values: Readonly<Record<string, unknown>>,
): ConverterChoices | undefined {
  const set = values[CONVERTER_CHOICES_ITEM] ?? {}
  if (typeof set !== 'object' || set === null || Array.isArray(set)) return undefined
  const entries = Object.entries(set)
  return entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')
    ? Object.fromEntries(entries)
    : undefined
}
