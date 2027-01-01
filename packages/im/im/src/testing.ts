import type { Brief, Exchange, Job } from '@omne-harness/im-contract'
import { opened } from './taking-down.ts'
import type { Opened, Owed, Sending, Word } from './records.ts'
import type { ShownCard } from './shown-card.ts'
import type { WriteCommand } from './command.ts'
import type { GoingOn, ImStore, Owing } from './store.ts'

export { createMemoryImStore } from './testing-memory.ts'

const AT = '2027-01-01T00:00:00.000Z'
const LATER = '2027-01-02T00:00:00.000Z'
export const exchangeOf = (id: string, more: Partial<Exchange> = {}): Exchange => ({
  ...opened(id, 'a', {
    place: { id: 'g', name: 'g', kind: 'group' },
    topic: null,
    from: { id: 'u', name: 'u' },
    at: AT,
  }),
  home: { kind: 'work', session: 's' },
  ...more,
})
export const wordOf = (
  id: string,
  exchange: string,
  no: number,
  more: Partial<Word> = {},
): Word => ({
  id,
  account: 'a',
  exchange,
  no,
  kind: 'said',
  of: null,
  from: { id: 'u', name: 'u', kind: 'colleague' },
  own: false,
  meanwhile: false,
  text: id,
  files: [],
  at: AT,
  ...more,
})
export const sendingOf = (id: string, exchange: string, more: Partial<Sending> = {}): Sending => ({
  id,
  mark: `m-${id}`,
  account: 'a',
  exchange,
  session: 's',
  state: 'sending',
  revision: 0,
  text: id,
  to: { person: null, topic: null, place: null },
  at: AT,
  seen: 0,
  looks: 0,
  due: AT,
  landed: null,
  why: null,
  ...more,
})
const cardOf = (mark: string, more: Partial<ShownCard> = {}): ShownCard => ({
  mark,
  account: 'a',
  card: `c-${mark}`,
  revision: '0',
  person: 'u',
  buttons: true,
  state: 'putting',
  isLetGo: false,
  message: null,
  text: mark,
  at: AT,
  ...more,
})
const owedOf = (id: string): Owed => ({
  id,
  kind: 'unsure',
  exchange: null,
  place: '',
  who: '',
  text: '',
  at: AT,
})

type Case = Readonly<{ name: string; run(store: ImStore): Promise<unknown>; is: unknown }>
const T = 't'
const result = async (store: ImStore, ...commands: readonly WriteCommand[]) => {
  const results: unknown[] = []
  for (const command of commands) {
    const answer = await store.write(T, command)
    results.push(answer.kind === 'committed' ? answer.value : answer.kind)
  }
  return results
}
const value = async <V>(
  read: Promise<Readonly<{ kind: 'read'; value: V }> | Readonly<{ kind: 'unavailable' }>>,
) => {
  const answer = await read
  return answer.kind === 'read' ? answer.value : answer
}
const first = { exchange: exchangeOf('e'), keys: ['k'], word: wordOf('m1', 'e', 1) }

