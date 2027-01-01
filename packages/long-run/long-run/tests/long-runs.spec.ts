import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AskId, Hand, LongRunOutcome, Recording } from '@omne-harness/long-run-contract'
import { createLongRuns, type LongRunRegistry } from '@omne-harness/long-run'
import { createWorld, LINE, TENANT, type World } from '@omne-harness/long-run/testing'

let world: World
let registry: LongRunRegistry
let count = 0
beforeEach(() => {
  world = createWorld()
  registry = createLongRuns(world.deps)
})
const at = (operation = `op-${String((count += 1))}`) => ({ session: LINE, operation })
const open = (...asks: string[]) =>
  registry.longRuns.open(world.caller, {
    ...at(),
    call: 'call-open',
    asks: asks.map(says => ({ says })),
  })
const record = (recording: Omit<Recording, 'words'> & Partial<Recording>, operation?: string) =>
  registry.longRuns.record(world.caller, {
    ...at(operation),
    recording: { words: 'new', ...recording },
  })
const meet = (ask: AskId, calls: readonly string[], again: string | null = 'look') =>
  registry.longRuns.meet(world.caller, { ...at(), proofs: [{ ask, saw: 'seen', again, calls }] })
const wait = (hand: Hand) => registry.longRuns.wait(world.caller, { ...at(), hands: [hand] })
const ending = (check: string) => registry.telling.ending(world.caller, { session: LINE, check })
const askPerson = (call: string): Hand => ({
  ask: 'R1',
  wait: { for: 'person', call, question: 'q', ifNoAnswer: 'n', lets: null },
})
function value<T>(answer: LongRunOutcome<T>): T {
  if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
  return answer.value
}
const standing = async (no = 1) =>
  value(await registry.longRuns.view(world.caller, LINE)).book.asks[no - 1]?.standing

describe('opening', () => {
  it('takes the asks as they were on the card, takes the limit off the handoffs for that call, and leaves nothing said before without an outcome', async () => {
    world.says('把合同录进台账')
    const { book, lifted } = value(await open('录进台账', '算总价'))
    expect(book.asks.map(ask => ask.says)).toEqual(['录进台账', '算总价'])
    expect([book.items, book.head.openedBy, lifted, world.lifts]).toEqual([
      [],
      'agent',
      'lifted',
      [{ call: 'call-open' }],
    ])
  })

  it('by the person begins with every word of the conversation to go through', async () => {
    world.says('一')
    world.says('二')
    const opened = await registry.longRuns.open(world.caller, { ...at(), call: null, asks: [] })
    expect(value(opened).book.items.map(({ no, older }) => [no, older])).toEqual([
      [1, true],
      [2, undefined],
    ])
    expect(value(await record({ aside: '记过了' })).book.items.map(({ no }) => no)).toEqual([1])
    expect(world.lifts).toEqual([{ person: 'agent' }])
  })

  it('is once: an open book is recalled as it stands', async () => {
    await open('一')
    const again = await open('别的')
    expect(again).toMatchObject({
      kind: 'done',
      recalled: true,
      value: { book: { asks: [{ says: '一' }] } },
    })
  })

  it.each([
    ['child', 'not-a-conversation'],
    ['none', 'not-a-conversation'],
    ['archived', 'archived'],
    ['unattended', 'nobody-attends'],
  ] as const)('is refused for a line that is %s, and nothing is lifted', async (kind, reason) => {
    world.set.kind = kind
    expect(await open('一')).toEqual({ kind: 'refused', reason: { kind: reason } })
    expect(world.lifts).toEqual([])
  })

  it('says so when the handoffs stay limited, and opens all the same', async () => {
    world.set.lift = 'locked'
    expect(value(await open('一')).lifted).toBe('locked')
  })
})

