// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  document,
  packed,
  paragraph,
  relations,
  shape,
  sheetXml,
  slides,
  wholeBook,
  wholeDeck,
  workbook,
} from '@omne-harness/office-files/testing'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { bodyOf } from '../../r9/support.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { lastSpelledAt } from '../../support/tools-flow.ts'
import { mediaClientOf } from '../media-access/support.ts'
import { uploaded } from '../media-intake/support.ts'

const MACROS = 'application/vnd.ms-excel.sheet.macroenabled.12'
const CONTRACT = document(paragraph('付款方式', 'H1') + paragraph('违约金为合同总价的 5%。'))
const TALK = slides([shape('标题 1', '少等 5 分钟')])
/** A workbook with macros: a formula, the value the file keeps of it, and one with none. */
const BUDGET = packed(
  'excel',
  {
    'xl/workbook.xml': '<workbook><sheets><sheet name="预算" r:id="s0"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['v', 'vbaProject', 'vbaProject.bin'],
    ),
    'xl/worksheets/sheet1.xml': sheetXml([
      ['装修', 280_000, 2, { f: 'B1*C1', v: 560_000 }],
      ['', '', '', { f: 'SUM(D1:D1)' }],
    ]),
    'xl/vbaProject.bin': 'not run',
  },
  'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
)

const prices = (...rows: readonly (readonly [string, number])[]) =>
  workbook([['报价', sheetXml([['名称', '单价'], ...rows])]])
const SUM = wholeBook('<c r="A1"><v>2</v></c><c r="B1"><f>A1*21</f></c>')
const DECK = wholeDeck(['很长的一句话。'.repeat(20)])
const PRICES = prices(['甲', 10], ['乙', 20])

/** A model that makes the one call its last user message spells, then answers with words. */
function calling(tool = 'Files') {
  const received: Asked[] = []
  const script = toolCallsByRequest(asked => {
    received.push(asked)
    const { said } = asked
    const at = lastSpelledAt(said, /CALL /u)
    const [, call] = /CALL (\{.*\})/u.exec(said[at]?.text ?? '') ?? []
    if (call === undefined || said.slice(at + 1).some(each => each.calls.length > 0)) return []
    return [{ id: `call_${String(at)}`, tool, arguments: call }]
  })
  return { received, script }
}

function placed(tree: ReleaseTree, files: Readonly<Record<string, Uint8Array>>): void {
  const directory = join(dirname(tree.storageRoot), 'workspace')
  mkdirSync(directory, { recursive: true })
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(directory, name), bytes)
}

async function sessionOf(tree: ReleaseTree): Promise<string> {
  const model = 'anthropic/claude-sonnet-5.6'
  const created = await tree.cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    model,
  ])
  expect(created.status, created.stderr).toBe(0)
  return String(bodyOf(created)['session'])
}

/** One Run with one Files call: what the call was answered. */
async function called(tree: ReleaseTree, command: string, params: object): Promise<string> {
  const session = await sessionOf(tree)
  const call = JSON.stringify({ command, intent: 'test call', params })
  const sent = await tree.cli(['send-input', '--session', session, '--text', `CALL ${call}`])
  expect(sent.status, sent.stderr).toBe(0)
  const entries = await pollUntil(
    'the Run to end',
    () => historyOf(tree, session),
    found => found.some(each => each.kind === 'run.terminal'),
  )
  return toolResults(entries).join('\n')
}

const bypass = { permission: 'bypass-permissions' }
const FOUND = { pattern: '违约金', match: 'content', path: '.' }
const files = { '合同.docx': CONTRACT, '汇报.pptx': TALK, '预算.xlsm': BUDGET }