/** What every storage of the register keeps. */
export const imStoreConformance: readonly Case[] = [
  {
    name: 'an exchange is written on the version it was read at, and only there',
    run: async store => [
      ...(await result(
        store,
        first,
        { exchange: exchangeOf('e') },
        { exchange: exchangeOf('e', { version: 1, heard: 1 }) },
      )),
      ((await value(store.exchange(T, 'e'))) as Exchange).version,
    ],
    is: ['written', 'stale', 'written', 2],
  },
  {
    name: 'a message taken down before makes the whole command a repeat',
    async run(store) {
      const again = { ...first, exchange: exchangeOf('e', { version: 1, heard: 9 }) }
      const results = await result(store, first, again)
      return [...results, ((await value(store.exchange(T, 'e'))) as Exchange).heard]
    },
    is: ['written', 'repeated', 0],
  },
  {
    name: 'a key stands for the exchange it was last given, and is asked for as it was',
    async run(store) {
      const next = {
        exchange: exchangeOf('f'),
        keys: ['k'],
        expects: { key: 'k', exchange: 'other' },
      }
      const results = await result(store, first, next, {
        ...next,
        expects: { key: 'k', exchange: 'e' },
      })
      const found = (await value(store.byKey(T, 'k'))) as Exchange
      return [...results, found.id, await value(store.byKey(T, 'none'))]
    },
    is: ['written', 'stale', 'written', 'f', null],
  },
  {
    name: 'one message is judged on whether it is known, its exchange, and the one it quotes',
    async run(store) {
      await result(store, first, { ours: [{ id: 'own', account: 'a', exchange: 'e', at: AT }] })
      const heeds = async (id: string, keys: readonly string[], quotes: string | null) => {
        const heeded = (await value(store.heeds(T, { account: 'a', id, keys, quotes }))) as {
          isKnown: boolean
          exchange: Exchange | null
          quoted: string | null
        }
        return [heeded.isKnown, heeded.exchange?.id ?? null, heeded.quoted]
      }
      return [
        await heeds('m1', ['none', 'k'], null),
        await heeds('own', [], null),
        await heeds('m2', ['none'], 'own'),
        await heeds('m2', ['none'], 'strange'),
      ]
    },
    is: [
      [true, 'e', null],
      [true, null, null],
      [false, 'e', 'e'],
      [false, null, null],
    ],
  },
  {
    name: 'words are kept in their order until they are let go, and their ids after that',
    async run(store) {
      await result(store, first, { word: wordOf('m2', 'e', 2) })
      const texts = async () =>
        ((await value(store.words(T, 'e'))) as Word[]).map(({ text }) => text)
      const before = await texts()
      await result(store, { rewords: wordOf('m2', 'e', 2, { text: 'new' }) })
      const between = await texts()
      await result(store, { forgets: { exchange: 'e', upTo: 1 } })
      return [
        before,
        between,
        await texts(),
        await value(store.word(T, 'a', 'm1')),
        ...(await result(store, first)),
      ]
    },
    is: [['m1', 'm2'], ['m1', 'new'], ['new'], null, 'stale'],
  },
  {
    name: 'a message on its way is written on the revision it was read at',
    async run(store) {
      const sending = sendingOf('n', 'e')
      const results = await result(
        store,
        { sending },
        { sending },
        { sending: { ...sending, revision: 1, state: 'sent', due: null } },
      )
      const found = (await value(store.sending(T, 'n'))) as Sending
      return [...results, found.state, found.revision, await value(store.sending(T, 'none'))]
    },
    is: ['written', 'stale', 'written', 'sent', 2, null],
  },
  {
    name: 'nothing of a command stands when a part of it does not',
    async run(store) {
      await result(store, first, { sending: sendingOf('n', 'e') })
      const command = {
        exchange: exchangeOf('e', { version: 1, heard: 7 }),
        word: wordOf('m9', 'e', 9),
        sending: sendingOf('n', 'e'),
        owes: [owedOf('o')],
      }
      const results = await result(store, command)
      const owing = (await value(store.owing(T, AT))) as { notices: readonly Owed[] }
      return [
        ...results,
        ((await value(store.exchange(T, 'e'))) as Exchange).heard,
        await value(store.word(T, 'a', 'm9')),
        owing.notices,
      ]
    },
    is: ['stale', 0, null, []],
  },
  {
    name: 'only what is due is looked after, and what comes next is known',
    async run(store) {
      await result(
        store,
        { exchange: exchangeOf('e'), due: AT },
        { exchange: exchangeOf('f'), due: LATER },
        { exchange: exchangeOf('g'), due: null },
        { sending: sendingOf('n', 'e'), owes: [owedOf('o'), owedOf('p')] },
        { settled: ['o'], owes: [owedOf('p')] },
      )
      const owing = (await value(store.owing(T, AT))) as Record<
        'exchanges' | 'sendings',
        unknown
      > & { notices: readonly Owed[]; next: unknown }
      return [owing.exchanges, owing.sendings, owing.notices.map(({ id }) => id), owing.next]
    },
    is: [['e'], ['n'], ['p'], LATER],
  },
  {
    name: 'exchanges are found by who answers them, where they are and when they last moved',
    async run(store) {
      await result(
        store,
        {
          exchange: exchangeOf('e', { lastAt: AT }),
          ours: [{ id: 'own', account: 'a', exchange: 'e', at: AT }],
        },
        { exchange: exchangeOf('f', { lastAt: LATER, home: { kind: 'reply', session: 'r' } }) },
        {
          exchange: exchangeOf('g', {
            state: 'over',
            place: { id: 'h', name: 'h', kind: 'group' },
          }),
        },
      )
      const ids = (all: unknown) => (all as Exchange[]).map(({ id }) => id)
      const going = async (place: string | null) =>
        (
          (await value(store.goingOn(T, 'a', place))) as {
            exchange: Exchange
            sent: readonly string[]
            isUnsettled: boolean
          }[]
        ).map(({ exchange, sent, isUnsettled }) => [
          exchange.id,
          ...sent,
          ...(isUnsettled ? ['unsettled'] : []),
        ])
      return [
        ids(await value(store.answeredBy(T, 's'))),
        await value(store.sessions(T, 'work')),
        await value(store.sessions(T, 'reply')),
        await going(null),
        await going('h'),
        ids(await value(store.page(T, null, 2))),
        ids(await value(store.page(T, { lastAt: AT, id: 'e' }, 9))),
      ]
    },
    is: [['e', 'g'], ['s'], ['r'], [['e', 'own'], ['f']], [], ['f', 'e'], ['g']],
  },
  {
    name: 'a word to a group is unsettled while nobody knows its fate, and a private one never is',
    async run(store) {
      const states = async (state: Sending['state'], due: string | null) => {
        const { revision = 0 } =
          ((await value(store.sending(T, 's1'))) as Sending | null) ?? ({} as Partial<Sending>)
        await result(store, { sending: sendingOf('s1', 'g', { state, due, revision }) })
        const all = (await value(store.goingOn(T, 'a', null))) as readonly GoingOn[]
        return all.map(({ exchange, isUnsettled }) => `${exchange.id}: ${String(isUnsettled)}`)
      }
      const place = { id: 'h', name: 'h', kind: 'group' } as const
      await result(
        store,
        { exchange: exchangeOf('g', { place, topic: null }) },
        {
          exchange: exchangeOf('p', { place: { ...place, kind: 'private' }, topic: null }),
          sending: sendingOf('s2', 'p', { state: 'unknown', due: AT }),
        },
      )
      return [
        await states('waiting', AT),
        await states('sending', AT),
        await states('unknown', AT),
        await states('unsure', null),
      ]
    },
    is: [
      ['g: false', 'p: false'],
      ['g: true', 'p: false'],
      ['g: true', 'p: false'],
      ['g: false', 'p: false'],
    ],
  },
  {
    name: 'an account remembers what it was told, a part at a time',
    async run(store) {
      const before = await value(store.account(T, 'a'))
      await result(
        store,
        { account: { id: 'a', note: { cursor: '5' } } },
        { account: { id: 'a', note: { marks: true } } },
      )
      return [before, await value(store.account(T, 'a')), await value(store.account('other', 'a'))]
    },
    is: [
      { cursor: null, marks: null, standing: null },
      { cursor: '5', marks: true, standing: null },
      { cursor: null, marks: null, standing: null },
    ],
  },
  {
    name: 'a card is found by its mark and by its message, and one that is ended only where it is asked for, until it is old',
    async run(store) {
      const ended = { state: 'ended', message: 'm2' } as const
      await result(
        store,
        { card: cardOf('k1') },
        { card: cardOf('k1', { state: 'shown', message: 'm1' }) },
        { card: cardOf('k2', ended) },
        { card: cardOf('k3', { ...ended, message: 'm3', at: LATER }) },
        { card: cardOf('k4', { account: 'b' }) },
      )
      const marks = async (...ofThese: string[]) =>
        ((await value(store.cards(T, 'a', ofThese))) as readonly ShownCard[]).map(
          ({ mark }) => mark,
        )
      const open = await marks()
      const all = await marks('c-k2', 'c-k3', 'c-k4')
      const found = [
        await value(store.card(T, 'a', { mark: 'k1' })),
        await value(store.card(T, 'a', { message: 'm1' })),
        await value(store.card(T, 'a', { mark: 'k4' })),
        await value(store.card(T, 'a', { message: 'm9' })),
      ].map(each => (each as ShownCard | null)?.state ?? null)
      await store.forgets(T, LATER)
      return { open, all, found, kept: await marks('c-k2', 'c-k3') }
    },
    is: {
      open: ['k1'],
      all: ['k1', 'k2', 'k3'],
      found: ['shown', 'shown', null, null],
      kept: ['k1', 'k3'],
    },
  },
  {
    name: 'a brief is written on the version it was read at, and is gone once it is taken back',
    async run(store) {
      const brief: Brief = {
        id: 'b',
        account: 'a',
        whom: { group: 'g' },
        name: 'g',
        says: 'one',
        shows: null,
        looks: [],
        at: AT,
        version: 0,
      }
      const held = async () =>
        ((await value(store.briefs(T))) as readonly Brief[]).map(
          ({ id, says, version }) => `${id}: ${says} ${String(version)}`,
        )
      const results = await result(
        store,
        { brief },
        { brief },
        { brief: { ...brief, says: 'two', version: 1 } },
      )
      const before = await held()
      const other = await value(store.brief('other', 'b'))
      const taken = await result(
        store,
        { unbriefs: { id: 'b', version: 1 } },
        { unbriefs: { id: 'b', version: 2 } },
      )
      return [results, before, other, taken, await held(), await value(store.brief(T, 'b'))]
    },
    is: [['written', 'stale', 'written'], ['b: two 2'], null, ['stale', 'written'], [], null],
  },
  {
    name: 'a conversation that answers is known as one for good, and is among those that answer until it is put away',
    async run(store) {
      const opened = (session: string, state: Opened['state']): Opened => ({
        session,
        exchange: 'e',
        request: `q-${session}`,
        shows: { workspace: 'w', instance: 'i', place: 'there' },
        state,
        at: AT,
      })
      await result(
        store,
        { opened: opened('r2', 'opening') },
        { opened: opened('r1', 'open') },
        { opened: opened('r3', 'open') },
        { opened: opened('r3', 'gone') },
      )
      const state = async (session: string) =>
        ((await value(store.opened(T, session))) as Opened | null)?.state ?? null
      const states = [await state('r1'), await state('r2'), await state('r3'), await state('r4')]
      return [await value(store.answering(T)), states]
    },
    is: [
      ['r1', 'r2'],
      ['open', 'opening', 'gone', null],
    ],
  },
  {
    name: 'a job is written on the revision it was read at, is owed when it is due, and is let go once it is over',
    async run(store) {
      const job = (id: string, more: Partial<Job> = {}): Job => ({
        id,
        exchange: 'e',
        session: `s-${id}`,
        request: `q-${id}`,
        wanted: 'a table',
        quoted: null,
        shows: { workspace: 'w', instance: 'i', place: 'there' },
        state: 'working',
        given: 0,
        told: false,
        due: null,
        at: AT,
        revision: 0,
        ...more,
      })
      const results = await result(
        store,
        { job: job('j1', { due: AT }) },
        { job: job('j1') },
        { job: job('j2', { due: LATER }) },
        { job: job('j3', { state: 'over' }) },
        { job: job('j1', { due: AT, given: 1, revision: 1 }) },
      )
      const open = async () =>
        ((await value(store.jobs(T))) as readonly Job[]).map(
          ({ id, given, revision }) => `${id} ${String(given)} ${String(revision)}`,
        )
      const owing = (await value(store.owing(T, AT))) as Owing
      const before = await open()
      await store.forgets(T, LATER)
      const kept = [await value(store.job(T, 'j1')), await value(store.job(T, 'j3'))]
      return [results, before, [owing.jobs, owing.next], kept.map(each => each !== null)]
    },
    is: [
      ['written', 'stale', 'written', 'written', 'written'],
      ['j1 1 2', 'j2 0 1'],
      [['j1'], LATER],
      [true, false],
    ],
  },
  {
    name: 'the ids of old messages are let go, and words that are still kept are not',
    async run(store) {
      await result(
        store,
        first,
        { word: wordOf('m2', 'e', 2) },
        { word: wordOf('m3', 'e', 3, { at: LATER }) },
        { forgets: { exchange: 'e', upTo: 1 } },
        { sending: sendingOf('old', 'e', { state: 'sent', due: null }) },
        { sending: sendingOf('owed', 'e', { state: 'unknown', due: AT }) },
        { sending: sendingOf('new', 'e', { state: 'sent', due: null, at: LATER }) },
      )
      await store.forgets(T, LATER)
      const kept = async (id: string) => (await value(store.sending(T, id))) !== null
      const known = async (id: string) =>
        (
          (await value(store.heeds(T, { account: 'a', id, keys: [], quotes: null }))) as {
            isKnown: boolean
          }
        ).isKnown
      return [
        await known('m1'),
        await known('m2'),
        await known('m3'),
        await kept('old'),
        await kept('owed'),
        await kept('new'),
      ]
    },
    is: [false, true, true, false, true, true],
  },
]
