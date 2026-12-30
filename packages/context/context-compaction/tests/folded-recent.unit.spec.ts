import type { Message } from '@omne-harness/message'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import { writeFold, type FoldMaterial } from '../src/folded-encoder.ts'
import { NOTHING_LEFT_OUT } from '../src/folded-ledger.ts'
import {
  STATEMENTS_HEADER,
  buildStatements as buildWith,
  quoteLatest as quoteWith,
  statementsIn,
  type Statement,
} from '../src/folded-recent.ts'
import { changesOf } from '../src/folded-spine.ts'
import { estimateTokens } from '../src/folded-text.ts'
import { assistantMessage, entry, makeInput, toolMessage, userMessage } from './folded-fixture.ts'

const buildStatements = (statements: readonly Statement[], budgetTokens: number) =>
  buildWith(statements, budgetTokens, DEFAULT_COMPACTION_CONFIGURATION)
const quoteLatest = (messages: readonly Message[], budgetTokens: number) =>
  quoteWith(messages, budgetTokens, DEFAULT_COMPACTION_CONFIGURATION)
const said = (...texts: string[]): Statement[] =>
  texts.map((text, at) => ({ ordinal: at + 1, text }))

describe('the latest statements of the user', () => {
  it('quotes as much of the answered reply as the configuration says', () => {
    const [last] = said('Do it.')
    const answers = { ordinal: 0, text: 'word '.repeat(2000) }
    const sizeAt = (answeredMostTokens: number) => {
      const configuration = { ...DEFAULT_COMPACTION_CONFIGURATION, answeredMostTokens }
      const { text } = buildWith([{ ...last!, answers }], 100_000, configuration)
      return estimateTokens(text)
    }
    expect(sizeAt(1500) - sizeAt(750)).toBeGreaterThan(600)
  })

  const line = fc.oneof(
    fc.string({ maxLength: 40 }).map(text => text.replaceAll(/[\r\n]/gu, ' ')),
    fc.constantFrom('', '> [user e7]', '> > quoted', '## Latest Messages', 'e3: not a label'),
  )
  const text = fc.array(line, { minLength: 1, maxLength: 6 }).map(lines => lines.join('\n'))

  it('reads back what it wrote, whatever was said and whatever follows', () => {
    fc.assert(
      fc.property(fc.array(text, { minLength: 1, maxLength: 3 }), texts => {
        const built = buildStatements(said(...texts), 100_000)
        expect(built.whole).toBe(true)
        expect(statementsIn(`before\n\n${built.text}\n\n## Next part\n> > stray`)).toEqual(
          said(...texts),
        )
      }),
    )
    expect(statementsIn('> [user e1]\n> > no header above it')).toEqual([])
  })

  it('keeps to its room, and the two ends of a statement that is longer', () => {
    const long = fc.record({
      words: fc.integer({ min: 200, max: 4000 }),
      word: fc.constantFrom('word ', '页头改成蓝色，', '😀😀 ', 'x\n'),
      room: fc.integer({ min: 100, max: 900 }),
    })
    fc.assert(
      fc.property(long, ({ words, word, room }) => {
        const whole = `BEGIN ${word.repeat(words)} END`
        const built = buildStatements(said(whole), room)
        expect(built.text.isWellFormed()).toBe(true)
        expect(estimateTokens(built.text)).toBeLessThanOrEqual(room + 2)
        const [read] = statementsIn(built.text)
        if (built.text.includes('characters left out')) {
          const [head = '', count, tail = ''] =
            read?.text.split(/\n\[(\d+) characters left out\]\n/u) ?? []
          expect(built.whole).toBe(false)
          expect(whole.startsWith(head) && whole.endsWith(tail)).toBe(true)
          expect(head.length + Number(count) + tail.length).toBe(whole.length)
          expect(head.length).toBeGreaterThan(tail.length)
          expect(estimateTokens(built.text)).toBeGreaterThan(room / 2)
        } else expect(read?.text).toBe(whole)
      }),
    )
  })

  it('leaves the older ones out first, and says that it did', () => {
    const built = buildStatements(said('older '.repeat(300), 'newer', 'newest'), 120)
    expect(statementsIn(built.text).map(({ text: kept }) => kept)).toEqual(['newer', 'newest'])
    expect(built.whole).toBe(false)
  })

  const answering = (text: string, reply: string): Statement[] => [
    { ordinal: 1, text: 'Look into it.' },
    { ordinal: 9, text, answers: { ordinal: 8, text: reply } },
  ]

  it('has before the newest one what it answers, and reads it back', () => {
    fc.assert(
      fc.property(text, text, (newest, reply) => {
        const built = buildStatements(answering(newest, reply), 100_000)
        expect(built.whole).toBe(true)
        expect(statementsIn(`${built.text}\n\n## Next part`)).toEqual(answering(newest, reply))
      }),
    )
  })

  it('gives what the newest one answers only the room the statements leave, more of it to its end', () => {
    const reply = `BEGIN ${'word '.repeat(3000)}END`
    const sizes = [150, 400, 5000].map(room => {
      const built = buildStatements(answering('Do it.', reply), room)
      expect(estimateTokens(built.text)).toBeLessThanOrEqual(room + 2)
      const read = statementsIn(built.text)
      expect(read.map(({ text: kept }) => kept)).toEqual(['Look into it.', 'Do it.'])
      const [head = '', , tail = ''] =
        read[1]?.answers?.text.split(/\n\[(\d+) characters left out\]\n/u) ?? []
      expect(reply.startsWith(head) && reply.endsWith(tail)).toBe(true)
      expect(tail.length).toBeGreaterThan(head.length)
      return estimateTokens(built.text)
    })
    expect(sizes[2]).toBeLessThan(1000)
    const full = buildStatements(answering('Do it.', reply), 80)
    expect(statementsIn(full.text)).toEqual([
      { ordinal: 1, text: 'Look into it.' },
      { ordinal: 9, text: 'Do it.' },
    ])
    expect(full.whole).toBe(false)
  })

  it('writes nothing where nothing was said or there is no room for it', () => {
    expect(buildStatements([], 500)).toEqual({ text: '', whole: true })
    const none = { text: '', whole: false }
    expect(buildStatements(said('a'), estimateTokens(STATEMENTS_HEADER))).toEqual(none)
  })
})

