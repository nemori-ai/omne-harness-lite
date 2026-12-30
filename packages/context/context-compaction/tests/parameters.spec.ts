// @module-tag slow
import { judgeMessage, originHeader, type Message } from '@omne-harness/message'
import { expect, it } from 'vitest'
import {
  COMPACTION_PARAMETERS,
  DEFAULT_COMPACTION_CONFIGURATION,
  isDefaultCompactionConfiguration,
  type StateFoldedWzConfiguration,
} from '../src/default-configuration.ts'
import { callHandover } from '../src/folded-call.ts'
import { encodeFoldedState } from '../src/folded-encoder.ts'
import { foldEntriesOf, genreOf } from '../src/folded-entries.ts'
import { selectByDensity } from '../src/folded-plan.ts'
import { advanceFoldProgress, sensorReadingOf } from '../src/folded-progress.ts'
import { buildStatements, quoteLatest } from '../src/folded-recent.ts'
import { buildSpine, collectSpine } from '../src/folded-spine.ts'
import { atOnce } from '../src/stretches.ts'
import {
  assistantMessage,
  compactionEntryMessage,
  entry,
  makeInput,
  nextMessageId,
  pairingsOf,
  refOf,
  runCompaction,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

// A parameter nobody reads looks like any other in the table. Each one is changed here, and what is written must change.

function seeded(seed: number) {
  let state = seed
  const below = (most: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
    return (state >>> 8) % most
  }
  return { below, pick: <T>(of: readonly T[]): T => of[below(of.length)]! }
}
type Rng = ReturnType<typeof seeded>

const visible = { toHuman: true, toModel: true }
const WORDS = [
  'plain',
  'Zebraquill',
  'src/pay/ledger-entry.ts',
  'packages/context/a-long-way-down/to-one-file/deeply/nested.ts',
  'HTTPServer',
  'v2',
  'ab1',
  'retry_count',
  'a-name-that-is-rather-long-for-a-word',
  'decided',
  'root cause',
  'limit=40',
  '`flag`',
  '12 files',
  '3.5 ms',
  '#1234',
  'и так далее',
  '설정값',
  '结论是保留',
  '支付接口',
  '重试次数上限',
]
const say = (rng: Rng, words: number) =>
  Array.from({ length: words }, () => rng.pick(WORDS)).join(rng.pick([' ', '. ', '\n']))

function resultMessage(callId: string, text: string, more: object = {}): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'tool',
    blocks: [
      { kind: 'tool_result', id: `r_${callId}`, visibility: visible, callId, ...more },
      { kind: 'text', id: `t_${callId}`, visibility: visible, text },
    ],
  })
  if ('rejected' in judged) throw new Error(judged.rejected)
  return judged.ok
}

function pointing(text: string, lines: readonly string[]): Message {
  const from = { name: 'session.mentions', layer: 'mentions', version: '1', digest: 'd' }
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'user',
    blocks: [
      { kind: 'text', id: 'said', visibility: visible, text },
      {
        kind: 'text',
        id: 'at',
        visibility: { toHuman: false, toModel: true },
        text: `${originHeader(from)}${lines.join('\n')}`,
      },
    ],
  })
  if ('rejected' in judged) throw new Error(judged.rejected)
  return judged.ok
}

const RESULTS: readonly ((rng: Rng) => string)[] = [
  rng => `${say(rng, 6)}\nexit code: ${rng.below(3)}`,
  rng =>
    `${'x'.repeat(rng.pick([200, 500, 700, 900]))} E2BIG TS2345 ERR_LONG_ONE FAILED\n${say(rng, 80)}`,
  rng =>
    `${say(rng, 3)} https://one.test/${'p'.repeat(150)} https://two.test/b https://three.test/c`,
  rng => `1 files 2 rows 3 tests 4 passed\n${say(rng, 4)}`,
  () =>
    `nothing to tell of it but a line that goes on and on and on, further than a receipt has room for`,
  rng =>
    `${'filler '.repeat(rng.pick([60, 95, 300]))}\nexited with code 7\n${'filler '.repeat(rng.pick([60, 95, 300]))}`,
]

function work(rng: Rng, turns: number, talk: number): Entry[] {
  const entries: Entry[] = []
  const put = (message: Message, more: object = {}) =>
    entries.push({ ...entry(`w${entries.length}`, entries.length + 1, message), ...more })
  let call = 0
  for (let turn = 0; turn < turns; turn += 1) {
    if (rng.below(10) < talk || turn === 0) {
      const text = `${turn}: ${say(rng, rng.pick([4, 25, 60, 160, 700]))}`
      const lines = Array.from(
        { length: 9 },
        (_, at) => `"@file-${turn}-${at}.ts"，${say(rng, 5)}。`,
      )
      put(rng.below(4) === 0 ? pointing(text, lines) : userMessage(text))
    }
    const text = rng.below(3) === 0 ? '' : say(rng, rng.pick([3, 12, 60, 250, 900]))
    const calls = Array.from({ length: rng.below(6) }, () => ({
      callId: `c${(call += 1)}`,
      name: rng.pick(['Read', 'bash', 'Browser', 'Files']),
      arguments: {
        command: rng.pick([
          say(rng, 3),
          `src/${'deep/'.repeat(3)}one.ts`,
          say(rng, 40),
          say(rng, 420),
        ]),
      },
    }))
    if (text === '' && calls.length === 0) continue
    put(assistantMessage(text, calls))
    for (const { callId, name } of calls)
      put(
        resultMessage(callId, rng.pick(RESULTS)(rng), {
          ...(name === 'Browser' ? { group: 'page' } : {}),
          ...(rng.below(5) === 0 ? { outcome: 'failed' } : {}),
        }),
      )
  }
  return entries
}

