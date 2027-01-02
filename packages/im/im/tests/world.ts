import type {
  Brief,
  Heard,
  HistoryAnswer,
  ImProvider,
  Look,
  NotBegun,
  SendAnswer,
  ServiceAnswer,
} from '@omne-harness/im-contract'
import {
  createIm,
  type Deps,
  type HeardOn,
  type Im,
  type ImLimits,
  type ImStore,
  type Owed,
} from '../src/index.ts'
import { createMemoryImStore } from '../src/testing-memory.ts'

type HistoryMessage = Extract<HistoryAnswer, { kind: 'read' }>['messages'][number]
export const LIMITS: ImLimits = {
  gatherMs: 1_500,
  gather: 20,
  quietMs: 7 * 86_400_000,
  lateMs: 7_200_000,
  hourly: 20,
  looks: 5,
  lookMs: 1_000,
  waitMs: 60_000,
  givenUpMs: 60_000,
  keptMs: 14 * 86_400_000,
  jobMs: 15_000,
  beginsWithinMs: 600_000,
}
export const TENANT = 't'
/** What the world takes for a code. */
export const CODE = 'ACDE3467'
export const GROUP = { id: 'g', name: '华东', kind: 'group' } as const
/** People of another company read along in it. */
export const SHARED = { id: 'x', name: '两家', kind: 'group' } as const
/** Who there is; several are called the same. */
const NAMES: Readonly<Record<string, string>> = {
  li: '小李',
  guest: '外面的人',
  ...Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(id => [id, '陈晨'])),
}
export const BRIEF: Brief = {
  id: 'a/group/g',
  account: 'a',
  whom: { group: 'g' },
  name: '华东',
  says: '问进度就照台账答。问报价，先问我',
  shows: { workspace: 'w', instance: 'i', place: 'there' },
  looks: [],
  at: '2027-01-01T00:00:00.000Z',
  version: 1,
}
export const LOOK: Look = {
  name: '看忙闲',
  id: 'abc',
  tool: 'mcp__agenda',
  action: 'free-busy',
  seen: 'd1',
  fixed: { calendar: 'mine' },
  asks: [{ field: 'day', says: 'as 2027-01-05', type: 'text', needed: true }],
}
export type Posted = Readonly<{
  id: string
  mark: string
  place: string
  topic: string | null
  text: string
}>
type Fault = 'answer-lost' | 'post-lost' | 'too-soon' | 'refused' | 'gone'
/** The process fell: whatever it was doing never comes back. */
export class Fell extends Error {}
/** How one call of the storage goes wrong: it cannot be read; or written, and that it is written cannot always be said. */
export const BREAKS = ['nothing done', 'done, and not said', 'not done, and not said'] as const
type Break = (typeof BREAKS)[number]
const never = <T>(): Promise<T> => new Promise<T>(() => {})