describe('the latest messages', () => {
  const steps = (count: number): Message[] =>
    Array.from({ length: count }, (_, at) => assistantMessage(`Step ${at}: ${'done '.repeat(40)}`))

  it('keeps to its room, newest first', () => {
    for (const room of [100, 300, 900, 2700]) {
      const text = quoteLatest(steps(60), room)
      expect(estimateTokens(text)).toBeLessThanOrEqual(room + 2)
      expect(text).toContain('Step 59:')
      const shown = [...text.matchAll(/Step (\d+):/gu)].map(([, at]) => Number(at))
      expect(shown).toEqual(shown.map((_, at) => 60 - shown.length + at))
      if (room > 500) expect(estimateTokens(text)).toBeGreaterThan(room * 0.7)
    }
    expect(quoteLatest([], 500)).toBe('')
    expect(quoteLatest(steps(1), 5)).toBe('')
  })

  it('shows less of a result and of what a user said than of what the assistant said', () => {
    const long = 'word '.repeat(6000)
    const of = (message: Message) => estimateTokens(quoteLatest([message], 50_000))
    const [user, tool, own] = [userMessage(long), toolMessage('c', long), assistantMessage(long)]
    expect(of(user)).toBeLessThan(400)
    expect(of(tool)).toBeGreaterThan(1200)
    expect(of(tool)).toBeLessThan(1700)
    expect(of(own)).toBeGreaterThan(3000)
    expect(of(own)).toBeLessThan(4300)
  })

  it('names the tool of a result, the media, and shares the room among the calls', () => {
    const big = { content: 'word '.repeat(5000) }
    const calls = ['a', 'b', 'c', 'd'].map(callId => ({
      callId,
      name: `tool_${callId}`,
      arguments: big,
    }))
    const looked = userMessage('')
    const picture = { ...looked, blocks: [{ kind: 'image' }] } as unknown as Message
    const text = quoteLatest(
      [assistantMessage('', calls), toolMessage('b', 'fine'), toolMessage('z', 'lost'), picture],
      2000,
    )
    for (const { name } of calls) expect(text).toContain(`> [call ${name}] {"content":"word`)
    expect(text).toContain('> [result of tool_b]\n> fine')
    expect(text).toContain('> [result of a call]\n> lost')
    expect(text).toMatch(/\n> \[user\]\n> \[image\]$/u)
    expect(estimateTokens(text)).toBeLessThan(900)
  })
})

