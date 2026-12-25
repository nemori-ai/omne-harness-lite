import { evaluateSettings } from '@omne-harness/settings'
import {
  CONVERTER_CHOICES_ITEM,
  converterChoicesIn,
  converterSettings,
} from '@omne-harness/media-adapters'
import { expect, it } from 'vitest'

it('starts with no kind named, so every kind goes through the official one', () => {
  const read = evaluateSettings({ definition: converterSettings, sources: [] })
  expect(read).toMatchObject({
    kind: 'complete',
    entries: [{ itemId: CONVERTER_CHOICES_ITEM, value: { kind: 'value', value: {} } }],
  })
  expect(converterChoicesIn({})).toEqual({})
})

it('reads the names by kind, and nothing out of a value of another form', () => {
  expect(converterChoicesIn({ [CONVERTER_CHOICES_ITEM]: { voice: 'my-ears' } })).toEqual({
    voice: 'my-ears',
  })
  for (const set of [['my-ears'], 'my-ears', null, { voice: 1 }])
    expect(converterChoicesIn({ [CONVERTER_CHOICES_ITEM]: set })).toEqual(
      set === null ? {} : undefined,
    )
})
