import type { AnswerOf, Principal } from '@omne-harness/access-cordis-contract'
import {
  createBrowserContribution,
  type BrowserPeople,
  type BrowserRemembered,
  type KeptWrite,
  type KeptSite,
  type RememberedEntry,
  type Knowing,
  type Reach,
  type SessionScope,
} from '@omne-harness/browser-access'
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
  'show-tab': { tab: 't1' },
  'hide-tab': { tab: 't1' },
  'return-tab': { tab: 't1' },
  'read-tab-picture': { tab: 't1' },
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

/** The contribution over a browser that answers from a script: each operation takes the next answer given to it. */
export function world() {
  const principal = { principal: 'issued' } as unknown as Principal
  const state = {
    login: 'acting' as LoginAnswer,
    logins: [] as TenantId[],
    scope: { kind: 'scope', scope: 'scope-1' } as SessionScope | 'throws' | 'not-there',
    scoped: [] as { principal: Principal; session: string }[],
    present: 'yes' as Knowing | undefined,
    waits: 'no' as Knowing | 'throws',
    cards: [] as string[],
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
    tabs: [],
    show: [],
    hide: [],
    giveBack: [],
    picture: [],
    clearIdentity: [],
  }
  const next = <K extends keyof BrowserPeople>(op: K, args: Parameters<BrowserPeople[K]>) => {
    state.asked.push({ op, args } as Asked)
    const answer = script[op].shift()
    if (answer === undefined) throw new Error(`the browser was not told what ${op} answers`)
    return answer === THROWS ? Promise.reject(new Error(`${op} broke`)) : Promise.resolve(answer)
  }
  const people: BrowserPeople = {
    tabs: (...args) => next('tabs', args),
    show: (...args) => next('show', args),
    hide: (...args) => next('hide', args),
    giveBack: (...args) => next('giveBack', args),
    picture: (...args) => next('picture', args),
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
          },
    people: () => (state.reachable ? people : undefined),
    remembered: () => (state.kept ? remembered : undefined),
    surroundings: () =>
      state.present === undefined
        ? undefined
        : {
            present: () => state.present ?? 'unknown',
            async cardWaits(_principal, _tenant, token) {
              state.cards.push(token)
              if (state.waits === 'throws') throw new Error('the runtime cannot be asked')
              return state.waits
            },
          },
    changes: () =>
      state.feed
        ? {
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
  }
}

export const reach = <T>(value: T): Reach<T> => ({ kind: 'answered', value })