describe('how a baton shares its room', () => {
  const WINDOW = 1_000_000
  const lines = (count: number, make: (at: number) => string) =>
    Array.from({ length: count }, (_, at) => {
      const line = make(at + 1)
      return { ordinal: at + 1, line, tokens: estimateTokens(line) + 1 }
    })
  const materialOf = (rules: number, changes: number, episodes: number): FoldMaterial => {
    const { input } = makeInput({
      entries: [entry('u', 1, userMessage('Hi.'))],
      window: WINDOW,
      archive: 'ses_0',
    })
    return {
      request: {
        input,
        summarized: [],
        kind: 'baton',
        genre: 'trajectory',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        meta: { epoch: 0, inv: 0, mut: 0, dup: 0, steps: 0 },
      },
      ledger: lines(rules, at => `Rule ${at}: keep it.`).map(({ ordinal, line }) => ({
        ordinal,
        archive: null,
        text: line,
      })),
      leftOut: NOTHING_LEFT_OUT,
      statements: [],
      base: null,
      spine: lines(changes, at => `[e${at} ACT]: Edited /repo/src/part-${at}.ts | ok`).map(
        each => ({ ...each, kind: 'receipt' as const, signal: 1 }),
      ),
      map: lines(episodes, at => `- e${at}..e${at}: topic-${at} part word`).map(
        ({ ordinal, ...each }) => ({ ...each, start: ordinal, end: ordinal }),
      ),
    }
  }
  const measured = (rules: number, changes: number, episodes: number, budget = 20_000) => {
    const { text, whole } = writeFold(materialOf(rules, changes, episodes), budget)
    const of = (line: RegExp) =>
      text
        .split('\n')
        .filter(each => line.test(each))
        .reduce((sum, each) => sum + estimateTokens(each) + 1, 0)
    return {
      whole,
      all: estimateTokens(text),
      ledger: of(/^e\d+: /u),
      changes: of(/^\[e\d+ ACT\]/u),
      map: of(/^- e\d+\.\./u),
    }
  }

  it('gives the user most of it where every part has more to say than fits', () => {
    const shared = measured(9000, 9000, 9000)
    expect(shared.all).toBeLessThanOrEqual(20_000)
    expect(shared.all).toBeGreaterThan(17_000)
    expect(shared.ledger).toBeGreaterThan(shared.changes * 3)
    expect(shared.changes).toBeGreaterThan(1000)
    expect(shared.whole).toBe(false)
  })

  it('gives what the user leaves to the changes, and the map no more than its own share', () => {
    const shared = measured(3, 9000, 9000)
    expect(shared.whole).toBe(true)
    expect(shared.changes).toBeGreaterThan(6000)
    expect(shared.changes).toBeLessThan(8000)
    expect(shared.map).toBeGreaterThan(3500)
    expect(shared.map).toBeLessThanOrEqual((WINDOW * 0.02) / 4)
    expect(shared.all).toBeLessThan(16_000)
  })

  it('has no map where there is no room worth one', () => {
    expect(measured(9000, 9000, 9000, 1000).map).toBe(0)
  })
})

it('takes from the spine what changed something or failed, and drops reads, findings and what was replaced', () => {
  const of = (ordinal: number, kind: 'assistant' | 'receipt', line: string) => ({
    ordinal,
    kind,
    signal: 1,
    tokens: 1,
    line: `[e${ordinal} ${line}`,
  })
  const kept = changesOf([
    of(1, 'receipt', 'ACT]: Edited a.ts | ok'),
    of(12, 'receipt', 'ACT]: Read/Search x4: a.ts'),
    of(3, 'receipt', 'ACT]: Edited b.ts superseded-by=e9'),
    of(4, 'assistant', 'ASST]: The cause is in a.ts. | outcome: a guess'),
    of(5, 'assistant', 'ASST [->Shell]]: Tests next. | outcome: exit code 1'),
    of(6, 'assistant', 'ASST [->Files]]: Reading on.'),
  ])
  expect(kept.map(({ line }) => line)).toEqual([
    '[e1 ACT]: Edited a.ts | ok',
    '[e5 ACT]: exit code 1',
  ])
  expect(kept[1]).toMatchObject({
    kind: 'receipt',
    tokens: estimateTokens(kept[1]?.line ?? '') + 1,
  })
})
