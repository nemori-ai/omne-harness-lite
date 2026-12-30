import type { HistoryEntry } from '@omne-harness/session-contract'
import type { QueryLimits, SearchQuery } from '../src/index.ts'
import { testEntry, type TestBlock } from '../src/testing.ts'

export const LIMITS: QueryLimits = {
  maxGramsPerLiteral: 16,
  maxAlternatives: 32,
  maxLiterals: 8,
  maxLiteralLength: 256,
  maxPatternLength: 512,
  maxProgramSize: 4096,
  maxScopeSessions: 64,
  closest: {
    ranking: { k1: 1.2, b: 0.75, usualLength: 1500 },
    judged: 100,
    rowsOfTheRarest: 60_000,
    measuredRows: 4000,
    longTextBytes: 10_000,
    pieces: { own: 48, elsewhere: 96 },
    joining: 10,
  },
}

export { tree, type TestBlock } from '../src/testing.ts'

let serial = 0

/** A log entry as the history read gives it; only what the search reads is filled in. */
export function entryOf(kind: string, blocks: readonly TestBlock[], id?: string): HistoryEntry {
  serial += 1
  return testEntry({ kind, blocks }, id ?? String(serial), String(serial))
}

export function queryOf(over: Partial<SearchQuery> & Pick<SearchQuery, 'content'>): SearchQuery {
  return {
    scope: { kind: 'tenant' },
    archived: 'all',
    workspace: null,
    from: null,
    to: null,
    kinds: [],
    parts: [],
    modelReadable: 'any',
    ...over,
  }
}

export const literals = (
  all: readonly string[],
  caseSensitive = false,
): SearchQuery['content'] => ({
  kind: 'literals',
  all,
  caseSensitive,
})
export const closest = (text: string, elsewhere?: string): SearchQuery['content'] => ({
  kind: 'closest',
  text,
  ...(elsewhere === undefined ? {} : { elsewhere }),
})
export const regex = (pattern: string, caseSensitive = false): SearchQuery['content'] => ({
  kind: 'regex',
  pattern,
  caseSensitive,
})

export { ALPHABET, random, randomText } from '../src/testing.ts'