/** Long and short of words: only its length matters, to how the map is cut. */
const steps = (turns: number): Entry[] =>
  Array.from({ length: turns }, (_, at) =>
    entry(`s${at}`, at + 1, at % 2 === 0 ? userMessage(`ask ${at}`) : assistantMessage(`a${at}`)),
  )

const WORLDS = [
  { entries: work(seeded(1), 24, 3), genre: 'trajectory' },
  { entries: work(seeded(2), 70, 2), genre: 'trajectory' },
  { entries: work(seeded(3), 24, 9), genre: 'dialogue' },
] as const

const shown = (entries: readonly Entry[]) =>
  foldEntriesOf(
    entries.map(item => ({ ...item, represented: [item.message] })),
    entries.map(item => item.ref),
  )

/** What each text says in every room, at the first fold and at a late one. */
const written = WORLDS.flatMap(({ entries, genre }) => {
  const { input } = makeInput({ entries, archive: 'ses_1' })
  const summarized = shown(entries)
  return [900, 6_000, 60_000].flatMap(budgetTokens =>
    [1, 40].map(epoch => (configuration: StateFoldedWzConfiguration) => {
      const meta = { epoch, inv: 0, mut: 0, dup: 0, steps: 0 }
      const request = { input, summarized, genre, configuration, budgetTokens, meta }
      return (['compaction', 'baton'] as const).map(kind => encodeFoldedState({ ...request, kind }))
    }),
  )
})

const mapped = [steps(700), steps(2_600)].map(
  entries => (configuration: StateFoldedWzConfiguration) => {
    const { input } = makeInput({ entries, archive: 'ses_1' })
    const meta = { epoch: 1, inv: 0, mut: 0, dup: 0, steps: 0 }
    const request = {
      input,
      summarized: shown(entries),
      genre: 'dialogue',
      configuration,
      meta,
    } as const
    return encodeFoldedState({ ...request, budgetTokens: 900_000, kind: 'compaction' })
  },
)

const measured = WORLDS.flatMap(({ entries, genre }) =>
  [60_000, 900_000].map(windowTokens => (configuration: StateFoldedWzConfiguration) => {
    const summarized = shown(entries)
    let progress = { epoch: 0, inv: 0, mut: 0, dup: 0, steps: 0 }
    return Array.from({ length: 8 }, (_, at) => {
      progress = advanceFoldProgress(progress, summarized, windowTokens, configuration)
      const seen = { ...progress, dup: at * 40 }
      const reading = sensorReadingOf({ genre, progress: seen, windowTokens, configuration })
      return { progress, reading }
    })
  }),
)

const opened = WORLDS.map(({ entries }) => (configuration: StateFoldedWzConfiguration) => {
  const going = [
    ...entries,
    entry(
      'going',
      entries.length + 1,
      assistantMessage(
        '',
        Array.from({ length: 12 }, (_, at) => ({ callId: `g${at}`, name: `Tool${at}` })),
      ),
    ),
  ]
  const { earlier, doing } = callHandover(
    going.map(item => ({ ...item, represented: [item.message] })),
    configuration,
  )
  return [doing, earlier(1_500), earlier(9_000)]
})

const unit = (at: number, role: 'user' | 'assistant', tokens: number, text = 'plain') => ({
  indexes: [at],
  refs: [refOf(`u${at}`)],
  forced: false,
  blocked: false,
  tokens,
  entry: { ...shown([entry(`u${at}`, at + 1, userMessage('x'))])[0]!, role, text, tokens },
})
const HISTORIES = [
  [2_000, 900, 800, 700, 600].map((tokens, at) =>
    unit(at, at % 2 === 0 ? 'user' : 'assistant', tokens),
  ),
  [unit(0, 'user', 400), unit(1, 'assistant', 300), unit(2, 'user', 200), unit(3, 'assistant', 90)],
  [unit(0, 'user', 2_200), unit(1, 'assistant', 100), unit(2, 'assistant', 9_000)],
  Array.from({ length: 60 }, (_, at) => {
    const tokens = [20, 30, 45, 700, 1_900, 3_100, 4_600, 8_000][(at * 5) % 8]!
    return unit(at, at % 3 === 0 ? 'user' : 'assistant', tokens, at % 2 === 0 ? 'a=b' : 'plain')
  }),
]
const kept = HISTORIES.map(
  units => (configuration: StateFoldedWzConfiguration) =>
    [900, 5_000, 9_500, 26_000, 60_000].map(room =>
      (['dialogue', 'trajectory'] as const).map(genre => [
        ...selectByDensity(units, room, genre, configuration),
      ]),
    ),
)

