import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS, type HygieneBaseline } from '../src/hygiene/baseline.ts'
import { growthViolations, looseBaselineViolations, sizeViolations } from '../src/hygiene/checks.ts'
import { baselineOf } from '../src/hygiene/measure.ts'
import { measureSpec, specShapeViolations } from '../src/hygiene/spec.ts'
import { SPEC, emptyBaseline, measured, repeat } from './fixtures/hygiene/support.ts'

const row = (chars: number) => '字'.repeat(chars)
/** 500 lines, each as long as a line may be: five times what a whole spec may say. */
const packed = repeat(row(500), 500)
const found = (text: string) => measured({ specs: [{ path: SPEC, text }] })
const reported = (text: string, baseline = emptyBaseline()) =>
  sizeViolations(found(text), baseline).map(({ line, message }) => [line, message])
const held = (text: string): HygieneBaseline => baselineOf(found(text), DEFAULT_LIMITS)

describe('how much a spec says', () => {
  it('is reported over its characters, though its lines are few enough', () => {
    expect(specShapeViolations([{ path: SPEC, text: packed }], DEFAULT_LIMITS.specLines)).toEqual([
      expect.objectContaining({ message: '一级标题须正好一个，实际 0 个' }),
      expect.objectContaining({ message: expect.stringContaining('二级标题须恰为') }),
    ])
    expect(reported(packed)).toEqual([[1, '规格 250000 字，超过 50000 字的上限，基线 无条目']])
  })

  it('is reported where one line says too much, at the longest', () => {
    expect(reported([row(500), row(501), row(900), '末行'].join('\n'))).toEqual([
      [3, '超过 500 字的行 2 个、最长 900 字；基线无条目'],
    ])
  })

  it('is left alone at the line', () => {
    expect(reported(repeat(row(500), 100))).toEqual([])
    expect(reported(repeat(row(500), 100) + '\n多')).toHaveLength(1)
  })

  it('does not count what only lays a table out', () => {
    const table = [`| 甲${' '.repeat(600)} | 乙 |`, `| ${'-'.repeat(700)} | --- |`]
    expect(measureSpec(table.join('\n'), 500)).toEqual({
      chars: '| 甲 | 乙 |'.length,
      longLines: { count: 0, longest: 0, longestLine: 0 },
    })
  })
})

describe('a spec that is over the line already', () => {
  const text = `${packed}\n${row(900)}`

  it('passes as it stands, and not with a paragraph more', () => {
    const baseline = held(text)
    expect(reported(text, baseline)).toEqual([])
    expect(looseBaselineViolations(found(text), baseline, () => false)).toEqual([])
    expect(reported(`${text}\n再加一段。`, baseline)).toEqual([
      [1, '规格 250905 字，超过 50000 字的上限，基线 250900'],
    ])
    expect(reported(text.replace(row(900), row(901)), baseline)).toHaveLength(2)
  })

  it('is to be tightened once it says less, and taken out under the line or with the file', () => {
    const loose = (now: string) =>
      looseBaselineViolations(found(now), held(text), () => false).map(({ message }) => message)
    expect(loose(packed)).toEqual([
      '基线过宽，收紧到当前值（字数 250900，现 250000）',
      '基线过宽，收紧到当前值（已无超过 500 字的行）',
    ])
    expect(loose('短')).toContain('基线过宽，收紧到当前值（已不超 50000 字）')
    const gone = looseBaselineViolations(measured(), held(text), () => false)
    expect(gone.map(({ message }) => message)).toEqual([
      '基线过宽，收紧到当前值（文件已不存在）',
      '基线过宽，收紧到当前值（文件已不存在）',
    ])
  })

  it('may not be let grow by writing the baseline anew', () => {
    const grown = held(`${text}\n${row(900)}`)
    expect(growthViolations(grown, held(text)).map(({ message }) => message)).toEqual([
      `基线对基点只许变短：specs.chars ${SPEC} 由 250900 变为 251800`,
      `基线对基点只许变短：specs.longLines ${SPEC} 由 1 个、最长 900 变为 2 个、最长 900`,
    ])
    expect(growthViolations(held(text), emptyBaseline())).toHaveLength(2)
  })
})
