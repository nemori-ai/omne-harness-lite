import { Context } from '@deepseek-ai/cordis'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { deployment } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { converterCategoryPlugin } from '@omne-harness/media-adapters/cordis'
import { mediaEnginesPlugin } from '@omne-harness/media-cordis-contract/cordis'
import { document, paragraph, sheetXml, workbook } from '@omne-harness/office-files/testing'
import { officeFiles } from '@omne-harness/office-files-plugin/cordis'
import { systemTime } from '@omne-harness/time-source'
import { judgeFileComparison } from '@omne-harness/tool-contract/provider'
import { toolFileComparersPlugin } from '@omne-harness/tool-cordis-contract/cordis'
import { afterEach, expect, it } from 'vitest'
import { ToolsDouble } from './tools-double.ts'

const open: (() => Promise<unknown>)[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(close => close()))
})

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
  open.push(() => fiber.dispose())
  return { ctx, fiber }
}

const DAY = 86_400_000
async function asked(
  ctx: Context,
  extension: string,
  files: Readonly<{ now: Uint8Array; base?: Uint8Array }>,
  meant: readonly string[] = [],
) {
  const lent = ctx.toolFileComparers.lend(extension)!
  const signal = new AbortController().signal
  const answer = await lent.comparer.compare({
    ...files,
    isNew: false,
    meant,
    at: Date.parse('2027-01-01T00:00:00Z') + DAY,
    signal,
  })
  lent.release()
  expect(judgeFileComparison(answer)).toBe(answer)
  return answer
}

const sheet = (rows: Parameters<typeof sheetXml>[0]) => workbook([['报价', sheetXml(rows)]])
const PRICES = sheet([
  ['名称', '单价'],
  ['甲', 10],
  ['乙', 20],
])

it('tells the places that changed, and those nobody named, as meant takes them', async () => {
  const { ctx } = await standing()
  const now = sheet([
    ['名称', '单价'],
    ['甲', 11],
    ['乙', 21],
  ])
  expect(await asked(ctx, 'xlsx', { base: PRICES, now }, ['报价!B2', '报价!Z'])).toEqual({
    kind: 'beyond',
    changed: ['报价!B2'],
    followed: [],
    notices: [],
    unknown: ['报价!Z'],
    beyond: [{ at: '报价!B3', says: 'cell changed', mayBeMeant: true }],
  })
  expect(await asked(ctx, 'xlsm', { base: PRICES, now }, ['报价!B2', '报价!B3'])).toMatchObject({
    kind: 'within',
    changed: ['报价!B2', '报价!B3'],
  })
  expect(await asked(ctx, 'xlsx', { base: PRICES, now: PRICES })).toEqual({ kind: 'same' })
})

it('tells of a Word file what was taken out', async () => {
  const { ctx } = await standing()
  const base = document(paragraph('付款', 'H1') + paragraph('三十天') + paragraph('违约金'))
  const now = document(paragraph('付款', 'H1') + paragraph('三十天'))
  expect(await asked(ctx, 'docx', { base, now }, ['付款'])).toMatchObject({
    kind: 'within',
    changed: ['付款 › 第 2 段 (text gone)'],
  })
  expect(await asked(ctx, 'docx', { base: PRICES, now })).toEqual({
    kind: 'not-compared',
    why: 'the base is a file of another kind',
  })
})

it('tells a file that cannot be opened from one that is new', async () => {
  const { ctx } = await standing()
  expect(await asked(ctx, 'xlsx', { now: new Uint8Array(20) })).toMatchObject({ kind: 'broken' })
  expect(await asked(ctx, 'xlsx', { now: PRICES })).toEqual({ kind: 'new' })
})

it('says that nothing was found out when the time runs out', async () => {
  const { ctx } = await standing({ comparing: { timeMs: 1 } })
  expect(await asked(ctx, 'xlsx', { base: PRICES, now: PRICES })).toEqual({
    kind: 'not-compared',
    why: 'the comparison broke or took too long',
  })
})

it('is not lent once the plugin is gone', async () => {
  const { ctx, fiber } = await standing()
  await fiber.dispose()
  expect(ctx.toolFileComparers.lend('xlsx')).toBeNull()
})
