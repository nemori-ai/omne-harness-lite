import type { AnswerOf, Principal } from '@omne-harness/access-cordis-contract'
import {
  createBrowserContribution,
  type BrowserPeople,
  type NoticeHeard,
  type NoticeOf,
  type BrowserRemembered,
  type KeptWrite,
  type KeptSite,
  type RememberedEntry,
  type ScopePlaces,
  type Reach,
  type SessionScope,
} from '@omne-harness/browser-access'
import type { TabSight, ViewRoom } from '@omne-harness/browser'
import { browserProtocol, type BrowserProtocol } from '@omne-harness/browser-protocol'
import { readJsonText, writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}

const tenantText = (account: string) =>
  JSON.stringify({ organization: 'org_00000000000000000000000000', account })
export const TENANT = tenantText('acc_00000000000000000000000000')
export const OTHER = tenantText('acc_00000000000000000000000001')
export const SESSION = 'a'.repeat(64)

export type Operations = BrowserProtocol['operations']
export type Name = keyof Operations
export const NAMES = Object.keys(browserProtocol.operations) as Name[]
export const SAMPLES: Record<Name, Record<string, unknown>> = {
  'list-tabs': { session: SESSION },
  'read-tab': { tab: 't1' },
  'open-tab': { session: SESSION, url: 'https://site.test/' },
  'close-tab': { tab: 't1' },
  'take-tab': { tab: 't1' },
  'lock-tab': { tab: 't1' },
  'unlock-tab': { tab: 't1' },
  'return-tab': { tab: 't1', did: 'done' },
  'use-tab': { tab: 't1', by: 'p', number: 1, inputs: [{ act: 'back' }] },
  'hand-file': { tab: 't1', ask: 1, file: 0, name: 'a', part: 0, bytes: 'aGk=' },
  'answer-tab': { tab: 't1', ask: 1 },
  'list-remembered': {},
  'list-sites': {},
  'replace-remembered': { site: 'https://site.test', name: 'password', value: 'new' },
  'delete-remembered': { site: 'https://site.test', name: 'password' },
  'clear-identity': {},
}

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

function bodyOf(name: Name, sample: unknown) {
  const read = browserProtocol.operations[name].body.read(tree(sample), limits)
  if (!read.ok) throw new Error(`${name} sample did not read`)
  return read.value as never
}

function wire<K extends Name>(name: K, answer: AnswerOf<Operations[K]>) {
  if (!('body' in answer)) return { outcome: answer.outcome }
  const codec = (browserProtocol.operations[name].outcomes as Record<string, unknown>)[
    answer.outcome
  ] as { write(value: unknown, limits: JsonLimits): { ok: boolean; value?: never } }
  const written = codec.write(answer.body, limits)
  if (!written.ok || written.value === undefined) throw new Error(`${answer.outcome} did not write`)
  return { outcome: answer.outcome, body: JSON.parse(writeJsonText(written.value)) as unknown }
}

type LoginAnswer = 'acting' | 'denied' | 'basis-unavailable' | 'throws'
/** An answer the browser gives by throwing. */
export const THROWS = Symbol('throws')
type Scripted = {
  [K in keyof BrowserPeople]: (Awaited<ReturnType<BrowserPeople[K]>> | typeof THROWS)[]
}
type Asked = {
  [K in keyof BrowserPeople]: { op: K; args: Parameters<BrowserPeople[K]> }
}[keyof BrowserPeople]

export type Places = Extract<ScopePlaces, { kind: 'placed' }>['of']

