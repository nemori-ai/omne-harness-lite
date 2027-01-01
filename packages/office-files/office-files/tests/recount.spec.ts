import { editOffice, withCounted, withoutMacros, type CountInput } from '@omne-harness/office-files'
import {
  packed,
  relations,
  sheetXml,
  workbook,
  type MadeCell,
} from '@omne-harness/office-files/testing'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { readZip, unpacked } from '../src/zip.ts'
import { LIMITS } from './said.ts'

function partsOf(bytes: Uint8Array) {
  const parts = readZip(bytes, LIMITS)
  if (typeof parts === 'string') throw new Error(parts)
  return parts
}
const book = (rows: readonly (readonly MadeCell[])[]) => workbook([['表', sheetXml(rows)]])
const sheetOf = (bytes: Uint8Array) =>
  new TextDecoder().decode(unpacked(partsOf(bytes).get('xl/worksheets/sheet1.xml')!))
function counted(input: CountInput) {
  const made = withCounted(input, LIMITS)
  if (typeof made === 'string') throw new Error(made)
  return made
}
const raw = (cells: string) =>
  workbook([['表', `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`]])

describe('a workbook that was counted', () => {
  it('gets the values of formulas that kept none, each of its kind', () => {
    const bytes = raw(
      '<c r="A1" s="3"><f>1+1</f></c><c r="B1"><f>"a"&amp;"&lt;"</f><v/></c><c r="C1" t="n"><f>1=1</f></c><c r="D1"><f>1/0</f></c><c r="E1"><v>7</v></c><c r="F1" t="inlineStr"><is><t>字</t></is></c>',
    )
    const by = raw(
      '<c r="A1"><f>1+1</f><v>2</v></c><c r="B1" t="str"><f>"a"&amp;"&lt;"</f><v>a&lt;</v></c><c r="C1" t="b"><f>1=1</f><v>1</v></c><c r="D1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="E1"><v>8</v></c>',
    )
    const made = counted({ bytes, counted: by })
    expect(sheetOf(made.bytes)).toContain(
      '<c r="A1" s="3"><f>1+1</f><v>2</v></c><c r="B1" t="str"><f>"a"&amp;"&lt;"</f><v>a&lt;</v></c><c r="C1" t="b"><f>1=1</f><v>1</v></c><c r="D1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="E1"><v>7</v></c><c r="F1" t="inlineStr"><is><t>字</t></is></c>',
    )
    expect(made.written).toEqual([
      { at: '表!A1', value: '2' },
      { at: '表!B1', value: 'a<' },
      { at: '表!C1', value: '1' },
      { at: '表!D1', value: '#DIV/0!' },
    ])
    expect([made.apart, made.uncounted]).toEqual([[], []])
  })

  it('is given back as it came when every value is right', () => {
    const bytes = book([[1, { f: 'A1*3', v: 3 }, { f: 'A1/3', v: '' }]])
    const by = book([[1, { f: 'A1*3', v: 3.000000000000001 }, { f: 'A1/3', v: '' }]])
    expect(counted({ bytes, counted: by }).bytes).toBe(bytes)
  })

  it('keeps a value that another count gives otherwise, and tells of both', () => {
    const bytes = book([[1, { f: 'SUBTOTAL(9,A1)', v: 1 }]])
    const made = counted({ bytes, counted: book([[1, { f: 'SUBTOTAL(9,A1)', v: 2 }]]) })
    expect(made).toEqual({
      bytes,
      written: [],
      apart: [{ at: '表!B1', kept: '1', counted: '2' }],
      uncounted: [],
    })
  })

  it('takes a new value where it hangs on what changed since the base, and there alone', () => {
    const base = book([[2, { f: 'A1*2', v: 4 }, { f: 'B1+1', v: 5 }, 9, { f: 'D1', v: 9 }]])
    const edited = editOffice(base, [{ at: '表!A1', value: 3 }], LIMITS)
    if (typeof edited === 'string' || 'refused' in edited) throw new Error('not edited')
    const by = book([[3, { f: 'A1*2', v: 6 }, { f: 'B1+1', v: 7 }, 9, { f: 'D1', v: 8 }]])
    const made = counted({ bytes: edited.bytes, counted: by, base })
    expect(made.written).toEqual([
      { at: '表!B1', value: '6' },
      { at: '表!C1', value: '7' },
    ])
    expect(made.apart).toEqual([{ at: '表!E1', kept: '9', counted: '8' }])
  })

  it('takes a new value where the formula itself is another, and not where only the looks are', () => {
    const sheet = (twice: string, style: string, values: readonly string[]) =>
      packed('excel', {
        'xl/workbook.xml': '<workbook><sheets><sheet name="表" r:id="s0"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': relations(
          ['s0', 'worksheet', 'worksheets/sheet1.xml'],
          ['st', 'styles', 'styles.xml'],
        ),
        'xl/styles.xml':
          '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/></cellXfs></styleSheet>',
        'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>${twice}</f><v>${values[0]!}</v></c><c r="C1" s="${style}"><f>A1+1</f><v>${values[1]!}</v></c><c r="D1"><f>NOW()</f><v>${values[2]!}</v></c><c r="E1"><f>1+1</f><v>${values[3]!}</v></c></row></sheetData></worksheet>`,
      })
    const made = counted({
      bytes: sheet('A1*3', '1', ['4', '9', '5', '8']),
      counted: sheet('A1*3', '1', ['6', '3', '7', '2']),
      base: sheet('A1*2', '0', ['4', '9', '5', '7']),
    })
    // What a formula such as NOW() takes cannot be told, so any change may have reached it.
    expect(made.written).toEqual([
      { at: '表!B1', value: '6' },
      { at: '表!D1', value: '7' },
    ])
    expect(made.apart).toEqual([
      { at: '表!C1', kept: '9', counted: '3' },
      { at: '表!E1', kept: '8', counted: '2' },
    ])
  })

  it('leaves what cannot be counted here, and says why', () => {
    const bytes = book([[{ f: 'NEWFUNCTION(1)' }, { f: '[1]Sheet1!A1', v: 5 }, { f: '1+1' }]])
    const wrong = '<c r="A1" t="e"><f>NEWFUNCTION(1)</f><v>#NAME?</v></c>'
    const by = raw(`${wrong}<c r="B1" t="e"><f>x</f><v>#REF!</v></c>`)
    expect(counted({ bytes, counted: by })).toEqual({
      bytes,
      written: [],
      apart: [],
      uncounted: [
        { at: '表!A1', why: 'unknown-name' },
        { at: '表!B1', why: 'outside' },
        { at: '表!C1', why: 'no-answer' },
      ],
    })
  })

  it('fills in all the cells that one formula fills', () => {
    const array = (values: string[]) =>
      raw(
        `<c r="A1"><v>1</v></c><c r="B1"><f t="array" ref="B1:C1">A1:B1*2</f>${values[0]!}</c><c r="C1">${values[1]!}</c>`,
      )
    const made = counted({
      bytes: array(['', '']),
      counted: array(['<v>2</v>', '<v>4</v>']),
    })
    expect(made.written.map(({ at }) => at)).toEqual(['表!B1', '表!C1'])
    expect(sheetOf(made.bytes)).toBe(sheetOf(array(['<v>2</v>', '<v>4</v>'])))
  })

  it('has nothing but the values of its formulas another, whatever they were', () => {
    const value = fc.option(fc.oneof(fc.integer(), fc.constantFrom('字', 'a & <b>')), {
      nil: undefined,
    })
    const cell = fc.record({ isFormula: fc.boolean(), kept: value, now: value })
    fc.assert(
      fc.property(fc.array(cell, { minLength: 1, maxLength: 8 }), cells => {
        const madeOf = (which: 'kept' | 'now') =>
          book([
            cells.map(({ isFormula, kept, ...each }): MadeCell => {
              const held = which === 'kept' ? kept : each.now
              return isFormula ? { f: '1+1', ...(held !== undefined && { v: held }) } : (kept ?? '')
            }),
          ])
        const bytes = madeOf('kept')
        const made = counted({ bytes, counted: madeOf('now') })
        const bare = (each: Uint8Array) =>
          sheetOf(each)
            .replaceAll(/(<f>[^<]*<\/f>)<v>[^<]*<\/v>/gu, '$1')
            .replaceAll(/ t="str"(?=><f>)/gu, '')
        expect(bare(made.bytes)).toBe(bare(bytes))
        const [before, after] = [partsOf(bytes), partsOf(made.bytes)]
        for (const [name, entry] of before)
          if (name !== 'xl/worksheets/sheet1.xml')
            expect(after.get(name)!.packed).toEqual(entry.packed)
      }),
    )
  })

  it('tells of a file that cannot be read', () => {
    const bytes = book([[1]])
    expect(withCounted({ bytes, counted: new Uint8Array(9) }, LIMITS)).toBe('damaged')
    expect(withCounted({ bytes: new Uint8Array(9), counted: bytes }, LIMITS)).toBe('damaged')
    expect(withCounted({ bytes, counted: bytes, base: new Uint8Array(9) }, LIMITS)).toBe('damaged')
    expect(withoutMacros(new Uint8Array(9), LIMITS)).toBe('damaged')
  })
})

