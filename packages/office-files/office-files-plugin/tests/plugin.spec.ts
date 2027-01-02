import { Context } from '@deepseek-ai/cordis'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { deployment } from '@omne-harness/dynamis'
import { converterBodyContract, parseConverterBody } from '@omne-harness/media-adapters'
import { converterCategoryPlugin } from '@omne-harness/media-adapters/cordis'
import { mediaEnginesPlugin } from '@omne-harness/media-cordis-contract/cordis'
import { document, paragraph } from '@omne-harness/office-files/testing'
import { officeFiles } from '@omne-harness/office-files-plugin/cordis'
import { systemTime } from '@omne-harness/time-source'
import { officeDeclares } from '@omne-harness/office-files-plugin/declares'
import { toolFileComparersPlugin } from '@omne-harness/tool-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { ToolsDouble } from './tools-double.ts'

const TENANT = 'tenant' as never

async function standing(config: unknown = {}) {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  await ctx.plugin(assetCategoriesPlugin)
  await ctx.plugin(converterCategoryPlugin)
  await ctx.plugin(mediaEnginesPlugin, { scopeOf: () => deployment })
  await ctx.plugin(toolFileComparersPlugin)
  await ctx.plugin(ToolsDouble)
  const fiber = ctx.plugin(officeFiles({ time: systemTime }).plugin, config)
  await fiber
  const placed = () =>
    (ctx.get('dynamis') as DynamisService)
      .registry()
      .placed.filter(({ point }) => !['dynamis.points', 'assets.categories'].includes(point))
  return { ctx, fiber, placed }
}

it('puts one engine, a converter for each kind and a comparer for each extension and the skill, and nothing else', async () => {
  const { placed } = await standing()
  expect(
    placed()
      .map(({ point, key }) => `${point}/${key}`)
      .sort(),
  ).toEqual([
    'media.converters/office-excel',
    'media.converters/office-powerpoint',
    'media.converters/office-word',
    'media.engines/office.read-text',
    'plugin.plugins/office-files',
    'skill.skills/office-files',
    ...['docm', 'docx', 'pptm', 'pptx', 'xlsm', 'xlsx'].map(each => `tool.file-comparers/${each}`),
  ])
})

it('each converter passes the contract of its category and hands its kind to the engine, cut at the length of the configuration', async () => {
  const { ctx } = await standing({ reading: { pageCharacters: 1_234 } })
  const official = ctx.assetCategories.official()
  if (official === 'unavailable') throw new Error('the official assets cannot be read')
  for (const kind of ['office-word', 'office-excel', 'office-powerpoint']) {
    const held = official.find(({ asset }) => asset === `official/converter/${kind}`)
    expect(converterBodyContract().judge(held?.body, { capabilityName: kind })).toEqual({
      ok: true,
    })
    expect(parseConverterBody(held?.body)).toEqual({
      ok: {
        kind,
        engine: 'office.read-text',
        parameters: { characters: 1_234 },
        egress: { kind: 'in-process' },
      },
    })
  }
})

it('lends the engine while it stands, and takes everything back when it goes', async () => {
  const { ctx, fiber, placed } = await standing()
  const lease = ctx.mediaEngines.borrow('office.read-text', TENANT)
  const bytes = document(paragraph('违约金 5%'))
  const read = await lease!.engine.convertInPlace!({
    access: { tenant: TENANT, principal: null },
    media: { mediaType: lease!.engine.declaration.accepts[0]!, bytes },
    parameters: {},
    signal: new AbortController().signal,
  })
  expect(read).toMatchObject({ text: '第 1 段\t违约金 5%' })
  lease!.release()
  await fiber.dispose()
  expect(ctx.mediaEngines.borrow('office.read-text', TENANT)).toBeNull()
  expect(placed()).toEqual([])
})

it('brings the tool it declares', async () => {
  const { ctx } = await standing()
  expect(officeDeclares.tools.map(({ name }) => name)).toEqual(['Office'])
  expect((ctx.get('officialTools') as ToolsDouble).brought).toEqual(['Office'])
  expect(officeFiles({ time: systemTime }).manifest.server?.members).toContainEqual(
    expect.objectContaining({ point: 'tool.tools', key: 'Office' }),
  )
})

it('refuses a configuration it does not know', async () => {
  await expect(standing({ reading: { pageCharacters: 0 } })).rejects.toThrow()
  await expect(standing({ readng: {} })).rejects.toThrow()
  await expect(standing({ comparing: { timeMs: 0 } })).rejects.toThrow()
})
