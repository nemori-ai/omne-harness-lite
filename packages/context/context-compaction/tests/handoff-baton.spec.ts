import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import {
  assistantMessage,
  compactionEntryMessage,
  countPlainTokens,
  entry,
  makeInput,
  pairingsOf,
  reminderMessage,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

const WINDOW = 200_000
const CEILING = Math.floor(
  (WINDOW * DEFAULT_COMPACTION_CONFIGURATION.postCompactionMaxPercent) / 100,
)
const ORIGIN = 'ref_origin_0' as never
const DUE = '[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]'
const REQUEST = `Move the report to the new layout. ${'Keep every figure as it is. '.repeat(90)}Then send it.`

type Step = Readonly<{ name: string; args: object; result: string; says?: string }>
function session(steps: readonly Step[], { rules = 0, last = REQUEST } = {}): Entry[] {
  let at = 20
  const next = (ref: string, message: Parameters<typeof entry>[2]) => entry(ref, (at += 1), message)
  return [
    entry('cmp_prev', at, compactionEntryMessage(DUE, { from: ORIGIN, to: ORIGIN })),
    ...Array.from({ length: rules }, (_, rule) =>
      next(`rule_${rule}`, userMessage(`Rule ${rule}: never edit src/limit-${rule}.ts.`)),
    ),
    ...steps.flatMap(({ name, args, result, says = '' }, step) => {
      const callId = `call-${step}`
      return [
        next(`a_${step}`, assistantMessage(says, [{ callId, name, arguments: args }])),
        next(`t_${step}`, toolMessage(callId, result)),
      ]
    }),
    next('asked', userMessage(last)),
    next('answered', assistantMessage('I have begun with the first table.')),
  ]
}

const edits = (count: number): Step[] =>
  Array.from({ length: count }, (_, at) => ({
    name: at % 2 === 0 ? 'edit_file' : 'read_file',
    args: { file_path: `/repo/src/part-${at}.ts` },
    result: `exit code: 0\n${'const value = compute(input)\n'.repeat(30)}`,
    says: `Finding ${at}: the cause is in part-${at}.`,
  }))

type Options = Readonly<{ window?: number; goalLimit?: number }>
async function handedOver(
  entries: readonly Entry[],
  inflation = 1,
  options: Options = {},
): Promise<string> {
  const { request } = makeInput({
    entries: [...entries],
    origin: ORIGIN,
    archive: 'ses_0',
    canHandoff: true,
    base: { kind: 'previous', record: 'cmp_prev' as never, pairings: [] },
    window: WINDOW,
    ...options,
  })
  const { outcome } = await runCompaction(request, { inflation })
  if (outcome?.kind !== 'handoff-advised') throw new Error(JSON.stringify(outcome))
  return outcome.baton.text
}
const tokensOf = (text: string) =>
  countPlainTokens({ system: [], tools: [], messages: [userMessage(text)] })

/** Steps of an assistant alone, long enough to be folded. */
const work = (count: number, from: number): Entry[] =>
  Array.from({ length: count }, (_, step) =>
    entry(
      `w_${from + step}`,
      from + step,
      assistantMessage(`Step ${step}: ${'it holds '.repeat(200)}`),
    ),
  )
const textOf = ({
  outcome,
}: Pick<Awaited<ReturnType<typeof runCompaction>>, 'outcome'>): string => {
  if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
  return outcome.message.blocks
    .flatMap(block => (block.kind === 'text' ? [block.text] : []))
    .join('\n')
}
const due = (fold: string) => fold.replace(/^\[OMNE_FOLD_META .*$/mu, DUE.split('\n')[1] ?? '')

const spokenIn = (text: string) =>
  text.slice(text.indexOf('## Latest Statements'), text.indexOf('## Chronological'))

describe('what a session that takes over begins with', () => {
  it('has the request at work whole, however long it is', async () => {
    expect(await handedOver(session(edits(40)))).toContain(`> > ${REQUEST}`)
  })

  it('has what a bare "go on" goes on with', async () => {
    const steps = session(edits(40)).slice(0, -2)
    const text = await handedOver([
      ...steps,
      entry('asked', 900, userMessage(REQUEST)),
      entry('answered', 901, assistantMessage('Shall I?')),
      entry('go', 902, userMessage('Go on.')),
      entry('going', 903, assistantMessage('Going on.')),
    ])
    expect(text).toMatch(
      new RegExp(
        `^> \\[user e\\d+\\]\\n> > ${REQUEST}\\n> \\[you said .*\\n> > Shall I\\?\\n> \\[user e\\d+\\]\\n> > Go on\\.$`,
        'mu',
      ),
    )
  })

  const OFFER = 'Two ways: patch the parser, or replace it. Shall I replace it?'
  const answered = (between: readonly Entry[] = [], newest = 'Do it.') => [
    ...session(edits(40)).slice(0, -1),
    entry('offer', 900, assistantMessage(OFFER)),
    ...between,
    entry('yes', 905, userMessage(newest)),
  ]
  const offered =
    /^> \[you said e\d+, and the user answers\]\n> > Two ways: .* Shall I replace it\?\n> \[user e\d+\]\n> > Do it\.$/mu

  it('has what the newest statement answers, and nothing older the assistant said', async () => {
    const text = await handedOver([
      ...session(edits(40)).slice(0, -2),
      entry('older', 890, assistantMessage('The cause is the cache.')),
      entry('why', 891, userMessage('And then?')),
      ...answered().slice(-2),
      ...work(40, 906),
    ])
    expect(text).toMatch(offered)
    expect(spokenIn(text)).toContain('> > And then?')
    expect(spokenIn(text)).not.toContain('is the cache')
  })

  it.each<[string, Entry['message'], true?]>([
    ['a call', assistantMessage('Trying.', [{ callId: 'c_x', name: 'read_file' }])],
    ['the result of a call', toolMessage('call-39', 'fine')],
    ['another statement', userMessage('Wait.')],
    ['a report that came in', reminderMessage('The build has ended.'), true],
  ])(
    'takes no reply for one the statement answers with %s between them',
    async (_what, message, delivered) => {
      const text = await handedOver([
        ...answered([{ ...entry('between', 901, message), ...(delivered && { delivered }) }]),
        ...work(40, 906),
      ])
      expect(spokenIn(text)).toContain('> > Do it.')
      expect(spokenIn(text)).not.toContain('[you said')
    },
  )

  it('takes the reply before a reminder of how things stand', async () => {
    const standing = entry('stand', 901, reminderMessage('Standing: the workspace is /repo.'))
    expect(await handedOver([...answered([standing]), ...work(40, 906)])).toMatch(offered)
  })

  it('keeps what the newest statement answers through compactions, until the user says more', async () => {
    const first = await handedOver([...answered(), ...work(40, 906)])
    const foldAfter = async (said: readonly string[]) => {
      const entries = [
        entry('baton', 1, reminderMessage(first)),
        ...said.map((text, at) => entry(`said_${at}`, 2 + at, userMessage(text))),
        ...work(60, 10),
      ]
      return textOf(await runCompaction(makeInput({ entries, window: WINDOW }).request, {}))
    }
    expect(await foldAfter([])).toMatch(offered)
    const later = spokenIn(await foldAfter(['Use blue.']))
    expect(later).toContain('> > Do it.')
    expect(later).not.toContain('Two ways')
  })

  it('tells the reply a compaction folds although it leaves the answer to it in the history', async () => {
    const entries = [
      entry('u', 1, userMessage('Look into the parser.')),
      ...work(60, 2),
      entry('offer', 80, assistantMessage(`${OFFER} ${'It holds more. '.repeat(3500)}`)),
      entry('yes', 81, userMessage('Do it.')),
      entry('on', 82, assistantMessage('Replacing it.')),
    ]
    const { outcome } = await runCompaction(makeInput({ entries, window: WINDOW }).request, {})
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    expect(outcome.message.retained).toContain('yes')
    expect(outcome.message.retained).not.toContain('offer')
    const fold = textOf({ outcome })
    expect(spokenIn(fold)).toContain('Two ways')
    // An older reply that stayed in the history is not taken for the one the user answered.
    const text = await handedOver([
      ...entries.slice(0, 1),
      entry('older', 79, assistantMessage('The cause is the cache.')),
      ...entries.slice(-2),
      entry('cmp_prev', 90, compactionEntryMessage(due(fold), { from: ORIGIN, to: ORIGIN })),
      ...work(40, 91),
    ])
    expect(spokenIn(text)).toContain('Two ways')
    expect(spokenIn(text)).not.toContain('is the cache')
    expect(spokenIn(text).match(/> > Do it\./gu)).toHaveLength(1)
  })

  it('names the last line of an output for what it is, and tells why a call failed', async () => {
    const steps = [
      { name: 'Shell', args: { script: 'list' }, result: 'alpha\nbeta\nomega' },
      { name: 'Shell', args: { script: 'break' }, result: '[error] no such list\nusage: list' },
    ]
    const text = await handedOver([...session(steps), ...work(40, 906)])
    expect(text).toMatch(/^\[e\d+ ACT\]: Shell.*->ok, last line printed: "omega"$/mu)
    expect(text).toMatch(/^\[e\d+ ACT\]: Shell.*->err \(\[error\] no such list\)$/mu)
  })

  it('says that findings are not retold, and to search before one is made again', async () => {
    const text = await handedOver(session(edits(40)))
    const opening = text.slice(0, text.indexOf('[OMNE_WZ_SPINE_V3]'))
    expect(opening).toMatch(/is not retold here/u)
    expect(opening).toMatch(/before you look into something, .* again, search the log/u)
  })

  it('has the last step also where its result is longer than all the room', async () => {
    const huge = {
      name: 'read_file',
      args: { file_path: '/repo/big.ts' },
      result: 'x '.repeat(90_000),
    }
    const steps = session([...edits(40), { ...huge, says: 'The layout is read next.' }])
    const text = await handedOver(steps)
    expect(text).toContain('> The layout is read next.')
    expect(text).toMatch(/^> \[\d+ characters left out\]$/mu)
  })

  it('has the latest messages as they were, results included', async () => {
    const text = await handedOver(session(edits(200)))
    const latest = text.slice(text.indexOf('## Latest Messages'))
    expect(latest).toContain('> I have begun with the first table.')
    expect(latest).toContain('> [call read_file] {"file_path":"/repo/src/part-199.ts"}')
    expect(latest).toContain('> [result of read_file]')
    expect(
      latest
        .split('\n')
        .slice(1)
        .every(line => line.startsWith('> ')),
    ).toBe(true)
  })

  it('leaves out the reminder of how things stand, which the next session is told anew', async () => {
    const reminder = entry('stand', 899, reminderMessage('Standing: the workspace is /repo.'))
    const text = await handedOver([...session(edits(40)), reminder])
    expect(text.slice(text.indexOf('## Latest Messages'))).toContain('I have begun')
    expect(text).not.toContain('Standing: the workspace')
  })

  it('names what was changed before them, and neither what was read nor what was found', async () => {
    const text = await handedOver(session(edits(200)))
    const before = text.slice(0, text.indexOf('## Latest Messages'))
    expect(before).toMatch(/^\[e\d+ ACT\]: .*part-0\.ts/mu)
    expect(before).not.toMatch(/^\[e\d+ (?:ASST|ACT).*(?:Finding|Read\/Search)/mu)
  })

  it('keeps every statement of the user while they fit', async () => {
    const text = await handedOver(session(edits(200), { rules: 60 }))
    for (let rule = 0; rule < 60; rule += 1)
      expect(text).toContain(`never edit src/limit-${rule}.ts`)
    expect(text).not.toMatch(/^\[Left out until now/mu)
  })

  it.each([1, 2.4])(
    'stays under the ceiling of a compaction, at %d tokens a word',
    async inflation => {
      const text = await handedOver(session(edits(300), { rules: 3000 }), inflation)
      expect(tokensOf(text) * inflation).toBeLessThanOrEqual(CEILING)
      expect(tokensOf(text) * inflation).toBeGreaterThan(CEILING * 0.7)
      expect(text).toMatch(/^\[Left out until now: \d+ user statements, e\d+ to e\d+;/mu)
    },
  )

  it('goes on in the first compaction of the session that takes over', async () => {
    const baton = await handedOver(session(edits(300), { rules: 3000 }))
    const [line] = /^\[Left out until now: .*$/mu.exec(baton) ?? []
    const { request } = makeInput({
      entries: [
        entry('baton', 1, reminderMessage(baton)),
        entry('more', 2, userMessage('One more thing: use the blue header.')),
        ...Array.from({ length: 40 }, (_, at) =>
          entry(`s_${at}`, 3 + at, assistantMessage(`Step ${at}: ${'it holds '.repeat(200)}`)),
        ),
      ],
      window: WINDOW,
      archive: 'ses_1',
    })
    const { outcome } = await runCompaction(request, {})
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    const text = outcome.message.blocks.flatMap(b => (b.kind === 'text' ? [b.text] : [])).join('\n')
    const leftOut = (of: string) => Number(/until now: (\d+) user/u.exec(of)?.[1])
    expect(leftOut(text)).toBeGreaterThanOrEqual(leftOut(line ?? ''))
    expect(text).toContain('Rule 0: never edit src/limit-0.ts.')
    expect(text).not.toContain('## Latest Messages')
  })

  it('keeps the request whole through its own compactions and into the next handoff', async () => {
    const first = await handedOver(session(edits(40)))
    const at = 'baton' as const
    const work = Array.from({ length: 60 }, (_, step) =>
      entry(`s_${step}`, 3 + step, assistantMessage(`Step ${step}: ${'it holds '.repeat(200)}`)),
    )
    const compacted = await runCompaction(
      makeInput({ entries: [entry(at, 1, reminderMessage(first)), ...work], window: WINDOW })
        .request,
      {},
    )
    if (compacted.outcome?.kind !== 'completed') throw new Error(JSON.stringify(compacted.outcome))
    const fold = compacted.outcome.message.blocks
      .flatMap(block => (block.kind === 'text' ? [block.text] : []))
      .join('\n')
    expect(spokenIn(fold)).toContain(`> > ${REQUEST}`)
    const due = fold.replace(/^\[OMNE_FOLD_META .*$/mu, DUE.split('\n')[1] ?? '')
    const second = await handedOver([
      entry('cmp_prev', 20, compactionEntryMessage(due, { from: ORIGIN, to: ORIGIN })),
      ...work.map((each, step) => entry(`w_${step}`, 21 + step, each.message)),
    ])
    expect(spokenIn(second)).toContain(`> > ${REQUEST}`)
  })

  it('drops the older request once the user has said three things since', async () => {
    const first = await handedOver(session(edits(40)))
    const foldAfter = async (said: readonly string[]) => {
      const { request } = makeInput({
        entries: [
          entry('baton', 1, reminderMessage(first)),
          ...said.map((text, at) => entry(`said_${at}`, 2 + at, userMessage(text))),
          ...work(60, 10),
        ],
        window: WINDOW,
      })
      return textOf(await runCompaction(request, {}))
    }
    expect(spokenIn(await foldAfter(['Go on.']))).toContain(`> > ${REQUEST}`)
    expect(spokenIn(await foldAfter(['[Request interrupted by user]']))).toContain(`> > ${REQUEST}`)
    expect(spokenIn(await foldAfter(['One.', 'Two.', 'Three.']))).not.toContain(REQUEST)
  })

  it('does not quote in a compaction what the compaction leaves in the history as it was', async () => {
    const old = `Make the header red. ${'It must not be blue anywhere. '.repeat(500)}`
    const entries = [
      entry('old', 1, userMessage(old)),
      ...work(60, 2),
      entry('new', 90, userMessage('Then print it.')),
      entry('done', 91, assistantMessage('Printing.')),
    ]
    const { outcome } = await runCompaction(makeInput({ entries, window: WINDOW }).request, {})
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    expect(outcome.message.retained).toContain('new')
    expect(outcome.message.retained).not.toContain('old')
    expect(spokenIn(textOf({ outcome }))).toContain('> > Make the header red.')
    expect(textOf({ outcome })).not.toContain('Then print it.')
  })

  it('has the newest statement last, also one a compaction folded beside an older one it left', async () => {
    const change = `Change of plan: the header is blue. ${'It must not be red anywhere. '.repeat(500)}`
    const { request } = makeInput({
      entries: [
        entry('u1', 1, userMessage('Make the header red.')),
        entry('a1', 2, assistantMessage('Done.')),
        entry('u2', 3, userMessage(change)),
        ...work(60, 4),
      ],
      window: WINDOW,
    })
    const { outcome } = await runCompaction(request, {})
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    const kept = outcome.message.retained
    const text = await handedOver([
      ...(kept.includes('u1' as never)
        ? [entry('u1', 1, userMessage('Make the header red.'))]
        : []),
      entry(
        'cmp_prev',
        70,
        compactionEntryMessage(due(textOf({ outcome })), { from: ORIGIN, to: ORIGIN }),
      ),
      ...work(20, 71),
    ])
    const spoken = spokenIn(text)
    expect(spoken).toContain(`> > ${change.trimEnd()}`)
    expect(spoken.indexOf('header red')).toBeLessThan(spoken.indexOf('header is blue'))
    const said = text.match(/^e(\d+): (?:Make the header red|Change of plan)/gmu) ?? []
    expect(said.map(line => line.includes('Change'))).toEqual([false, true])
  })

  const inChinese = '页头改成蓝色，任何地方都不要再用红色。'
  it.each([
    ['a long request', 128_000, 1.5, 'Keep every figure as it is. '.repeat(1200), 1],
    ['a long request in Chinese', 128_000, 1.5, inChinese.repeat(700), 1],
    ['a long last answer in Chinese', 200_000, 1, 'Go on.', 320],
    ['a small room beside a large prompt', 128_000, 1, REQUEST, 1, 0.08],
  ] as [string, number, number, string, number, number?][])(
    'fits with %s',
    async (_case, window, inflation, last, answer, goal = 0.95) => {
      const entries = [
        ...session(edits(60), { last }).slice(0, -1),
        entry('answered', 900, assistantMessage(inChinese.repeat(answer))),
      ]
      const text = await handedOver(entries, inflation, { window, goalLimit: window * goal })
      expect(text.isWellFormed()).toBe(true)
      expect(spokenIn(text)).toContain(last.slice(0, 40))
      expect(text).toContain(`> ${inChinese.slice(0, 15)}`)
      expect(text).toContain('## Chronological User-Turn Ledger')
    },
  )

  it('fits wherever a compaction of the same history does', async () => {
    const entries = session(edits(120))
    const pairings = pairingsOf(entries)
    for (const percent of [13, 11, 9, 7.5, 7]) {
      const kinds = [false, true].map(async canHandoff => {
        const { request } = makeInput({
          entries,
          origin: ORIGIN,
          canHandoff,
          base: { kind: 'previous', record: 'cmp_prev' as never, pairings },
          window: 128_000,
          goalLimit: Math.floor((128_000 * percent) / 100),
        })
        return (await runCompaction(request, {})).outcome?.kind
      })
      const [compacted, handed] = await Promise.all(kinds)
      if (compacted === 'completed') expect([percent, handed]).toEqual([percent, 'handoff-advised'])
    }
  })

  it('gives a message one label for good, over compactions and handoffs', async () => {
    const first = await handedOver(session(edits(40)))
    const base = Number(/^\[OMNE_FOLD_LABELS base=(\d+)\]$/mu.exec(first)?.[1])
    const { request } = makeInput({
      entries: [
        entry('baton', 1, reminderMessage(first)),
        entry('new', 2, userMessage('Use the blue header.')),
        ...work(60, 3),
      ],
      window: WINDOW,
    })
    const { outcome } = await runCompaction(request, {})
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    const text = await handedOver([
      entry('new', 2, userMessage('Use the blue header.')),
      entry(
        'cmp_prev',
        70,
        compactionEntryMessage(due(textOf({ outcome })), { from: ORIGIN, to: ORIGIN }),
      ),
      ...work(20, 71),
    ])
    expect(text).toContain(`e${base + 2}: Use the blue header.`)
  })
})
