import type { AccountInUse, ShownCard, Somebody } from '@omne-harness/im'
import type {
  CardFace,
  Heard,
  ImProvider,
  Press,
  SendAnswer,
  FindAnswer,
} from '@omne-harness/im-contract'
import { createMemoryImStore } from '@omne-harness/im/testing'
import { codeBinds } from '@omne-harness/identity'
import { createPerson, type Bindings, type Cards, type WaitingCard } from '../src/index.ts'

export const T = 't'
export const THERE = 'slack/T1'
export const USE: AccountInUse = {
  account: 'a',
  platform: 'slack',
  options: {},
  keys: {},
  person: '王宁',
}
export const PRIVATE = { id: 'D1', kind: 'private' } as const
export const heard = (text: string, more: Partial<Heard> = {}): Heard => ({
  id: 'm1',
  kind: 'said',
  of: null,
  place: { ...PRIVATE, name: '王宁' },
  topic: null,
  quotes: null,
  from: { id: 'U1', name: '王宁', kind: 'colleague' },
  addressed: 'no',
  text,
  files: [],
  at: '2027-01-01T00:00:00.000Z',
  ...more,
})
export const cardOf = (more: Partial<WaitingCard> = {}): WaitingCard => ({
  card: 'c1',
  revision: '1',
  title: '发给小李',
  words: '发给小李：\n报价周四能给吗？',
  options: [
    { id: 'once', label: '放行这一次', isMain: true },
    { id: 'deny', label: '拒绝', isMain: false },
  ],
  ...more,
})

type Kept = { card: WaitingCard; decided: string | null }
/** The rules of whoever keeps codes and cards; a test may have one of them broken. */
export type Broken =
  | 'late-code'
  | 'code-again'
  | 'any-card'
  | 'old-card'
  | 'decides-twice'
  | 'bound-once'

