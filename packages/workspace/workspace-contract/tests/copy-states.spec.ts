import { describe, expect, it } from 'vitest'
import {
  copyAfterLanding,
  onCopy,
  type CopyFacts,
  type CopyOperation,
  type CopyState,
} from '@omne-harness/workspace-contract'

const NOW = 1_000
const FACTS: CopyFacts = { hasChanges: true, hasMarkers: false, nowMs: NOW, keepMs: 50 }
const OPERATIONS: readonly CopyOperation[] = [
  'look',
  'finish',
  'take-in',
  'go-back',
  'discard',
  'bring-back',
]

/** Where it goes to, or in brackets why not; `-` is no change. */
const TABLE: Readonly<Record<string, readonly [CopyState, readonly string[]]>> = {
  'being built': [
    { kind: 'building' },
    [
      '(not-built)',
      '(not-built)',
      '(not-built)',
      '(not-built)',
      'stop-building > closed until 1000',
      '(not-discarded)',
    ],
  ],
  open: [
    { kind: 'open' },
    [
      'look > open',
      'queue > landing',
      'take-in > open',
      'record-and-go-back > open',
      'close > closed until 1050',
      '(not-discarded)',
    ],
  ],
  'landing, nothing on record': [
    { kind: 'landing', isRecorded: false },
    [
      'look > landing',
      '-',
      '-',
      '(landing)',
      'stop-landing-and-close > closed until 1050',
      '(not-discarded)',
    ],
  ],
  'landing, on record': [
    { kind: 'landing', isRecorded: true },
    ['look > landing, on record', '-', '-', '(landing)', '(being-written)', '(not-discarded)'],
  ],
  'sent back, nothing in the source': [
    { kind: 'rework', isPartly: false },
    [
      'look-with-clashes > rework',
      'queue > landing',
      'take-in > rework',
      'undo-taking-in > open',
      'stop-landing-and-close > closed until 1050',
      '(not-discarded)',
    ],
  ],
  'sent back, a part in the source': [
    { kind: 'rework', isPartly: true },
    [
      'look-with-clashes > rework, partly',
      'queue > landing, on record',
      'take-in > rework, partly',
      '(partly-in-source)',
      '(being-written)',
      '(not-discarded)',
    ],
  ],
  unfinished: [
    { kind: 'unfinished' },
    [
      'look-with-unwritten > unfinished',
      'write-on > landing, on record',
      '-',
      '(partly-in-source)',
      'close > closed until 1050',
      '(not-discarded)',
    ],
  ],
  'closed and kept': [
    { kind: 'closed', keptUntilMs: NOW + 1 },
    [
      'look-at-last > closed until 1001',
      '(closed)',
      '(closed)',
      '(closed)',
      '-',
      'lay-out-again > open',
    ],
  ],
  'closed and kept no more': [
    { kind: 'closed', keptUntilMs: NOW },
    ['look-at-last > closed until 1000', '(closed)', '(closed)', '(closed)', '-', '(expired)'],
  ],
}

const said = (state: CopyState): string => {
  switch (state.kind) {
    case 'landing':
      return state.isRecorded ? 'landing, on record' : 'landing'
    case 'rework':
      return state.isPartly ? 'rework, partly' : 'rework'
    case 'closed':
      return `closed until ${state.keptUntilMs}`
    default:
      return state.kind
  }
}

const became = (state: CopyState, operation: CopyOperation, facts: CopyFacts): string => {
  const decision = onCopy(state, operation, facts)
  if (decision.kind === 'refused') return `(${decision.reason})`
  return decision.kind === 'unchanged' ? '-' : `${decision.effect} > ${said(decision.next)}`
}

describe('every operation on a copy has an answer in every state', () => {
  for (const [name, [state, cells]] of Object.entries(TABLE))
    it.each(OPERATIONS.map((operation, at) => [operation, cells[at]!] as const))(
      `${name}: %s answers %s`,
      (operation, cell) => {
        expect(became(state, operation, FACTS)).toBe(cell)
      },
    )
})

it('does not land a copy that changed nothing, nor one whose clashes still stand in its files', () => {
  expect(became({ kind: 'open' }, 'finish', { ...FACTS, hasChanges: false })).toBe('-')
  for (const isPartly of [true, false])
    expect(became({ kind: 'rework', isPartly }, 'finish', { ...FACTS, hasMarkers: true })).toBe(
      '(markers-left)',
    )
  for (const kind of ['open', 'unfinished'] as const)
    expect(became({ kind }, 'finish', { ...FACTS, hasMarkers: true })).toBe('(markers-left)')
})

it.each([
  ['landed', false, 'open'],
  ['landed', true, 'open'],
  ['sent-back', false, 'rework'],
  ['sent-back', true, 'rework, partly'],
  ['stopped', false, 'open'],
  ['stopped', true, 'unfinished'],
] as const)(
  'after a landing that %s, with a part in the source %s, a copy is %s',
  (exit, isPartly, state) => {
    expect(said(copyAfterLanding(exit, isPartly))).toBe(state)
  },
)