/** What every finding and action weighs, and which of them a small room takes. */
const spines = WORLDS.slice(0, 2).map(
  ({ entries }) =>
    (configuration: StateFoldedWzConfiguration) => {
      const { input } = makeInput({ entries })
      const summarized = shown(entries)
      const ordinals = new Map(summarized.map(item => [item.ref, item.index + 1] as const))
      const items = atOnce(collectSpine(input, new Map(), summarized, ordinals, 1, configuration))
      const many = Array.from({ length: 900 }, (_, at) => ({
        ordinal: at + 1,
        kind: at % 3 === 0 ? ('assistant' as const) : ('receipt' as const),
        signal: (at * 7) % 11,
        tokens: 30,
        line: `[e${at + 1}]`,
      }))
      return [items, buildSpine(many, 9_000, 0.14, configuration)]
    },
)

const told = (configuration: StateFoldedWzConfiguration) => {
  const answers = { ordinal: 1, text: say(seeded(9), 900) }
  const statements = [{ ordinal: 2, text: 'Do it.', answers }]
  return Array.from({ length: 60 }, (_, at) =>
    buildStatements(statements, 40 + at * 20, configuration),
  )
}
const quoted = (configuration: StateFoldedWzConfiguration) => {
  const long = say(seeded(10), 9_000)
  const call = { callId: 'q1', name: 'Files', arguments: { command: long } }
  const messages = [userMessage(long), assistantMessage(long, [call]), resultMessage('q1', long)]
  return messages.map(message => quoteLatest([message], 60_000, configuration))
}
const genres = (configuration: StateFoldedWzConfiguration) =>
  Array.from({ length: 20 }, (_, at) => {
    const [one] = shown([entry('one', 1, userMessage('x'))])
    const spoken = { ...one!, tokens: 100 - at * 5 }
    return genreOf([spoken, { ...one!, role: 'tool', tokens: at * 5 }], configuration)
  })

/** Whole compactions: what is left out of a text that does not fill its room, and what may stay for being protected. */
const planned = [WORLDS[0]].flatMap(({ entries }) =>
  [40_000, 200_000].map(window => async (configuration: StateFoldedWzConfiguration) => {
    const origin = refOf('before')
    const prior = compactionEntryMessage('[OMNE_WZ_SPINE_V3]', { from: origin, to: origin })
    const { request } = makeInput({
      entries: [entry('cmp', 0, prior), ...entries],
      origin,
      base: { kind: 'previous', record: refOf('cmp'), pairings: pairingsOf(entries) },
      archive: 'ses_1',
      canHandoff: false,
      protected: [entries[0]!.ref, entries[1]!.ref],
      window,
      task: `task-${window}`,
      outputId: OUTPUT,
    })
    const { outcome } = await runCompaction(request, { configuration, inflation: 0.5 })
    if (outcome?.kind === 'cannot-fit') return outcome
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    return { blocks: outcome.message.blocks, retained: outcome.message.retained }
  }),
)
const OUTPUT = nextMessageId()

const LOOKS: readonly ((configuration: StateFoldedWzConfiguration) => unknown)[] = [
  told,
  quoted,
  genres,
  ...kept,
  ...spines,
  ...measured,
  ...opened,
  ...written,
  ...planned,
  ...mapped,
]
const lookAt = async (index: number, configuration: StateFoldedWzConfiguration) =>
  JSON.stringify(await LOOKS[index]!(configuration))

function changesOf(name: (typeof COMPACTION_PARAMETERS)[number]): StateFoldedWzConfiguration[] {
  const value = DEFAULT_COMPACTION_CONFIGURATION[name]
  const whole = Number.isInteger(value) && value !== 0
  return [value / 2, value * 1.5, value * 3, value / 5]
    .map(other => (whole ? Math.max(1, Math.round(other)) : other))
    .map(other => ({ ...DEFAULT_COMPACTION_CONFIGURATION, [name]: other }))
    .filter(isDefaultCompactionConfiguration)
}

it('writes something else for another value of each parameter', { timeout: 400_000 }, async () => {
  const usual = await Promise.all(
    LOOKS.map((_, index) => lookAt(index, DEFAULT_COMPACTION_CONFIGURATION)),
  )
  const unread: string[] = []
  for (const name of COMPACTION_PARAMETERS) {
    let read = false
    search: for (const configuration of changesOf(name))
      for (const index of LOOKS.keys())
        if ((await lookAt(index, configuration)) !== usual[index]) {
          read = true
          break search
        }
    if (!read) unread.push(name)
  }
  expect(unread).toEqual([])
})