describe('an operation', () => {
  it('needs a book, the standing to act, and a basis', async () => {
    expect(await record({ aside: 'x' })).toEqual({ kind: 'refused', reason: { kind: 'not-open' } })
    await open('一')
    world.set.allowed = false
    expect(await record({ aside: 'x' })).toEqual({ kind: 'refused', reason: { kind: 'denied' } })
    world.set.allowed = 'unavailable'
    expect(await meet('R1', [])).toEqual({ kind: 'basis-unavailable' })
    world.set.allowed = true
    world.set.history = false
    expect(await record({ aside: 'x' })).toEqual({ kind: 'basis-unavailable' })
  })

  it('that comes again answers what it did, and does it once', async () => {
    await open('一')
    world.says('再加一件')
    const first = value(await record({ asks: [{ says: '二' }] }, 'same'))
    const again = await record({ asks: [{ says: '二' }] }, 'same')
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { touched: first.touched } })
    expect(value(again).book.asks).toHaveLength(2)
  })

  it('whose write is not known says so, and is found again', async () => {
    await open('一')
    world.says('二')
    world.store.failNext('unknown-after-commit')
    expect(await record({ aside: 'x' }, 'same')).toEqual({ kind: 'unknown' })
    expect(await record({ aside: 'x' }, 'same')).toMatchObject({ kind: 'done', recalled: true })
    world.store.failNext('rolled-back')
    expect(await meet('R1', [], null)).toEqual({ kind: 'basis-unavailable' })
  })

  it('whose write the store refused says why, and that the same again would be refused', async () => {
    await open('一')
    const write = vi.spyOn(world.store, 'write')
    const said = 'command_limit: 9 > 8'
    write.mockResolvedValueOnce({ kind: 'rolled-back', said, lasting: true })
    expect(await meet('R1', [], null)).toEqual({ kind: 'basis-unavailable', said, lasting: true })
    write.mockResolvedValueOnce({ kind: 'rolled-back', said: 'queue_full', lasting: false })
    expect(await meet('R1', [], null)).toEqual({ kind: 'basis-unavailable', said: 'queue_full' })
    write.mockRestore()
  })

  it('decides on what was said up to now, and leaves what came after without an outcome', async () => {
    await open('一')
    world.says('二')
    value(await record({ asks: [{ says: '二' }] }))
    world.says('三')
    const { book, quotes } = value(await registry.longRuns.view(world.caller, LINE))
    expect(book.items.map(item => quotes[`W${item.no}`])).toEqual(['三'])
    expect(world.store.items(TENANT, LINE).map(item => item.became)).toEqual(['R1', 'R2'])
  })
})

describe('evidence', () => {
  it('names calls made after the ask began to say what it says', async () => {
    world.calls('before', ['台账.csv'])
    await open('录进台账')
    expect(await meet('R1', ['before'])).toEqual({
      kind: 'refused',
      reason: { kind: 'calls-before', ask: 'R1', calls: ['before'] },
    })
    expect(await meet('R1', ['made-up'])).toMatchObject({
      reason: { kind: 'calls-unknown', calls: ['made-up'] },
    })
    world.calls('after', ['台账.csv'])
    expect(await meet('R1', ['after', 'before'])).toMatchObject({
      reason: { kind: 'calls-before', calls: ['before'] },
    })
    value(await meet('R1', ['after']))
    expect(await standing()).toMatchObject({
      kind: 'met',
      evidence: { calls: ['after'], paths: ['台账.csv'] },
    })
  })

  it('that can be looked at again names a call; what nobody can look at again may not', async () => {
    await open('口头答应过')
    expect(await meet('R1', [])).toMatchObject({ reason: { kind: 'no-call', ask: 'R1' } })
    value(await meet('R1', [], null))
    expect(await standing()).toMatchObject({ kind: 'met', evidence: { again: null } })
  })

  it('falls when its file is written later, by others or by the agent itself', async () => {
    await open('录进台账')
    world.calls('look', ['台账.csv'])
    value(await meet('R1', ['look']))
    world.calls('write', ['台账.csv'], true)
    expect(await standing()).toMatchObject({ kind: 'open', back: { by: 'self' } })
  })
})

