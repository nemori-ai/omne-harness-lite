import { describe, expect, it } from 'vitest'
import { plainJson } from '../src/folded-entries.ts'
import { isAnchorTerm, upperCount } from '../src/folded-text.ts'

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