/** The contribution over a browser that answers from a script: each operation takes the next answer given to it. */
export function world() {
  const principal = { principal: 'issued' } as unknown as Principal
  const state = {
    login: 'acting' as LoginAnswer,
    logins: [] as TenantId[],
    scope: { kind: 'scope', scope: 'scope-1' } as SessionScope | 'throws' | 'not-there',
    scoped: [] as { principal: Principal; session: string }[],
    places: new Map([['scope-1', { session: SESSION }]]) as Places,
    placing: 'placed' as ScopePlaces['kind'] | 'throws',
    returnAfterMs: 60_000 as number | null | 'throws',
    heard: 'interrupted' as NoticeHeard | 'throws' | 'not-there',
    notices: [] as { name: string; scope: string; tab: string; of: NoticeOf }[],
    card: 'answered' as 'answered' | 'gone' | 'waits' | 'unknown' | 'throws' | 'not-there',
    cards: [] as { token: string; did: string }[],
    sights: undefined as readonly TabSight[] | undefined,
    watched: [] as { tenant: TenantId; tab: string; room: ViewRoom }[],
    let: 0,
    reachable: true,
    asked: [] as Asked[],
    listeners: [] as { tenant: TenantId; changed(): void; closed(): void }[],
    feed: true,
    kept: true,
    entries: [] as readonly RememberedEntry[] | 'unavailable' | 'throws',
    sites: [] as readonly KeptSite[] | 'unavailable' | 'throws',
    writes: [] as (KeptWrite | 'throws')[],
    written: [] as unknown[][],
  }
  const script: Scripted = {
    list: [],
    open: [],
    take: [],
    lock: [],
    close: [],
    unlock: [],
    giveBack: [],
    replied: [],
    heard: [],
    use: [],
    handFile: [],
    answer: [],
    clearIdentity: [],
  }
  const next = <K extends keyof BrowserPeople>(op: K, args: Parameters<BrowserPeople[K]>) => {
    state.asked.push({ op, args } as Asked)
    const answer = script[op].shift()
    if (answer === undefined) throw new Error(`the browser was not told what ${op} answers`)
    return answer === THROWS ? Promise.reject(new Error(`${op} broke`)) : Promise.resolve(answer)
  }
  const people: BrowserPeople = {
    list: (...args) => next('list', args),
    open: (...args) => next('open', args),
    take: (...args) => next('take', args),
    lock: (...args) => next('lock', args),
    close: (...args) => next('close', args),
    unlock: (...args) => next('unlock', args),
    giveBack: (...args) => next('giveBack', args),
    replied: (...args) => next('replied', args),
    heard: (...args) => next('heard', args),
    use: (...args) => next('use', args),
    handFile: (...args) => next('handFile', args),
    answer: (...args) => next('answer', args),
    clearIdentity: (...args) => next('clearIdentity', args),
  }
  const writeNext = (args: unknown[]) => {
    state.written.push(args)
    const answer = state.writes.shift()
    if (answer === undefined) throw new Error('the custody was not told what a write answers')
    return answer === 'throws'
      ? Promise.reject(new Error('the custody broke'))
      : Promise.resolve(answer)
  }
  const remembered: BrowserRemembered = {
    async list() {
      if (state.entries === 'throws') throw new Error('the custody broke')
      return state.entries
    },
    async sites() {
      if (state.sites === 'throws') throw new Error('the custody broke')
      return state.sites
    },
    replace: (...args) => writeNext(args),
    remove: (...args) => writeNext(args),
  }
  const contribution = createBrowserContribution({
    principals: {
      async actingFor(_login, tenant) {
        state.logins.push(tenant)
        if (state.login === 'throws') throw new Error('identity is down')
        return state.login === 'acting' ? { ok: principal } : { refused: state.login }
      },
    },
    scopes: () =>
      state.scope === 'not-there'
        ? undefined
        : {
            async scopeOf(issued, _tenant, session) {
              state.scoped.push({ principal: issued, session })
              const { scope } = state
              if (typeof scope === 'string') throw new Error('the session cannot be read')
              return scope
            },
            async openerOf(_tenant, scope) {
              if (state.placing === 'throws') throw new Error('the sessions cannot be read')
              const place = state.places.get(scope)
              return typeof place === 'object' ? place.session : undefined
            },
            async placesOf(issued, _tenant, session, scopes) {
              state.scoped.push({ principal: issued, session })
              if (state.placing === 'throws') throw new Error('the sessions cannot be read')
              if (state.placing !== 'placed') return { kind: state.placing }
              return {
                kind: 'placed',
                of: new Map([...state.places].filter(([scope]) => scopes.includes(scope))),
              }
            },
          },
    people: () => (state.reachable ? people : undefined),
    remembered: () => (state.kept ? remembered : undefined),
    settings: () => ({
      async of() {
        if (state.returnAfterMs === 'throws') throw new Error('the settings cannot be read')
        return { identity: 'tenant', returnAfterMs: state.returnAfterMs }
      },
    }),
    notices: () =>
      state.heard === 'not-there'
        ? undefined
        : {
            async tell(_tenant, notice) {
              state.notices.push(notice)
              const { heard } = state
              if (heard === 'throws' || heard === 'not-there') throw new Error('nobody to tell')
              return heard
            },
          },
    cards: () =>
      state.card === 'not-there'
        ? undefined
        : {
            async answer(_login, _tenant, token, did) {
              state.cards.push({ token, did })
              const { card } = state
              if (card === 'throws' || card === 'not-there') throw new Error('the card broke')
              return card
            },
          },
    sights: () =>
      state.feed
        ? {
            watch(tenant, tab, room, signal) {
              const { sights } = state
              if (sights === undefined) return undefined
              state.watched.push({ tenant, tab, room })
              return (async function* (): AsyncGenerator<TabSight, 'closed'> {
                try {
                  yield* sights
                  await new Promise<void>(resolve => {
                    if (signal.aborted) return resolve()
                    signal.addEventListener('abort', () => resolve(), { once: true })
                  })
                  return 'closed'
                } finally {
                  state.let += 1
                }
              })()
            },
            subscribe(tenant, listener) {
              const mine = { tenant, ...listener }
              state.listeners.push(mine)
              return () => {
                state.listeners = state.listeners.filter(each => each !== mine)
              }
            },
          }
        : undefined,
  })
  const controller = new AbortController()
  const call = { principal: { login: 'l' }, messageId: 'm-1', signal: controller.signal }
  return {
    state,
    principal,
    contribution,
    controller,
    /** The next answers of one operation of the browser. */
    answers<K extends keyof BrowserPeople>(op: K, ...given: Scripted[K]) {
      script[op].push(...(given as never[]))
    },
    async call(name: Name, sample: Record<string, unknown>) {
      const handler = contribution.operations[name] as (
        call: never,
        body: never,
      ) => Promise<AnswerOf<Operations[Name]>>
      const answer = await handler(call as never, bodyOf(name, { tenant: TENANT, ...sample }))
      return wire(name, answer)
    },
    observe(tenant = TENANT) {
      const open = browserProtocol.observations['observe-browser'].open.read(
        tree({ tenant }),
        limits,
      )
      if (!open.ok) throw new Error('the opening value did not read')
      return contribution.observations['observe-browser'](
        { ...call, revision: 1 } as never,
        open.value,
      )
    },
    watch(open: Record<string, unknown> = {}) {
      const room = { tab: 't1', width: 900, height: 600, pixels: 1800 }
      const contract = browserProtocol.observations['observe-tab']
      const opened = contract.open.read(tree({ tenant: TENANT, ...room, ...open }), limits)
      if (!opened.ok) throw new Error('the opening value did not read')
      return contribution.observations['observe-tab'](
        { ...call, revision: 1 } as never,
        opened.value,
      )
    },
  }
}

/** A frame as it is on the wire. */
export function frameWire(frame: unknown): unknown {
  const written = browserProtocol.observations['observe-tab'].frame.write(frame as never, limits)
  if (!written.ok) throw new Error('the frame did not write')
  return JSON.parse(writeJsonText(written.value))
}

export const reach = <T>(value: T): Reach<T> => ({ kind: 'answered', value })