describe('waiting for the person', () => {
  it('ends with the answer of the card, once', async () => {
    await open('按哪天算')
    value(await wait(askPerson('call-1')))
    const answered = (what: string) =>
      registry.longRuns.answered(world.caller, {
        session: LINE,
        call: 'call-1',
        replies: [{ ask: 'R1', reply: { kind: 'said', what } }],
      })
    value(await answered('按签约日算'))
    expect(await answered('别的')).toMatchObject({ recalled: true })
    expect(await standing()).toMatchObject({ kind: 'open', back: { why: '按签约日算' } })
    expect(world.stopped).toEqual([])
  })

  it('answered in the conversation stops the call, now or when it can be', async () => {
    await open('按哪天算')
    value(await wait(askPerson('call-1')))
    world.says('按签约日算')
    world.set.stop = 'unknown'
    value(await record({ answers: ['R1'] }))
    expect([world.stopped, world.wakes]).toEqual([[], [TENANT]])
    world.set.stop = 'closed'
    await registry.reconciling.reconcile(TENANT)
    await registry.reconciling.reconcile(TENANT)
    expect(world.stopped).toEqual(['call-1'])
  })

  it('is not for a line nobody attends: no ask is handed over, loosened or dropped there', async () => {
    await open('一')
    world.set.kind = 'unattended'
    const nobody = { kind: 'refused', reason: { kind: 'nobody-attends' } }
    expect(await wait(askPerson('call-1'))).toEqual(nobody)
    world.says('不要了')
    expect(await record({ drops: ['R1'] })).toEqual(nobody)
    expect(await wait({ ask: 'R1', wait: { for: 'event', event: '放行' } })).toMatchObject({
      kind: 'done',
    })
  })

  it('is over when the call that asks is: the ask is with the agent again before the work may end', async () => {
    await open('按哪天算')
    value(await wait(askPerson('call-1')))
    expect(value(await ending('a'))).toEqual({ kind: 'pass' })
    world.ended.push('call-1')
    expect(value(await ending('b'))).toMatchObject({
      kind: 'send-on',
      text: expect.stringContaining('the question was closed without an answer'),
    })
  })

  it('for a time that came wakes the line once, and the ask is with the agent', async () => {
    await open('元旦再核')
    value(await wait({ ask: 'R1', wait: { for: 'time', until: '2027-01-01T09:00:00Z' } }))
    await registry.reconciling.reconcile(TENANT)
    expect(world.told).toEqual([])
    world.set.now = '2027-01-01T09:00:01Z'
    world.set.tell = 'unknown'
    await registry.reconciling.reconcile(TENANT)
    world.set.tell = 'sent'
    await registry.reconciling.reconcile(TENANT)
    await registry.reconciling.reconcile(TENANT)
    expect(world.told).toMatchObject([
      { about: 'due', text: expect.stringContaining('R1 元旦再核') },
    ])
    expect(await standing()).toMatchObject({ kind: 'open', back: { by: 'time' } })
  })
})

describe('the check before the work ends', () => {
  it('reads nothing for a line without a book', async () => {
    value(await ending('a'))
    const { reads } = world.store.asked()
    value(await ending('b'))
    expect(await registry.telling.told(TENANT, LINE)).toEqual({ kind: 'read', value: null })
    expect([world.store.asked(), world.historyReads()]).toEqual([{ reads, writes: 0 }, 0])
  })

  it('sends the agent on by name, then lets it stop and tells the person', async () => {
    await open('录进台账')
    world.says('顺便看看第一组')
    expect(value(await ending('a'))).toMatchObject({
      kind: 'send-on',
      text: expect.stringMatching(/W2 顺便看看第一组\n {2}R1 录进台账/u),
    })
    expect(world.told).toMatchObject([{ about: 'ending' }])
    expect(value(await ending('b'))).toEqual({ kind: 'pass' })
    expect(world.notices).toMatchObject([{ text: expect.stringContaining('停了，还差 2 条') }])
    expect(value(await ending('c'))).toEqual({ kind: 'pass' })
    expect(world.notices).toHaveLength(1)
  })

  it('that could not be told is asked again as the same check, and told once', async () => {
    await open('录进台账')
    world.set.tell = 'unknown'
    expect(await ending('a')).toEqual({ kind: 'basis-unavailable' })
    world.set.tell = 'sent'
    expect(value(await ending('a')).kind).toBe('send-on')
    expect(value(await ending('a')).kind).toBe('send-on')
    expect(world.told).toHaveLength(1)
  })

  it('waits while the book or the history cannot be read', async () => {
    await open('录进台账')
    world.set.history = false
    expect(await ending('a')).toEqual({ kind: 'basis-unavailable' })
    world.set.history = true
    world.store.readable(false)
    expect(await ending('a')).toEqual({ kind: 'basis-unavailable' })
  })

  it('keeps owing the notice until somebody takes it', async () => {
    await open('录进台账')
    await ending('a')
    world.set.notice = 'unknown'
    expect(value(await ending('b'))).toEqual({ kind: 'pass' })
    expect(world.wakes).toEqual([TENANT])
    world.set.notice = 'settled'
    await registry.reconciling.reconcile(TENANT)
    await registry.reconciling.reconcile(TENANT)
    expect(world.notices).toHaveLength(1)
  })
})

it('tells the model of a line what stands and what it has not seen to, from one read of the book and one of the history', async () => {
  await open('录进台账')
  world.says('再加一件')
  await registry.telling.told(TENANT, LINE)
  const [{ reads }, history] = [world.store.asked(), world.historyReads()]
  const told = await registry.telling.told(TENANT, LINE)
  expect(told).toMatchObject({
    kind: 'read',
    value: { asked: { asks: ['R1 录进台账'] }, open: { yours: 1, words: ['W2 再加一件'] } },
  })
  expect([world.store.asked().reads - reads, world.historyReads() - history]).toEqual([1, 1])
})

