import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  changeBetween,
  drawnEdits,
  drawnText,
  indentOf,
  splicesAfter,
  typedInto,
  type Splice,
} from '../src/model/file-text.ts'

const applied = (text: string, splices: readonly Splice[]): string =>
  splices
    .toReversed()
    .reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text)

const ending = fc.constantFrom('\n', '\r\n', '\r')
const line = fc
  .tuple(fc.constantFrom('', 'a', 'b', '字', '  x', '😀'), ending)
  .map(([text, end]) => text + end)
const file = fc
  .tuple(fc.constantFrom('', '\uFEFF'), fc.array(line, { maxLength: 8 }), fc.constantFrom('', 'z'))
  .map(([mark, lines, last]) => mark + lines.join('') + last)

const typing = fc.record({
  at: fc.nat(40),
  removes: fc.nat(6),
  insert: fc.constantFrom('', 'k', '\n', 'm\nn'),
})
const spliceOf = (
  text: string,
  { at, removes, insert }: { at: number; removes: number; insert: string },
): Splice => {
  const from = at % (text.length + 1)
  return { from, to: Math.min(text.length, from + removes), insert }
}

describe('the text of a file and the one an editor holds', () => {
  it('what is typed is what the file then says, and nothing beside it changes, whatever the endings', () => {
    fc.assert(
      fc.property(file, typing, (before, how) => {
        const drawn = drawnText(before)
        const splice = spliceOf(drawn.text, how)
        const after = typedInto(before, [splice])
        expect(drawnText(after).text).toBe(applied(drawn.text, [splice]))
        expect(after.startsWith(before.slice(0, drawn.toFile(splice.from)))).toBe(true)
        expect(after.endsWith(before.slice(drawn.toFile(splice.to)))).toBe(true)
      }),
      { numRuns: 2000 },
    )
  })

  it('what was changed at the beginning and at the end touches no line between them', () => {
    const into = (from: string, to: string) => {
      const splices = drawnEdits(from, to)
      expect(applied(from, splices)).toBe(to)
      return splices
    }
    expect(into('a\nb\nc\nd\n', 'x\na\nb\nc\nd\ne\n')).toEqual([
      { from: 0, to: 0, insert: 'x\n' },
      { from: 8, to: 8, insert: 'e\n' },
    ])
    expect(into('a\nb\nc', 'a!\nb\nc\nd')).toEqual([
      { from: 1, to: 1, insert: '!' },
      { from: 5, to: 5, insert: '\nd' },
    ])
    expect(into('a\n', '')).toHaveLength(1)
    expect(into('', 'a')).toHaveLength(1)
    expect(into('same', 'same')).toEqual([])
  })

  it('what others changed leads the editor to exactly what the file says now', () => {
    fc.assert(
      fc.property(file, file, (from, to) => {
        expect(applied(drawnText(from).text, drawnEdits(from, to))).toBe(drawnText(to).text)
      }),
      { numRuns: 2000 },
    )
  })

  it('what was typed where nothing changed stays, by where it stands after the changes', () => {
    const changes = drawnEdits('a\nb\nc\nd\ne\n', 'new\na\nb\nc\nD\ne\nend\n')
    const typed = [
      { from: 3, to: 3, insert: '!' },
      { from: 6, to: 7, insert: '?' },
      { from: 9, to: 9, insert: '.' },
    ]
    expect(splicesAfter(changes, typed)).toEqual([
      { from: 7, to: 7, insert: '!' },
      { from: 13, to: 13, insert: '.' },
    ])
  })

  it('every place in the editor has one in the file, and leads back', () => {
    fc.assert(
      fc.property(file, text => {
        const { text: drawn, toFile, toDrawn } = drawnText(text)
        for (let at = 0; at <= drawn.length; at += 1) expect(toDrawn(toFile(at))).toBe(at)
      }),
    )
  })

  it('a new line ends as the one above it, and the first of a file as the rest of it', () => {
    expect(typedInto('a\r\nb\r\n', [{ from: 3, to: 3, insert: '\nc' }])).toBe('a\r\nb\r\nc\r\n')
    expect(typedInto('\uFEFFa\r\n', [{ from: 0, to: 0, insert: 'k\n' }])).toBe('\uFEFFk\r\na\r\n')
    expect(typedInto('a\nb', [{ from: 3, to: 3, insert: '\n' }])).toBe('a\nb\n')
    expect(typedInto('one\rtwo', [{ from: 7, to: 7, insert: '\n' }])).toBe('one\rtwo\r')
    expect(typedInto('x\ry\n', [{ from: 2, to: 2, insert: '\n' }])).toBe('x\r\ry\n')
    expect(typedInto('x\ry\nz', [{ from: 2, to: 3, insert: '\n' }])).toBe('x\r\r\n\nz')
    expect(typedInto('x\ry\nz', [{ from: 2, to: 3, insert: '' }])).toBe('x\r\n\nz')
  })

  it('tells the one stretch where two texts differ, and what a step of indentation is', () => {
    expect(changeBetween('abcXdef', 'abcYYdef')).toEqual({ from: 3, to: 4, insert: 'YY' })
    expect(changeBetween('aa', 'aaa')).toEqual({ from: 2, to: 2, insert: 'a' })
    expect(changeBetween('same', 'same')).toEqual({ from: 4, to: 4, insert: '' })
    expect(indentOf('all:\n\tgcc a.c\n')).toBe('\t')
    expect(indentOf('/*\n * said\n */\nif (a) {\n    b()\n}')).toBe('    ')
    expect(indentOf('a\nb')).toBe('  ')
  })
})
