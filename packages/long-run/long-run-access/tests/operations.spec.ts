import { describe, expect, it } from 'vitest'
import type { AskId } from '@omne-harness/long-run-contract'
import type { LongRunLineView } from '@omne-harness/long-run-protocol'
import { BOOKS, LINE, SESSION, SUBJECT, TENANT, WHERE, world } from './world.ts'

const OPEN = { ...WHERE, operation: 'op-1' }
const SAID = { ...WHERE, before: null }
const NAMES = [
  ['read-line', WHERE],
  ['list-said', SAID],
  ['open-line', OPEN],
] as const
const DENIED = { outcome: 'denied' }
const UNAVAILABLE = { outcome: 'basis-unavailable' }

/** A book the agent keeps: one ask in each pair of hands, one met, one nobody can look at again, and a word to see to. */
async function kept() {
  const of = world()
  const { longRuns } = of.registry
  let count = 0
  const at = () => ({ session: LINE, operation: `agent-${String((count += 1))}` })
  of.says('把首页弄快')
  const asks = ['一秒内打开', '用哪种登录', '月底再看', '等定稿', '写进说明', '好看'].map(says => ({
    says,
  }))
  await longRuns.open(of.caller, { ...at(), call: 'call-open', asks })
  of.calls('call-look', ['CHANGELOG.md'])
  const meet = (ask: AskId, again: string | null, calls: string[]) => ({
    ask,
    saw: '写了',
    again,
    calls,
  })
  await longRuns.meet(of.caller, {
    ...at(),
    proofs: [meet('R5', '打开看', ['call-look']), meet('R6', null, [])],
  })
  await longRuns.wait(of.caller, {
    ...at(),
    hands: [
      {
        ask: 'R2',
        wait: {
          for: 'person',
          call: 'call-ask',
          question: '短信还是邮箱？',
          ifNoAnswer: '短信',
          lets: null,
        },
      },
      { ask: 'R3', wait: { for: 'time', until: '2027-01-31T00:00:00Z' } },
      { ask: 'R4', wait: { for: 'event', event: '设计定稿' } },
    ],
  })
  await longRuns.record(of.caller, {
    ...at(),
    recording: { words: [], next: [{ ask: 'R1', says: '先压图片' }] },
  })
  of.says('再快一点')
  return of
}

describe('who gets in', () => {
  it.each(NAMES)(
    '%s: a login that is not let in is denied, and no book is asked for',
    async (name, sample) => {
      const { script, asked, run } = world()
      script.entry = { kind: 'denied' }
      expect(await run(name, sample)).toEqual(DENIED)
      expect(asked).toEqual([])
    },
  )

  it.each(NAMES)(
    '%s: no basis while the entrance cannot tell or the books are away',
    async (name, sample) => {
      const { script, run } = world()
      script.entry = { kind: 'basis-unavailable' }
      const first = await run(name, sample)
      script.entry = new Error('identity is down')
      const second = await run(name, sample)
      script.entry = { kind: 'admitted', subject: SUBJECT }
      script.mounted = false
      expect([first, second, await run(name, sample)]).toEqual([
        UNAVAILABLE,
        UNAVAILABLE,
        UNAVAILABLE,
      ])
    },
  )

  it.each(NAMES)(
    '%s: asks as that person, for their tenant and that conversation; what the books refuse is refused',
    async (name, sample) => {
      const { asked, set, run } = world()
      set.allowed = false
      expect(await run(name, sample)).toEqual(DENIED)
      expect(asked).toEqual([{ tenant: TENANT, subject: SUBJECT, session: SESSION }])
      set.allowed = 'unavailable'
      expect(await run(name, sample)).toEqual(UNAVAILABLE)
    },
  )
})

