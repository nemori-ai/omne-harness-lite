import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkOffice, compareOffice, readOffice } from '@omne-harness/office-files'
import { document, wholeBook } from '@omne-harness/office-files/testing'
import { afterAll, describe, expect, it } from 'vitest'

const SKILL = fileURLToPath(new URL('../skills/office-files/', import.meta.url))
const LIMITS = { entries: 1_000, expandedBytes: 1e8, saidCharacters: 1e7 }
const at = (...path: readonly string[]) => join(SKILL, ...path)
const samples = readdirSync(at('samples'))
const pages = readdirSync(at('references'))
const pit = (name: string) => readFileSync(new URL(`./pits/${name}.xlsx`, import.meta.url))

describe('what the skill says breaks without a word', () => {
  const after = (name: string, meant: readonly string[]) => {
    const input = { base: pit('book'), now: pit(name), isNew: false, meant, at: 0 }
    const compared = compareOffice(input, LIMITS)
    if (compared.kind !== 'beyond') throw new Error(compared.kind)
    return compared.beyond
  }
  const trouble = (bytes: Uint8Array) =>
    checkOffice({ bytes }, LIMITS).checks.flatMap(each =>
      'found' in each ? each.found.map(({ says }) => `${each.name}: ${says}`) : [],
    )

  it('a library that saves a whole workbook drops a shape', () => {
    expect(after('book-saved-again', [])).toEqual([
      { at: '预算 › 文本框 1', what: '文本框', how: 'gone' },
    ])
  })

  it('a row put in leaves formulas and the chart at the old place', () => {
    const left = after('book-row-put-in', ['预算!3:3']).filter(({ how }) => how === 'left-behind')
    expect(left.map(each => each.at)).toEqual(
      expect.arrayContaining(['预算!D6', '说明!A1', '预算 › 图表 1']),
    )
  })

  it('a formula just written has no value', () => {
    expect(trouble(pit('book'))).toContain('not-calculated: no value is stored')
  })

  it('a function or a font of one program only', () => {
    const made = wholeBook('<c r="A1"><f>_xlfn.XLOOKUP(1,B:B,C:C)</f><v>1</v></c>')
    expect(trouble(made).join()).toContain('XLOOKUP: a function that older')
    const title =
      '<w:p><w:r><w:rPr><w:rFonts w:eastAsia="方正小标宋简体"/></w:rPr><w:t>通知</w:t></w:r></w:p>'
    expect(trouble(document(title)).join()).toContain('the font 方正小标宋简体')
  })
})

describe('the pages and the samples', () => {
  it('the skill names every page, and the pages name every sample once and no other', () => {
    const main = readFileSync(at('SKILL.md'), 'utf8')
    for (const page of pages) expect(main).toContain(`(references/${page})`)
    const named = pages.flatMap(page =>
      [...readFileSync(at('references', page), 'utf8').matchAll(/^\| `([^`]+)` \|/gmu)].map(
        ([, name]) => name,
      ),
    )
    expect(named.toSorted()).toEqual(samples.toSorted())
  })

  it.each(samples)('%s opens, says something, and nothing is wrong in it', name => {
    const bytes = readFileSync(at('samples', name))
    expect(readOffice(bytes, LIMITS)).toMatchObject({ isSilent: false })
    const { checks } = checkOffice({ bytes }, LIMITS)
    const wrong = checks.filter(
      each => each.weight === 'trouble' && 'found' in each && each.found.length > 0,
    )
    expect(wrong).toEqual([])
  })
})

describe('the script', () => {
  const own = realpathSync(mkdtempSync(join(tmpdir(), 'office-script-')))
  afterAll(() => rmSync(own, { recursive: true }))
  const ran = (...args: readonly string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [at('scripts', 'office.mjs'), ...args],
      { encoding: 'utf8' },
    )
    return { status, said: `${stdout}${stderr}` }
  }
  const sheet = at('samples', 'sheet-good.xlsx')
  const made = join(own, 'made.xlsx')
  const changes = (list: unknown) => {
    const path = join(own, 'changes.json')
    writeFileSync(path, JSON.stringify(list))
    return path
  }

  it('changes the places named and nothing else, and takes a formula with its sign', () => {
    const asked = changes([
      { at: '预算!B9', value: 310_000 },
      { at: '预算!E9', formula: '=B9*C9' },
    ])
    expect(ran('edit', sheet, made, asked)).toMatchObject({ status: 0 })
    const input = { base: readFileSync(sheet), now: readFileSync(made), isNew: false, at: 0 }
    const compared = compareOffice({ ...input, meant: ['预算!B9'] }, LIMITS)
    expect(compared).toMatchObject({ kind: 'within', changed: [{ at: '预算!B9' }] })
  })

  it('writes nothing when one change cannot be made, and says which and why', () => {
    rmSync(made, { force: true })
    const asked = changes([
      { at: '预算!B9', value: 1 },
      { at: '没有这张表!A1', value: 1 },
      { at: '预算!B10', from: 'a', to: 'b' },
    ])
    const { status, said } = ran('edit', sheet, made, asked)
    expect(status).toBe(1)
    expect(said).toMatch(/没有这张表!A1|预算!B10/u)
    expect(readdirSync(own)).not.toContain('made.xlsx')
  })

  it('never writes over the file it was given, and tells how it is used', () => {
    expect(ran('edit', sheet, sheet, changes([{ at: '预算!B9', value: 1 }]))).toMatchObject({
      status: 2,
      said: expect.stringContaining('another one'),
    })
    expect(ran('edit', sheet, made, changes([{ at: '预算!B9' }]))).toMatchObject({ status: 2 })
    expect(ran()).toMatchObject({ status: 2, said: expect.stringContaining('office.mjs edit') })
  })

  it('says what is wrong in a file, and what has to be there and is not', () => {
    const { status, said } = ran('check', sheet)
    expect(status).toBe(0)
    expect(said).toMatch(/^Looked into the file: nothing wrong was found\.\nTo know of it:\n/u)
    expect(said).toContain(
      'Numbers leaves them out; what they tell has to stand in words too: 预算!',
    )
    expect(ran('check', sheet, '每家店上限')).toMatchObject({ status: 0 })
    expect(ran('check', sheet, '税率')).toMatchObject({
      status: 1,
      said: expect.stringContaining('"税率" is nowhere'),
    })
  })
})
