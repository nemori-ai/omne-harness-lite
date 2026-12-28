import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { plainJson } from '../src/folded-entries.ts'
import { estimateTokens, isAnchorTerm, isMachineNumber, upperCount } from '../src/folded-text.ts'

describe('which words of a history the map keeps as anchors', () => {
  it('keeps a capitalised name, a path and a word with a digit', () => {
    expect(isAnchorTerm('Zebraquill')).toBe(true)
    expect(isAnchorTerm('src/main.ts')).toBe(true)
    expect(isAnchorTerm('release42')).toBe(true)
  })

  it('drops short, stop and plain words, call identifiers and punctuation runs', () => {
    expect(isAnchorTerm('ab')).toBe(false)
    expect(isAnchorTerm('plain')).toBe(false)
    expect(isAnchorTerm('toolu_01AbCd')).toBe(false)
    expect(isAnchorTerm('call_9xYz')).toBe(false)
    expect(isAnchorTerm('---')).toBe(false)
    expect(isAnchorTerm('a'.repeat(39))).toBe(false)
  })

  it('drops a long generated identifier of mixed case and digits, but not one with a path or dot', () => {
    expect(isAnchorTerm('aB3cD4eF5gH6iJ7kL8mN9oP')).toBe(false)
    expect(isAnchorTerm('aB3cD4eF5gH6iJ7kL8mN9o.ts')).toBe(true)
    expect(isAnchorTerm('ABCDEFGHIJKLMNOPQRSTUVWX1')).toBe(true)
  })

  it('knows a number a machine made up from a date, a time, a port, a line and a short code', () => {
    const uuid = 'a82d7b58-4a17-4a81-9d30-43da93325562'
    for (const made of [uuid, uuid.toUpperCase(), uuid.replaceAll('-', ''), '66305:1297791'])
      expect(isMachineNumber(made), made).toBe(true)
    expect(isMachineNumber('1798212928198:30318')).toBe(true)
    for (const word of ['2026-12-28', '12:30:45', '8080:80', 'a.ts:12045', '68b50c46', '1297791'])
      expect(isMachineNumber(word), word).toBe(false)
  })

  it('counts the upper-case letters of any script and nothing else', () => {
    expect(upperCount('AbÇdΣ1-')).toBe(3)
    expect(upperCount('东京')).toBe(0)
  })
})

describe('the plain JSON a tool call argument tree spells', () => {
  it('spells every kind, keeping a number as its lexeme', () => {
    expect(
      plainJson({
        kind: 'object',
        entries: [
          { key: 'path', value: { kind: 'string', value: 'memo.txt' } },
          { key: 'lines', value: { kind: 'number', lexeme: '12' } },
          { key: 'all', value: { kind: 'boolean', value: true } },
          { key: 'none', value: { kind: 'null' } },
          { key: 'list', value: { kind: 'array', items: [{ kind: 'string', value: 'a' }] } },
        ],
      }),
    ).toEqual({ path: 'memo.txt', lines: '12', all: true, none: null, list: ['a'] })
  })
})

describe('the estimate of tokens', () => {
  // The rule in its plainest form: a run of word characters by fours, a run of spaces by eights, anything else one each.
  function plainly(text: string): number {
    if (text === '') return 0
    let tokens = 0
    for (const [run] of text.matchAll(/[A-Za-z0-9_]+|[\t\n\v\f\r ]+|[\s\S]/gu)) {
      if (/^[A-Za-z0-9_]/.test(run)) tokens += Math.ceil(run.length / 4)
      else if (/^[\t\n\v\f\r ]/.test(run)) tokens += Math.ceil(run.length / 8)
      else tokens += 1
    }
    return Math.max(1, tokens)
  }

  it('counts any text as the plain rule does', () => {
    const piece = fc.oneof(
      fc.string({ unit: 'binary' }),
      fc.stringMatching(/^[a-z_]{1,20}$/),
      fc.constantFrom(
        ' ',
        '    ',
        '\n\n',
        '\t',
        '{"',
        '中文',
        '😀',
        '\u00a0',
        '\ud800',
        '\udc00',
        'a😀b',
      ),
    )
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), pieces => {
        const text = pieces.join('')
        expect(estimateTokens(text)).toBe(plainly(text))
      }),
      { numRuns: 2000 },
    )
  })
})