describe('Office files on the release tree', () => {
  it(
    'an opened file reaches the model as lines with their places, a search by content finds the same line, and one taken in is made ready',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const { received, script } = calling()
      const exitCode = await onReleaseTree({ script, ...bypass }, async tree => {
        placed(tree, files)
        for (const [path, line] of [
          ['合同.docx', '付款方式 › 第 1 段\t违约金为合同总价的 5%。'],
          ['汇报.pptx', '第 1 张 › 标题 1\t少等 5 分钟'],
          ['预算.xlsm', '预算!D1\t=B1*C1 → 560000'],
          ['预算.xlsm', '预算!D2\t=SUM(D1:D1) → no value is stored'],
        ] as const) {
          expect(await called(tree, 'open', { path })).toContain(`done Files open path="${path}"`)
          expect(received.at(-1)?.mentions(line), line).toBe(true)
        }
        expect(received.at(-1)?.mentions('with macros, which are not run')).toBe(true)
        expect(await called(tree, 'find', FOUND)).toContain(
          '合同.docx": 付款方式 › 第 1 段\t违约金为合同总价的 5%。',
        )
        const { client, tenant } = mediaClientOf(tree.port, tree.home)
        const ref = await uploaded(client, tenant, 'book-1', BUDGET, MACROS)
        expect(await client['prepare-media']({ tenant, ref: ref as never })).toMatchObject({
          outcome: 'succeeded',
          body: {
            preprocess: {
              kind: 'done',
              representation: {
                outcome: 'converted',
                definition: { name: 'office-excel' },
                engine: { name: 'office.read-text' },
                text: expect.stringContaining('预算!A1:D1\t装修 | 280000 | 2 | 560000'),
              },
            },
          },
        })
        expect(executionFailures(tree.storageRoot)).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a file made from another is handed over when only what was meant changed, and kept back with what else did',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const { script } = calling()
      const exitCode = await onReleaseTree({ script, ...bypass }, async tree => {
        placed(tree, {
          '报价.xlsx': PRICES,
          '改好.xlsx': prices(['甲', 11], ['乙', 20]),
          '改坏.xlsx': prices(['甲', 11], ['乙', 21]),
          '坏了.xlsx': PRICES.subarray(0, 200),
        })
        const from = { base: '报价.xlsx', meant: ['报价!B2'] }
        const good = await called(tree, 'publish', { path: '改好.xlsx', ...from })
        expect(good).toContain(
          'Compared with its base: changed 1 place as meant (报价!B2); nothing else.',
        )
        const bad = await called(tree, 'publish', { path: '改坏.xlsx', ...from })
        expect(bad).toContain('"报价!B3" (cell changed)')
        expect(bad).not.toContain('done Files publish')
        const wider = { base: '报价.xlsx', meant: ['报价'] }
        expect(await called(tree, 'publish', { path: '改坏.xlsx', ...wider })).toContain(
          'changed 2 places as meant',
        )
        expect(await called(tree, 'publish', { path: '坏了.xlsx' })).toContain('cannot be opened')
        expect(await called(tree, 'publish', { path: '改好.xlsx', base: 'none' })).toContain(
          'Not compared: it is new',
        )
        expect(executionFailures(tree.storageRoot)).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  // Only there has the system a way to confine the layout program.
  it.runIf(process.platform === 'darwin')(
    'the formulas of a workbook are counted into it, and a file is shown as it is laid out',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const { received, script } = calling('Office')
      const exitCode = await onReleaseTree({ script, ...bypass }, async tree => {
        placed(tree, { '算.xlsx': SUM, '页.pptx': DECK })
        const counted = await called(tree, 'recalc', { path: '算.xlsx' })
        expect(counted).toContain('done Office recalc path="算.xlsx"')
        expect(counted).toContain('Written: 表!B1 = 42.')
        expect(await called(tree, 'recalc', { path: '算.xlsx' })).toContain(
          'No value had to be written.',
        )
        const shown = await called(tree, 'render', { path: '页.pptx' })
        expect(shown).toContain('done Office render path="页.pptx"')
        expect(shown).toContain('第 1 张 › 标题 1: its words leave it:')
        const media = received.at(-1)?.said.flatMap(({ media: sent }) => sent) ?? []
        expect(media.map(({ kind }) => kind)).toEqual(['image'])
        expect(executionFailures(tree.storageRoot)).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'without the plugin the release starts and runs: such files are kept and opened as files nobody reads, a search passes them by, and the rest is as before',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const { received, script } = calling()
      const options = { script, ...bypass, withoutRows: ['office-files'] }
      const exitCode = await onReleaseTree(options, async tree => {
        placed(tree, { ...files, 'note.txt': new TextEncoder().encode('违约金在合同里') })
        expect(await called(tree, 'open', { path: '合同.docx' })).toContain('done Files open')
        expect(received.at(-1)?.mentions('违约金为合同总价的')).toBe(false)
        const found = await called(tree, 'find', FOUND)
        expect(found).toContain('note.txt":1: 违约金在合同里')
        expect(found).toContain('skipped binary=3')
        expect(await called(tree, 'read', { path: 'note.txt' })).toContain('违约金在合同里')
        const handed = await called(tree, 'publish', { path: '合同.docx', base: '合同.docx' })
        expect(handed).toContain('what compares such files is away now')
        expect(handed).toContain('done Files publish')
        const plain = await called(tree, 'publish', { path: 'note.txt' })
        expect(plain).toContain('done Files publish')
        expect(plain).not.toMatch(/compared/iu)
        const { client, tenant } = mediaClientOf(tree.port, tree.home)
        const ref = await uploaded(client, tenant, 'book-1', BUDGET, MACROS)
        expect(await client['prepare-media']({ tenant, ref: ref as never })).toMatchObject({
          outcome: 'succeeded',
          body: { preprocess: { kind: 'not-needed' } },
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