describe('what a person sees', () => {
  const page = () => registry.longRuns.page(world.caller, LINE)
  const said = (before: number | null = null) =>
    registry.longRuns.said(world.caller, { session: LINE, before })

  it('is nothing for a line without a book, and nothing is read for it', async () => {
    await registry.telling.lines(TENANT)
    const { reads } = world.store.asked()
    expect([await page(), await said()]).toEqual([
      { kind: 'refused', reason: { kind: 'not-open' } },
      { kind: 'refused', reason: { kind: 'not-open' } },
    ])
    expect([world.store.asked().reads, world.historyReads()]).toEqual([reads, 0])
  })

  it('is the book with the very words the agent is told', async () => {
    await open('一', '二')
    await wait(askPerson('call-ask'))
    world.says('再快一点')
    const seen = value(await page())
    const told = await registry.telling.told(TENANT, LINE)
    expect(told).toEqual({ kind: 'read', value: seen.told })
    expect(seen.told.open).toMatchObject({ yours: 1, person: 1, words: ['W2 再快一点'] })
    expect(seen.quotes).toEqual({ W2: '再快一点' })
  })

  it('has every word the person said, the latest first, with what each became', async () => {
    world.says('开头那句')
    await open('一')
    world.says('要更快')
    await record({ asks: [{ says: '更快' }], aside: '改了说明' })
    world.says('谢谢')
    await record({ aside: '不用做什么' })
    world.says('还有一件')
    expect(value(await said())).toEqual({
      said: [
        { id: 'W4', says: '还有一件', opening: false, became: null },
        { id: 'W3', says: '谢谢', opening: false, became: { asks: [], note: '不用做什么' } },
        { id: 'W2', says: '要更快', opening: false, became: { asks: ['R2'], note: '改了说明' } },
        { id: 'W1', says: null, opening: true, became: { asks: ['R1'], note: null } },
      ],
      before: null,
    })
  })

  it('gives the words page by page, each once', async () => {
    for (let no = 1; no <= 120; no += 1) world.says(String(no))
    await registry.longRuns.open(world.caller, { ...at(), call: null, asks: [] })
    const first = value(await said())
    const next = value(await said(first.before))
    const last = value(await said(next.before))
    expect([first.before, next.before, last.before]).toEqual([71, 21, null])
    expect([first, next, last].flatMap(each => each.said).map(({ says }) => says)).toEqual(
      Array.from({ length: 120 }, (_, index) => String(120 - index)),
    )
  })

  it('is asked for as looking, and has the words alone among what others changed', async () => {
    const asked: string[] = []
    const looking = createLongRuns({
      ...world.deps,
      authority: {
        decide: async (_caller, _session, action) => {
          asked.push(action)
          return 'permitted'
        },
      },
    }).longRuns
    await open('一')
    world.says('要更快')
    world.othersChange('a.md')
    const { said: words } = value(await looking.said(world.caller, { session: LINE, before: null }))
    expect(words.map(({ id }) => id)).toEqual(['W2', 'W1'])
    expect(value(await looking.said(world.caller, { session: LINE, before: 2 })).said).toHaveLength(
      1,
    )
    await looking.page(world.caller, LINE)
    expect(asked).toEqual(['view', 'view', 'view'])
  })

  it('says it cannot tell while the lines or the words cannot be read', async () => {
    await open('一')
    const without = (read: 'lines' | 'words') =>
      createLongRuns({
        ...world.deps,
        store: { ...world.store, [read]: async () => ({ kind: 'unavailable' }) },
      }).longRuns
    const said = { session: LINE, before: null }
    expect(await without('lines').page(world.caller, LINE)).toEqual({ kind: 'basis-unavailable' })
    expect(await without('words').said(world.caller, said)).toEqual({ kind: 'basis-unavailable' })
  })

  it('needs the standing to look and a basis', async () => {
    await open('一')
    world.set.allowed = false
    expect(await page()).toEqual({ kind: 'refused', reason: { kind: 'denied' } })
    world.set.allowed = true
    world.set.history = false
    expect([await page(), await said()]).toEqual([
      { kind: 'basis-unavailable' },
      { kind: 'basis-unavailable' },
    ])
  })
})

it('learns of a book another process opened once it is told to look again', async () => {
  await registry.telling.told(TENANT, LINE)
  await createLongRuns(world.deps).longRuns.open(world.caller, {
    ...at(),
    call: 'c',
    asks: [{ says: '一' }],
  })
  expect(await registry.telling.told(TENANT, LINE)).toEqual({ kind: 'read', value: null })
  registry.forget(TENANT)
  expect(await registry.telling.told(TENANT, LINE)).toMatchObject({ value: { open: { yours: 1 } } })
})