describe('a file as it is given to another program', () => {
  const MACROS = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'
  const withMacros = packed(
    'excel',
    {
      'xl/workbook.xml': '<workbook><sheets><sheet name="表" r:id="s0"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['v', 'vbaProject', 'vbaProject.bin'],
      ),
      'xl/worksheets/sheet1.xml': sheetXml([[1, { f: 'A1*2' }]]),
      'xl/vbaProject.bin': 'macros',
    },
    MACROS,
  )

  it('has no macros, and the file they were in keeps them', () => {
    const copy = withoutMacros(withMacros, LIMITS)
    if (typeof copy === 'string') throw new Error(copy)
    expect(copy.kind).toBe('excel')
    const parts = partsOf(copy.bytes)
    expect([...parts.keys()]).not.toContain('xl/vbaProject.bin')
    const types = new TextDecoder().decode(unpacked(parts.get('[Content_Types].xml')!))
    expect(types).toContain('spreadsheetml.sheet.main+xml')
    expect(types).not.toContain('macroEnabled')
    const made = counted({ bytes: withMacros, counted: book([[1, { f: 'A1*2', v: 2 }]]) })
    expect(made.written).toEqual([{ at: '表!B1', value: '2' }])
    expect(partsOf(made.bytes).get('xl/vbaProject.bin')!.packed).toEqual(
      partsOf(withMacros).get('xl/vbaProject.bin')!.packed,
    )
  })

  it.each([
    ['word', 'word/document.xml', 'vnd.ms-word.document', 'wordprocessingml.document'],
    [
      'powerpoint',
      'ppt/presentation.xml',
      'vnd.ms-powerpoint.slideshow',
      'presentationml.presentation',
    ],
  ] as const)('is a plain one of its kind: %s', (kind, main, type, plain) => {
    const bytes = packed(kind, { [main]: '<x/>' }, `application/${type}.macroEnabled.main+xml`)
    const copy = withoutMacros(bytes, LIMITS)
    if (typeof copy === 'string') throw new Error(copy)
    expect(copy.kind).toBe(kind)
    const types = unpacked(partsOf(copy.bytes).get('[Content_Types].xml')!)
    expect(new TextDecoder().decode(types)).toContain(`officedocument.${plain}.main+xml`)
  })

  it('is the same when it has none', () => {
    const plain = book([[1]])
    expect(withoutMacros(plain, LIMITS)).toEqual({ kind: 'excel', bytes: plain })
  })
})
