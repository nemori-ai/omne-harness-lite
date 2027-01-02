import type { AccountInUse, DeskOn, Owed, Somebody } from '@omne-harness/im'
import type {
  AccountFault,
  Checked,
  Heard,
  ImProvider,
  LinkInput,
  Press,
  SendAnswer,
} from '@omne-harness/im-contract'
import { createImLocalApplication, type ImLocalOptions } from '../src/index.ts'
import { countedStorage } from './storage/storage.ts'

export const TENANT = 't'
export const ACCOUNT: AccountInUse = {
  account: 'slack',
  platform: 'slack',
  options: {},
  keys: { appToken: 'x', botToken: 'y' },
  person: '王宁',
}
const FORM = { title: 'Slack', keys: [], steps: [] }
/** Everything asked for so far has had its turn. */
export const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 60; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

/** A provider of the register with everything around it in hand: accounts, one platform, the clock and its timers. */
export function createWorld() {
  const storage = countedStorage()
  let now = Date.parse('2027-01-01T01:00:00.000Z')
  const timers = new Set<{ at: number; fire: () => void }>()
  const watchers = new Set<() => void>()
  const links = new Set<LinkInput>()
  const told: Owed[] = []
  const said: { session: string; text: string }[] = []
  const errors: unknown[] = []
  const shown = new Set<() => void>()
  const script = {
    accounts: [] as AccountInUse[],
    checked: { kind: 'ready', self: { id: 'bot', name: '助理', bot: 'b', team: null } } as Checked,
    connects: 'yes' as 'yes' | 'no',
    fault: null as AccountFault | null,
    /** What a check waits for before it answers. */
    checking: Promise.resolve() as Promise<unknown>,
    readable: true,
    placed: true,
    ofDeployment: true,
    bound: [] as Somebody[],
    desks: [] as DeskOn[],
    asked: [] as string[],
    presses: [] as Press[],
    checks: 0,
    inUse: 0,
    cursors: [] as (string | null)[],
    sends: [] as string[],
    answer: { kind: 'sent', id: 'm1', place: 'dm', topic: null } as SendAnswer,
  }
  const provider: ImProvider = {
    about: {
      hearsUnaddressed: true,
      topics: true,
      history: true,
      startsTalks: true,
      buttons: false,
      speaksAs: 'assistant',
      maxChars: 4_000,
      carriesId: true,
    },
    form: FORM,
    check() {
      script.checks += 1
      return script.checking.then(() => script.checked)
    },
    connect(on) {
      if (script.connects === 'no')
        return Promise.reject(
          Object.assign(new Error('no answer'), { fault: script.fault ?? undefined }),
        )
      script.cursors.push(on.cursor)
      links.add(on)
      return Promise.resolve({
        cursor: () => 'here',
        close() {
          links.delete(on)
          return Promise.resolve()
        },
      })
    },
    send({ text }) {
      script.sends.push(text)
      return Promise.resolve(script.answer)
    },
    find: () => Promise.resolve({ kind: 'not-there' }),
    people: () =>
      Promise.resolve({
        kind: 'read',
        people: [{ id: 'li', name: '小李', title: null, outside: false }],
        groups: [{ id: 'g', name: '华东', kind: 'group', outside: false }],
      }),
  }
  const state = Object.assign(script, { provider })
  const options: ImLocalOptions = {
    policy: {},
    sql: storage.sql,
    ports: {
      talks: {
        say(_tenant, { session, text }) {
          said.push({ session, text })
          return Promise.resolve('sent')
        },
        unread: () => Promise.resolve({ kind: 'read', value: false }),
        callsOff: () => Promise.resolve('settled'),
        named: (_tenant, request) => `room/${request}`,
        open: () => Promise.resolve('open'),
        opensJob: () => Promise.resolve('open'),
        letsLand: () => Promise.resolve('let'),
        rests: () => Promise.resolve('going'),
        stands: () => Promise.resolve({ kind: 'read', value: 'open' }),
      },
      providers: {
        of: () => (state.placed ? state.provider : undefined),
        isOfDeployment: () => state.ofDeployment,
      },
      services: {
        list: () => Promise.resolve({ kind: 'read', value: [] }),
        ask: () => Promise.resolve({ kind: 'away' }),
      },
      person: () => ({
        isThem: () => Promise.resolve({ kind: 'read', value: false }),
        readsAs: (_tenant, _account, { text }) =>
          Promise.resolve({ kind: 'read', value: text === 'ACDE3467' ? 'binding' : null }),
        takes(_tenant, _word, { who }) {
          state.bound.push(who)
          return Promise.resolve({ kind: 'read', value: '绑上了。' })
        },
        opens(_tenant, on) {
          state.desks.push(on)
          return async () => void state.desks.splice(state.desks.indexOf(on), 1)
        },
        asks: () => Promise.resolve({ kind: 'read', value: state.asked }),
        async pressed(_tenant, _on, press) {
          state.presses.push(press)
        },
      }),
      platforms: () => [{ platform: 'slack', form: FORM, hearsUnaddressed: true }],
      notices: {
        tell(_tenant, owed) {
          told.push(owed)
          return Promise.resolve('settled')
        },
      },
      changes: { changed: () => shown.forEach(look => look()) },
      mayLeave: () => Promise.resolve(),
      accounts: {
        any: () => state.accounts.length > 0,
        inUse() {
          state.inUse += 1
          return Promise.resolve(
            state.readable ? { kind: 'read', value: state.accounts } : { kind: 'unavailable' },
          )
        },
        watch(_tenant, changed) {
          watchers.add(changed)
          return () => void watchers.delete(changed)
        },
      },
    },
    clock: { now: () => new Date(now).toISOString(), wait: () => Promise.resolve() },
    timers: {
      after(ms, fire) {
        const timer = { at: now + ms, fire }
        timers.add(timer)
        return () => void timers.delete(timer)
      },
    },
    report: error => void errors.push(error),
  }
  return {
    options,
    storage,
    state,
    links,
    told,
    said,
    errors,
    shown,
    timers,
    watchers,
    starts: () => createImLocalApplication(options),
    async holds(accounts: readonly AccountInUse[] = []) {
      state.accounts = [...accounts]
      const application = createImLocalApplication(options)
      const lets = application.holds(TENANT)
      await settled()
      return { application, lets }
    },
    async changes(accounts: readonly AccountInUse[]) {
      state.accounts = [...accounts]
      for (const changed of watchers) changed()
      await settled()
    },
    /** Time goes on, and what is due on the way has its turn. */
    async passes(ms: number) {
      const end = now + ms
      for (;;) {
        const next = [...timers].filter(({ at }) => at <= end).toSorted((a, b) => a.at - b.at)[0]
        if (next === undefined) break
        timers.delete(next)
        now = Math.max(now, next.at)
        next.fire()
        await settled()
      }
      now = end
      await settled()
    },
    async hears(text: string, more: Partial<Heard> = {}) {
      const [link] = links
      const at = new Date(now).toISOString()
      await link?.taken(
        {
          id: `${text}/${at}`,
          kind: 'said',
          of: null,
          topic: null,
          quotes: null,
          addressed: 'no',
          place: { id: 'dm', name: '小李', kind: 'private' },
          from: { id: 'li', name: '小李', kind: 'colleague' },
          text,
          files: [],
          at,
          ...more,
        },
        `cursor of ${text}`,
      )
      await settled()
    },
    now: () => new Date(now).toISOString(),
  }
}