export function createWorld(broken: Broken | null = null) {
  let now = Date.parse('2027-01-01T00:00:00.000Z')
  let marks = 0
  const store = createMemoryImStore()
  const timers = new Set<{ at: number; fire: () => void }>()
  const watchers = new Set<() => void>()
  const codes = new Map<string, { tenant: string; late: boolean }>()
  const bound = new Map<string, string>()
  const everBound = new Set<string>()
  const kept = new Map<string, Kept>()
  const messages = new Map<string, CardFace & { mark: string; person: string }>()
  const state = {
    isAway: false,
    /** What was written may not be relied on yet, so nothing leaves. */
    isShut: false,
    puts: 0,
    answer: null as SendAnswer | null,
    find: { kind: 'not-there' } as FindAnswer,
    said: [] as string[],
    decisions: [] as { by: string; card: string; revision: string; said: string }[],
    gives: 0,
    /** So often an answer is lost after it was taken. */
    lost: 0,
    errors: [] as unknown[],
  }
  const nameOf = ({ platform, account }: Somebody): string => `${platform}/${account}`
  const bindings: Bindings = {
    async bind({ platform, account, code }) {
      if (state.isAway) return 'unavailable'
      const held = codes.get(code)
      const holder = bound.get(nameOf({ platform, account }))
      const isLate = held?.late === true && broken !== 'late-code'
      const isGood = codeBinds({
        code: held && { tenant: held.tenant, platform, late: isLate },
        platform,
        holder,
        resting: false,
      })
      if (held === undefined || !isGood) return 'not-bound'
      if (broken !== 'code-again') codes.delete(code)
      for (const [other, tenant] of bound) if (tenant === held.tenant) bound.delete(other)
      bound.set(nameOf({ platform, account }), held.tenant)
      everBound.add(nameOf({ platform, account }))
      return 'bound'
    },
    async spoil(code) {
      if (state.isAway) return 'unavailable'
      return codes.delete(code) ? 'spoiled' : 'no-code'
    },
    isOf: async (tenant, who) =>
      state.isAway
        ? { kind: 'unavailable' }
        : { kind: 'read', value: bound.get(nameOf(who)) === tenant },
    async accountOf(tenant, platform) {
      if (state.isAway) return { kind: 'unavailable' }
      const found = [...bound].find(([name, of]) => of === tenant && name.startsWith(platform))
      return { kind: 'read', value: found?.[0].slice(platform.length + 1) ?? null }
    },
  }
  const cards: Cards = {
    async waiting() {
      const all = [...kept.values()].filter(({ decided }) => decided === null)
      return { kind: 'read', value: all.map(({ card }) => card) }
    },
    async end(_tenant, card) {
      const decided = kept.get(card)?.decided ?? null
      return {
        kind: 'read',
        value: decided === null ? null : { kind: 'decided', said: decided },
      }
    },
    async answer(_tenant, { who, card, revision, answer }) {
      state.gives += 1
      const isThem =
        broken === 'bound-once' ? everBound.has(nameOf(who)) : bound.get(nameOf(who)) === T
      if (!isThem) return { kind: 'not-them' }
      const held = kept.get(card)
      if (held === undefined) return { kind: 'void' }
      const said = answer.kind === 'option' ? answer.id : answer.text
      const isListed =
        answer.kind === 'words' || held.card.options.some(({ id }) => id === answer.id)
      if (!isListed && broken !== 'any-card') return { kind: 'not-here' }
      if (held.card.revision !== revision && broken !== 'old-card') return { kind: 'void' }
      if (held.decided === null || broken === 'decides-twice') {
        held.decided = said
        state.decisions.push({ by: who.account, card, revision, said })
      }
      if (state.lost > 0) {
        state.lost -= 1
        return { kind: 'unknown' }
      }
      return { kind: 'decided', said: held.decided }
    },
    watch(_tenant, changed) {
      watchers.add(changed)
      return () => void watchers.delete(changed)
    },
  }
  const provider: ImProvider = {
    about: {
      hearsUnaddressed: true,
      topics: true,
      history: true,
      startsTalks: true,
      buttons: true,
      speaksAs: 'assistant',
      maxChars: 4_000,
      carriesId: true,
    },
    form: { title: 'Slack', keys: [], steps: [] },
    check: async () => ({ kind: 'fault', faults: [] }),
    connect: () => Promise.reject(new Error('it is not linked here')),
    people: async () => ({ kind: 'unavailable', reason: 'nobody asks' }),
    find: async () => state.find,
    async card({ id, person, face }) {
      state.puts += 1
      if (state.answer !== null) return state.answer
      const message = `D1:${String(state.puts)}`
      messages.set(message, { ...face, mark: id, person })
      return { kind: 'sent', id: message, place: 'D1', topic: null }
    },
    async send({ id, to, text }) {
      return provider.card?.({
        account: 'a',
        options: {},
        keys: {},
        signal: new AbortController().signal,
        id,
        person: to.person ?? '',
        face: { text, buttons: [] },
      }) as Promise<SendAnswer>
    },
    async recard({ message, face }) {
      const was = messages.get(message)
      if (was !== undefined) messages.set(message, { ...was, ...face })
    },
  }
  const made = () =>
    createPerson({
      bindings,
      cards,
      store,
      mayLeave: async () => {
        if (state.isShut) throw new Error('nothing may leave')
      },
      clock: { now: () => new Date(now).toISOString(), wait: async () => {} },
      timers: {
        after(ms, fire) {
          const timer = { at: now + ms, fire }
          timers.add(timer)
          return () => void timers.delete(timer)
        },
      },
      mark: () => `k${String((marks += 1))}`,
      report: error => void state.errors.push(error),
    })
  const person = made()
  const stop = new AbortController()
  const on = {
    use: USE,
    boundAs: THERE,
    provider,
    signal: stop.signal,
    says: (to: string, text: string) => void state.said.push(`${to}: ${text}`),
  }
  const settled = async (): Promise<void> => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setImmediate(resolve))
  }
  const changed = async (): Promise<void> => {
    for (const look of watchers) look()
    await settled()
  }
  const shown = (message: string) => messages.get(message)
  const press = (message: string, answer: string, more: Partial<Press> = {}): Promise<void> =>
    person.pressed(
      T,
      { use: USE },
      {
        from: 'U1',
        place: PRIVATE,
        on: message,
        value: `${shown(message)?.mark ?? 'nothing'}:${answer}`,
        ...more,
      },
    )
  return {
    store,
    state,
    codes,
    bound,
    kept,
    messages,
    person,
    provider,
    on,
    shown,
    settled,
    changed,
    press,
    watchers,
    timers,
    opens: async () => {
      const close = person.opens(T, on)
      await settled()
      return close
    },
    waits: async (...these: WaitingCard[]) => {
      for (const card of these) kept.set(card.card, { card, decided: null })
      await changed()
    },
    async passes(ms: number) {
      now += ms
      for (const timer of timers) if (timer.at <= now && timers.delete(timer)) timer.fire()
      await settled()
    },
    sends: (text: string, tenant = T, from = 'U1') =>
      person.takes(tenant, 'binding', {
        account: 'a',
        who: { platform: THERE, account: from },
        heard: heard(text),
      }),
    cardsKept: (): readonly ShownCard[] => [...store.tenant(T).cards.values()],
  }
}
export type World = ReturnType<typeof createWorld>