/** Everything outside a register, kept while the register falls and is made anew: the storage, the platform, the sessions and the clock. */
export function createWorld(limits: Partial<ImLimits> = {}) {
  const store = createMemoryImStore()
  const posted: Posted[] = []
  const faults: Fault[] = []
  const inbox = new Map<string, Readonly<{ session: string; text: string; about: string }>>()
  const unread = new Set<string>()
  const archived = new Set<string>()
  /** The conversations opened to answer in the name of the person, by what each was asked for with. */
  const rooms = new Map<string, Readonly<{ title: string; shows: Brief['shows'] }>>()
  /** What each conversation that answers is doing: nothing, thinking, or waiting for the person to let a draft go. */
  const rounds = new Map<string, 'thinks' | 'waits'>()
  const calledOff: string[] = []
  /** The conversations that make something, and what each is at; one that is not listed rests. */
  const making = new Map<
    string,
    Readonly<{ title: string; shows: Brief['shows']; isApart: boolean }>
  >()
  const busy = new Map<string, 'going' | 'gone' | 'unknown' | 'failed'>()
  /** Whose copies were let land, and how often nobody answers that. */
  const landing: string[] = []
  const deaf = { copies: 0 }
  const looked: string[] = []
  /** What the platform has of the talk that is looked at. */
  const said: HistoryMessage[] = []
  const opens: ('open' | NotBegun | 'unknown')[] = []
  const told = new Map<string, Owed>()
  /** What the services were asked, and what the next one answers. */
  const lookedUp: Readonly<{ tool: string; action: string; seen: string; args: unknown }>[] = []
  const answers: (ServiceAnswer | Error)[] = []
  const bound = new Set<string>()
  let now = Date.parse('2027-01-01T01:00:00.000Z')
  let marks = 0
  let fallsAt: number | null = null
  let steps = 0
  let fell: (() => void) | null = null
  let calls = 0
  let broken: Readonly<{ at: number; how: Break }> | null = null
  /** The storage as it is at each call, with the one call that goes wrong. */
  const kept = (write: ImStore['write']): ImStore => {
    const names = Object.keys(store).filter(name => name !== 'tenant') as (keyof ImStore)[]
    const guarded = names.map(name => [
      name,
      async (...args: unknown[]) => {
        const held = store[name] as (...args: unknown[]) => unknown
        const does =
          name === 'write'
            ? (write as typeof held)
            : name === 'brief' && flags.brief
              ? async (_tenant: unknown, id: unknown) => ({
                  kind: 'read',
                  value: { ...BRIEF, id },
                })
              : held
        if ((calls += 1) !== broken?.at) return does(...args)
        if (name !== 'write') return { kind: 'unavailable' }
        if (broken.how === 'done, and not said') await does(...args)
        return { kind: broken.how === 'nothing done' ? 'rolled-back' : 'unknown' }
      },
    ])
    return Object.fromEntries(guarded) as ImStore
  }
  const flags = {
    hidesMarks: false,
    noHistory: false,
    brief: false,
    noAccount: false,
    collides: false,
    mayLeave: true,
    talksAway: false,
    /** The assistant is no more in any group. */
    isOut: false,
    identityAway: false,
  }
  const hooks = {
    waits: (): Promise<unknown> => Promise.resolve(),
    said: (): Promise<unknown> => Promise.resolve(),
    unread: (): Promise<unknown> => Promise.resolve(),
  }

  /** How many times in a row the platform does not find what is there. */
  let hidden = 0
  let onPosted = (): void => {}
  const provider: ImProvider = {
    about: {
      hearsUnaddressed: true,
      topics: true,
      history: true,
      startsTalks: true,
      buttons: false,
      speaksAs: 'assistant',
      maxChars: 200,
      carriesId: true,
    },
    form: { title: 'p', keys: [], steps: [] },
    check: () =>
      Promise.resolve({ kind: 'ready', self: { id: 'bot', name: 'bot', bot: 'b', team: null } }),
    connect: () => Promise.resolve({ cursor: () => null, close: () => Promise.resolve() }),
    async send({ id: mark, text, to }): Promise<SendAnswer> {
      const fault = faults.shift()
      if (fault === 'too-soon') return { kind: 'too-soon', afterMs: 3_000 }
      if (fault === 'refused') return { kind: 'refused', reason: 'not allowed', gone: false }
      if (fault === 'gone') return { kind: 'refused', reason: 'not there', gone: true }
      if (fault === 'post-lost') return { kind: 'unknown', reason: 'no answer' }
      const place = to.place?.id ?? `dm-${to.person ?? ''}`
      const id = `own-${String(posted.length + 1)}`
      const topic = to.place?.kind === 'group' ? (to.topic ?? id) : null
      posted.push({ id, mark, place, topic, text })
      onPosted()
      return fault === 'answer-lost'
        ? { kind: 'unknown', reason: 'no answer' }
        : { kind: 'sent', id, place, topic }
    },
    find({ id: mark, text, byText }) {
      if (flags.noHistory) return Promise.resolve({ kind: 'cannot' })
      if (hidden > 0) {
        hidden -= 1
        return Promise.resolve({ kind: 'not-there' })
      }
      const found = posted.findLast(each =>
        byText ? each.text === text : !flags.hidesMarks && each.mark === mark,
      )
      return Promise.resolve(
        found === undefined
          ? { kind: 'not-there' }
          : { kind: 'found', id: found.id, place: found.place, topic: found.topic },
      )
    },
    history: () =>
      flags.noHistory
        ? Promise.resolve({ kind: 'unavailable', reason: 'not now' })
        : Promise.resolve({ kind: 'read', messages: said, more: null }),
    people({ find }) {
      if (flags.isOut) return Promise.resolve({ kind: 'unavailable', reason: 'not there' })
      const id = 'id' in find ? find.id : ''
      const name = NAMES[id]
      if (id === GROUP.id)
        return Promise.resolve({ kind: 'read', people: [], groups: [{ ...GROUP, outside: false }] })
      if (id === SHARED.id)
        return Promise.resolve({ kind: 'read', people: [], groups: [{ ...SHARED, outside: true }] })
      const person = { id, name: name ?? '', title: null, outside: id === 'guest' }
      return Promise.resolve({
        kind: 'read',
        people: name === undefined ? [] : [person],
        groups: [],
      })
    },
  }

  /** One register in one process. What it does outside itself is a step, and the process can fall before or after each. */
  function starts(): Im {
    let isDead = false
    const step =
      <A extends unknown[], T>(does: (...args: A) => Promise<T>) =>
      async (...args: A): Promise<T> => {
        if (isDead) return never<T>()
        const at = (steps += 1)
        const falls = (): Promise<T> => {
          isDead = true
          fell?.()
          return never<T>()
        }
        if (fallsAt === 2 * at - 1) return falls()
        const answer = await does(...args)
        return fallsAt === 2 * at ? falls() : answer
      }
    const account = { account: 'a', platform: 'p', options: {}, keys: {}, person: '王宁' }
    const deps: Deps = {
      store: kept(step(store.write)),
      talks: {
        say: step(async (_tenant, { session, request, text, about }) => {
          if (flags.talksAway) return 'unknown'
          if (archived.has(session)) return 'gone'
          const isThere = rooms.has(session) || making.has(session)
          if (session.startsWith('room/') && !isThere) return 'gone'
          if (!inbox.has(request)) {
            inbox.set(request, { session, text, about })
            unread.add(request)
          }
          await hooks.said()
          return 'sent'
        }),
        async unread(_tenant, _session, requests) {
          const value = requests.some(request => unread.has(request))
          await hooks.unread()
          return { kind: 'read', value }
        },
        named: (_tenant, request) => `room/${request}`,
        open: step(async (_tenant, { request, title, shows }) => {
          const answer = opens.shift() ?? 'open'
          if (answer !== 'open' && answer !== 'unknown') return 'refused'
          rooms.set(`room/${request}`, { title, shows })
          return answer
        }),
        callsOff: step(async (_tenant, { session, unread: requests }) => {
          const round = rounds.get(session)
          if (flags.talksAway) return 'unknown'
          if (round === undefined) return 'settled'
          if (requests !== null && !requests.some(request => unread.has(request))) return 'settled'
          if (round === 'thinks') return 'going'
          calledOff.push(session)
          rounds.delete(session)
          return 'going'
        }),
        opensJob: step(async (_tenant, { request, title, shows, isApart }) => {
          const answer = opens.shift() ?? 'open'
          if (answer === 'open') making.set(`room/${request}`, { title, shows, isApart })
          return answer
        }),
        letsLand: step(async (_tenant, session) => {
          if (deaf.copies > 0) {
            deaf.copies -= 1
            return 'unknown'
          }
          landing.push(session)
          return 'let'
        }),
        rests: step(async (_tenant, session) => {
          looked.push(session)
          return archived.has(session) ? 'gone' : (busy.get(session) ?? 'rests')
        }),
        stands: (_tenant, session) =>
          Promise.resolve({ kind: 'read', value: archived.has(session) ? 'archived' : 'open' }),
      },
      accounts: {
        inUse: () =>
          Promise.resolve({
            kind: 'read',
            value: flags.noAccount
              ? []
              : flags.collides
                ? [account, { ...account, account: 'b' }]
                : [account],
          }),
      },
      providers: {
        of: () => ({ ...provider, send: step(provider.send) }),
        isOfDeployment: () => true,
      },
      services: {
        list: () => Promise.resolve({ kind: 'read', value: [] }),
        ask(_tenant, { tool, action, seen }, args) {
          lookedUp.push({ tool, action, seen, args })
          const answer = answers.shift() ?? { kind: 'answered', text: '{"busy":[]}' }
          return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
        },
      },
      person: {
        isThem: (_tenant, { platform, account: who }) =>
          Promise.resolve(
            flags.identityAway
              ? { kind: 'unavailable' }
              : { kind: 'read', value: bound.has(`${platform}/${who}`) },
          ),
        readsAs: (_tenant, _account, { text }) =>
          Promise.resolve({
            kind: 'read',
            value: text === CODE ? 'binding' : text.includes(CODE) ? 'spilt' : null,
          }),
        takes: step(async (_tenant, word, { who }) => {
          if (word === 'spilt') return { kind: 'read' as const, value: 'void now' }
          if (flags.identityAway) return { kind: 'unavailable' as const }
          bound.add(`${who.platform}/${who.account}`)
          return { kind: 'read' as const, value: 'bound' }
        }),
      },
      notices: {
        tell: step((_tenant: string, owed: Owed) => {
          told.set(owed.id, owed)
          return Promise.resolve('settled' as const)
        }),
      },
      changes: { changed: () => {} },
      mayLeave: () =>
        flags.mayLeave ? Promise.resolve() : Promise.reject(new Error('nothing may leave')),
      clock: {
        now: () => new Date(now).toISOString(),
        async wait(ms) {
          now += ms
          await hooks.waits()
        },
      },
      mark: () => `mark-${String((marks += 1))}`,
      wake: () => {},
      limits: { ...LIMITS, ...limits },
    }
    return createIm(deps)
  }

  const world = {
    store,
    posted,
    faults,
    flags,
    told,
    lookedUp,
    answers,
    bound,
    archived,
    rooms,
    rounds,
    calledOff,
    making,
    busy,
    landing,
    deaf,
    looked,
    said,
    opens,
    inbox,
    hooks,
    starts,
    hidesNext(times: number) {
      hidden = times
      return {
        shows() {
          hidden = 0
        },
      }
    },
    posts(does: () => void) {
      onPosted = does
    },
    now: () => new Date(now).toISOString(),
    passes(ms: number) {
      now += ms
    },
    steps: () => steps,
    calls: () => calls,
    /** The storage goes wrong at this call from now on, once; null: at none. */
    breaks(at: number | null, how: Break = 'nothing done') {
      calls = 0
      broken = at === null ? null : { at, how }
    },
    fallsAt(step: number | null) {
      steps = 0
      fallsAt = step
    },
    /** Runs until it is through or the process falls. */
    async runs<T>(work: () => Promise<T>): Promise<T | Fell> {
      const fall = new Promise<Fell>(resolve => {
        fell = () => resolve(new Fell())
      })
      return Promise.race([work(), fall])
    },
    /** Does what is due, as time goes on, until nothing is owed any more. */
    async settles(im: Im, ms = 600_000): Promise<void> {
      const end = now + ms
      while (now < end) {
        await im.reconcile(TENANT)
        now += 1_000
      }
    },
    /** The session reads what came in: from now on what it writes is written after that. */
    reads: () => unread.clear(),
    textsTo: (session: string) =>
      [...inbox.values()].filter(each => each.session === session).map(({ text }) => text),
  }
  return world
}
export type World = ReturnType<typeof createWorld>

let count = 0
export const heardOf = (world: World, text: string, more: Partial<Heard> = {}): Heard => ({
  id: `h-${String((count += 1))}`,
  kind: 'said',
  of: null,
  place: GROUP,
  topic: null,
  quotes: null,
  from: { id: 'li', name: '小李', kind: 'colleague' },
  addressed: 'no',
  text,
  files: [],
  at: world.now(),
  ...more,
})
const ON: HeardOn = {
  use: { account: 'a', platform: 'p', options: {}, keys: {}, person: '王宁' },
  self: 'bot',
  asPerson: false,
  boundAs: null,
  says: () => {},
}
export const hears = (im: Im, heard: Heard, more: Partial<HeardOn> = {}) =>
  im.hearing.taken(TENANT, { ...ON, ...more }, heard, null)
/** The colleague a private talk is with, and what they say in it. */
export const inPrivate = (id: string, name = id): Partial<Heard> => ({
  place: { id: `dm-${id}`, name, kind: 'private' },
  from: { id, name, kind: 'colleague' },
})