describe('looking', () => {
  it('shows each ask in whose hands it is, what was seen of those met, and the words still to see to', async () => {
    const { run } = await kept()
    const row = { was: null, next: null, waits: null, back: null, met: null }
    expect(await run('read-line')).toEqual({
      outcome: 'succeeded',
      body: {
        line: {
          openedBy: 'agent',
          openedAt: '2026-12-31T08:00:00.000Z',
          asks: [
            { ...row, id: 'R1', says: '一秒内打开', with: 'agent', next: '先压图片' },
            { ...row, id: 'R2', says: '用哪种登录', with: 'person', waits: '短信还是邮箱？' },
            { ...row, id: 'R3', says: '月底再看', with: 'time', waits: '2027-01-31T00:00:00Z' },
            { ...row, id: 'R4', says: '等定稿', with: 'event', waits: '设计定稿' },
            {
              ...row,
              id: 'R5',
              says: '写进说明',
              with: 'nobody',
              met: { saw: '写了', again: '打开看' },
            },
            { ...row, id: 'R6', says: '好看', with: 'nobody', met: { saw: '写了', again: null } },
          ],
          items: [{ id: 'W2', kind: 'word', says: '再快一点' }],
          words: 2,
          told: {
            asks: ['R1 一秒内打开 | next: 先压图片', 'R2 用哪种登录', 'R3 月底再看', 'R4 等定稿'],
            open: ['W2 再快一点'],
            more: 0,
          },
        },
      },
    })
  })

  it('shows the lines the agent is told, and as many asks open as it is told of', async () => {
    const of = await kept()
    const read = (await of.run('read-line')) as {
      body: { line: { asks: { with: string }[]; told: { asks: string[]; open: string[] } } }
    }
    const told = await of.registry.telling.told(BOOKS, LINE)
    if (told.kind !== 'read' || told.value === null) throw new Error('nothing is told')
    const { asks, told: shown } = read.body.line
    expect(shown.asks).toEqual(told.value.asked.asks)
    expect(shown.open).toEqual(told.value.open.words)
    expect(asks.filter(ask => ask.with !== 'nobody')).toHaveLength(shown.asks.length)
  })

  it('shows apart what holds for all the work, and to the agent it comes first', async () => {
    const of = await kept()
    const asks = [{ says: '每件都跟我说一声', holds: true as const }]
    const recording = { words: 'new', asks } as const
    await of.registry.longRuns.record(of.caller, { session: LINE, operation: 'rule', recording })
    const { line } = ((await of.run('read-line')) as { body: { line: LongRunLineView } }).body
    expect(line.rules).toEqual([{ id: 'R7', says: '每件都跟我说一声', was: null }])
    expect(line.asks.some(({ id }) => id === 'R7')).toBe(false)
    expect(line.told.asks[0]).toBe('R7 每件都跟我说一声')
  })

  it('says why an ask is open again, and names what others changed', async () => {
    const of = await kept()
    of.othersChange('docs/CHANGELOG.md')
    const read = (await of.run('read-line')) as {
      body: { line: { asks: { id: string; back: unknown }[]; items: unknown[] } }
    }
    expect(read.body.line.asks.find(({ id }) => id === 'R5')?.back).toMatchObject({ by: 'others' })
    expect(read.body.line.items[1]).toEqual({ id: 'C1', kind: 'change', says: 'docs/CHANGELOG.md' })
  })

  it('names every file others changed, and says how much of what the agent is told had no room', async () => {
    const of = await kept()
    of.othersChange('a.md', 'b.md')
    const long = Array.from({ length: 40 }, (_, no) => ({
      says: `${String(no)}${'长'.repeat(200)}`,
    }))
    await of.registry.longRuns.record(of.caller, {
      session: LINE,
      operation: 'agent-many',
      recording: { words: [], asks: long },
    })
    for (let no = 0; no < 20; no += 1) of.says('再说一句'.repeat(20))
    const { body } = (await of.run('read-line')) as {
      body: { line: { items: { id: string; says: string }[]; told: { more: number } } }
    }
    const told = await of.registry.telling.told(BOOKS, LINE)
    if (told.kind !== 'read' || told.value === null) throw new Error('nothing is told')
    const { asked, open } = told.value
    expect(body.line.items.find(({ id }) => id === 'C1')?.says).toBe('a.md、b.md')
    expect([asked.more > 0, open.more > 0]).toEqual([true, true])
    expect(body.line.told.more).toBe(asked.more + open.more)
  })

  it('has every word with what became of it', async () => {
    const { run } = await kept()
    expect(await run('list-said', SAID)).toEqual({
      outcome: 'succeeded',
      body: {
        said: [
          { id: 'W2', says: '再快一点', opening: false, became: null },
          {
            id: 'W1',
            says: null,
            opening: true,
            became: { asks: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'], note: null },
          },
        ],
        before: null,
      },
    })
  })

  it('of a conversation without a book says there is none; of one that cannot be read, that it cannot', async () => {
    const { run, set } = world()
    expect(await run('read-line')).toEqual({ outcome: 'succeeded', body: { line: null } })
    expect(await run('list-said', SAID)).toEqual({ outcome: 'not-found', body: {} })
    await run('open-line', OPEN)
    set.history = false
    expect([await run('read-line'), await run('list-said', SAID)]).toEqual([
      UNAVAILABLE,
      UNAVAILABLE,
    ])
  })
})

it.each([
  [
    'answered',
    'the person answered where they talk',
    (of: Awaited<ReturnType<typeof kept>>) =>
      of.registry.longRuns.record(of.caller, {
        session: LINE,
        operation: 'agent-answers',
        recording: { words: 'new', answers: ['R2'] },
      }),
  ],
  [
    'closed',
    'the card went away without an answer',
    async (of: Awaited<ReturnType<typeof kept>>) => {
      of.ended.push('call-ask')
      await of.registry.telling.ending(of.caller, { session: LINE, check: 'check-1' })
    },
  ],
  [
    'person',
    'they said what they want on the card',
    (of: Awaited<ReturnType<typeof kept>>) =>
      of.registry.longRuns.answered(of.caller, {
        session: LINE,
        call: 'call-ask',
        replies: [{ ask: 'R2', reply: { kind: 'said', what: '邮箱' } }],
      }),
  ],
] as const)('an ask that is back says it is %s: %s', async (by, _why, act) => {
  const of = await kept()
  await act(of)
  const read = (await of.run('read-line')) as { body: { line: { asks: { back: unknown }[] } } }
  expect(read.body.line.asks[1]?.back).toMatchObject({ by })
})

describe('opening', () => {
  it('is the act of the person: their words wait for the agent, and the limit is lifted in their name', async () => {
    const { run, says, lifts, registry, caller } = world()
    says('先前说的')
    expect(await run('open-line', OPEN)).toEqual({
      outcome: 'succeeded',
      body: { handoffs: 'lifted' },
    })
    const page = await registry.longRuns.page(caller, LINE)
    expect(page).toMatchObject({ kind: 'done', value: { book: { head: { openedBy: 'person' } } } })
    expect(page).toMatchObject({ value: { told: { open: { words: ['W1 先前说的'] } } } })
    expect(lifts).toEqual([{ person: 'agent' }])
  })

  it.each(['locked', 'refused', 'unknown'] as const)(
    'says so when the limit is %s, and is open all the same',
    async lift => {
      const { run, set } = world()
      set.lift = lift
      expect(await run('open-line', OPEN)).toEqual({
        outcome: 'succeeded',
        body: { handoffs: lift },
      })
      expect(await run('read-line')).toMatchObject({ body: { line: { openedBy: 'person' } } })
    },
  )

  it('again is the same book', async () => {
    const { run } = await kept()
    expect(await run('open-line', OPEN)).toMatchObject({ outcome: 'succeeded' })
    expect(await run('read-line')).toMatchObject({
      body: { line: { openedBy: 'agent', words: 2 } },
    })
  })

  it.each([
    ['archived', { outcome: 'conflict', body: { reason: 'archived' } }],
    ['child', { outcome: 'conflict', body: { reason: 'not-a-conversation' } }],
  ] as const)('is refused where the conversation is %s, with the reason', async (kind, answer) => {
    const { run, set } = world()
    set.kind = kind
    expect(await run('open-line', OPEN)).toEqual(answer)
  })

  it('whose end is not known says so, and what is read afterwards settles it', async () => {
    const { run, store, script } = world()
    store.failNext('unknown-after-commit')
    expect(await run('open-line', OPEN)).toEqual({ outcome: 'unknown' })
    script.broken = true
    expect(await run('open-line', OPEN)).toEqual({ outcome: 'unknown' })
    expect(await run('read-line')).toEqual(UNAVAILABLE)
    script.broken = false
    expect(await run('open-line', OPEN)).toMatchObject({ outcome: 'succeeded' })
  })
})

it('hears at once, and at each change of that conversation, that the book is to be read', async () => {
  const of = world()
  const opened = await of.observe()
  if (opened.outcome !== 'succeeded') throw new Error(opened.outcome)
  const { frames } = opened
  const changed = { done: false, value: { kind: 'changed' } }
  expect(await frames.next()).toEqual(changed)
  of.listeners.get(`${TENANT}/${SESSION}`)?.changed()
  expect(await frames.next()).toEqual(changed)
  of.script.entry = { kind: 'denied' }
  of.listeners.get(`${TENANT}/${SESSION}`)?.changed()
  expect(await frames.next()).toEqual({ done: true, value: 'denied' })
  expect(await of.observe()).toEqual(DENIED)
  of.script.entry = { kind: 'admitted', subject: SUBJECT }
  of.script.fed = false
  expect(await of.observe()).toEqual(UNAVAILABLE)
})
