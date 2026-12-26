import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { linesOfReading } from '../src/model/lines-of-reading.ts'
import { storedLines } from '../src/model/stored-lines.ts'

const text = (...lines: string[]) => lines.map(line => `${line}\n`).join('')
const STORED = text('one', 'two', 'three', 'four', 'five')

describe('the lines of what is chosen are those of the version its source keeps (FV-11)', () => {
  it.each([
    ['nothing typed', STORED, [2, 3], [2, 3], false],
    [
      'typed above',
      text('zero', 'half', 'one', 'two', 'three', 'four', 'five'),
      [4, 5],
      [2, 3],
      false,
    ],
    ['taken out above', text('three', 'four', 'five'), [1, 2], [3, 4], false],
    ['typed below', `${STORED}six\n`, [2, 2], [2, 2], false],
    ['one of them changed', text('one', 'TWO', 'three', 'four', 'five'), [1, 3], [1, 3], true],
    [
      'all of it typed in between',
      text('one', 'two', 'new', 'three', 'four', 'five'),
      [3, 3],
      [2, 2],
      true,
    ],
    [
      'typed before all of it',
      text('new', 'one', 'two', 'three', 'four', 'five'),
      [1, 1],
      [1, 1],
      true,
    ],
    ['some taken out between', text('one', 'five'), [1, 2], [1, 5], true],
    ['two gave way to one', text('one', 'both', 'four', 'five'), [2, 2], [2, 3], true],
  ])('%s', (_, shown, [from, to], [storedFrom, storedTo], isDrafted) => {
    expect(storedLines(STORED, shown, { from: from!, to: to! })).toEqual({
      lines: { from: storedFrom, to: storedTo },
      isDrafted,
    })
  })

  it('a line that is as it was kept is told by its own number, whatever is typed around it', () => {
    const line = fc.constantFrom('a', 'b', 'c', 'd', '')
    const edit = fc.record({
      at: fc.nat(12),
      cut: fc.nat(3),
      put: fc.array(line, { maxLength: 3 }),
    })
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 2, maxLength: 5 }), { minLength: 1, maxLength: 12 }),
        fc.array(edit, { maxLength: 3 }),
        (names, edits) => {
          const stored = names.map(name => `=${name.replaceAll('\n', '')}`)
          fc.pre(new Set(stored).size === stored.length)
          const shown = edits.reduce(
            (all, { at, cut, put }) => all.toSpliced(at % (all.length + 1), cut, ...put),
            [...stored],
          )
          for (const [at, name] of shown.entries()) {
            const line = { from: at + 1, to: at + 1 }
            const found = storedLines(text(...stored), text(...shown), line)
            const kept = found.lines.from
            expect(kept).toBeGreaterThanOrEqual(1)
            expect(kept).toBeLessThanOrEqual(stored.length)
            if (!found.isDrafted) expect(stored[kept - 1]).toBe(name)
          }
        },
      ),
    )
  })
})

describe('what is read finds its lines in the source only when it stands there once', () => {
  const SOURCE = '# 折扣\n\n满 **100** 减 [20](a.md)，\n每单一次。\n\n- 满 50 不减\n- 每单一次\n'
  it.each([
    ['满 100 减', { from: 3, to: 3 }],
    ['折扣\n满 100', { from: 1, to: 3 }],
    ['满 50 不减', { from: 6, to: 6 }],
    ['每单一次', null],
    ['没有这句', null],
    ['。', null],
  ])('%j', (words, lines) => expect(linesOfReading(SOURCE, words)).toEqual(lines))
})
