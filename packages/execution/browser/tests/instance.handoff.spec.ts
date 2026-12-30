import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { barredHold, type BrowserStep, type TabHold } from '@omne-harness/browser-contract'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type ScopeKey,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

// The judge is docs/architecture/verification/browser-handoff: the card and the call that waits on it are a
// double here, as human intervention keeps them; the two rules the Browser tool keeps (take a tab held for a
// dead card back before using it; take the tab back before the call goes on) are played by the agent below.
type Card = 'none' | 'pending' | 'back' | 'cannot' | 'void'
type Call = 'idle' | 'waiting' | 'resumed' | 'closed' | 'ended'
type Rules = Readonly<{ reclaimOnUse: boolean; returnOnAnswer: boolean; gate: 'command' | 'act' }>
const RULES: Rules = { reclaimOnUse: true, returnOnAnswer: true, gate: 'command' }
const MINUTE = 60_000

type Command =
  | { readonly do: 'act'; readonly steps: number }
  | {
      readonly do: 'read' | 'handoff' | 'land' | 'take' | 'lock' | 'unlock' | 'giveBack' | 'cannot'
    }
  | { readonly do: 'consume' | 'rearm' | 'workEnds' | 'nextWork' | 'crash' | 'release' | 'reopen' }
  | { readonly do: 'wait' }

const only = <T extends string>(...names: T[]) => fc.constantFrom(...names.map(d => ({ do: d })))
const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 7,
    arbitrary: fc.record({
      do: fc.constant('act' as const),
      steps: fc.integer({ min: 1, max: 6 }),
    }),
  },
  { weight: 6, arbitrary: only('land') },
  { weight: 5, arbitrary: only('take', 'lock') },
  { weight: 5, arbitrary: only('unlock', 'giveBack', 'cannot', 'consume') },
  { weight: 4, arbitrary: only('handoff', 'rearm') },
  { weight: 2, arbitrary: only('read', 'wait', 'workEnds', 'nextWork') },
  { weight: 1, arbitrary: only('crash', 'release', 'reopen') },
)

/** The backend with every command of the agent held until it is let land; `gate: 'act'` asks the gate once an act only. */
function heldBackend(rules: Rules) {
  const fake = createFakeBrowserBackend()
  const flying: (() => void)[] = []
  let landings = 0
  const sent = new Set<Promise<unknown>>()
  const send = async () => {
    const landed = new Promise<void>(resolve => flying.push(resolve)).then(() => {
      landings += 1
      sent.delete(landed)
    })
    sent.add(landed)
    await landed
  }
  const backend: BrowserBackend = {
    async start(input) {
      const driver = await fake.backend.start(input)
      if ('unavailable' in driver) return driver
      return new Proxy(driver, {
        get(target, prop) {
          if (prop !== 'open') {
            const value = Reflect.get(target, prop, target)
            return typeof value === 'function' ? value.bind(target) : value
          }
          return async (identity: ScopeKey, gate: () => boolean) => {
            const always = rules.gate === 'act' ? () => true : gate
            const page = await target.open(identity, always)
            return new Proxy(page, {
              get(from, name) {
                // Each action is two commands, as a click is an aim and a press.
                if (name === 'perform')
                  return async () => {
                    if (!always()) return { kind: 'stopped' }
                    await send()
                    await new Promise(resolve => setTimeout(resolve, 0))
                    if (!always()) return { kind: 'unknown' }
                    await send()
                    return { kind: 'done' }
                  }
                if (name === 'still')
                  return async () => {
                    while (sent.size > 0) await Promise.all(sent)
                  }
                const value = Reflect.get(from, name, from)
                return typeof value === 'function' ? value.bind(from) : value
              },
            })
          }
        },
      })
    },
  }
  return { fake, backend, flying, landings: () => landings }
}

async function world(rules: Rules) {
  const { fake, backend, flying, landings } = heldBackend(rules)
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-23T00:00:00.000Z',
    incarnation: 'handoff',
    secrets: NO_SECRETS,
  })
  let scopes = 0
  let scope = 'scope-0'
  let tab: string | undefined
  let tokens = 0
  /** Landings when "stopped" was said; undefined while the agent may have the tab. */
  let stoppedAt: number | undefined
  let personLock = false
  const state = { card: 'none' as Card, call: 'idle' as Call, work: 'running', token: '' }
  const broken = new Set<string>()
  const cardLive = () =>
    state.work === 'running' &&
    state.call === 'waiting' &&
    (state.card === 'pending' || state.card === 'back' || state.card === 'cannot')
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(0)
  }
  instance.person.onLapse(async ({ token }) => {
    if (token === null) return true
    if (token !== state.token || state.card !== 'pending') return false
    if (personLock) broken.add('LockOutlastsTime')
    Object.assign(state, { card: 'void', call: 'closed' })
    return true
  })

  const open = async () => {
    const opened = await instance.open(scope, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    tab = opened.kind === 'done' ? opened.value.tab : undefined
    stoppedAt = undefined
    personLock = false
  }
  const hold = async (): Promise<TabHold | undefined> =>
    (await instance.list()).find(each => each.tab === tab)?.hold
  const reclaim = async () => {
    const now = await hold()
    if (tab === undefined || now?.holder !== 'person' || now.why !== 'card' || cardLive()) return
    await instance.takeBack(scope, { tab, token: now.token, answered: false })
  }
  const stopped = (acting: Promise<unknown>) =>
    void acting.then(() => {
      stoppedAt = landings()
    })
  const use = async (steps: number | null) => {
    if (tab === undefined || state.work !== 'running' || state.call === 'waiting') return
    if (rules.reclaimOnUse) await reclaim()
    const before = await hold()
    const press: BrowserStep = { do: 'press', key: 'Tab' }
    const asked =
      steps === null
        ? instance.read(scope, { tab, what: 'text', scope: null, cursor: null })
        : instance.act(scope, { tab, steps: Array.from({ length: steps }, () => press) })
    void asked.then(answer => {
      const refused = answer.kind === 'rejected' && answer.reason === 'conflict'
      if (refused && before?.holder === 'person' && before.why === 'card' && !before.locked)
        broken.add('NotBlockedByDeadCard')
    })
  }

  const step = async (c: Command) => {
    const at = tab
    switch (c.do) {
      case 'act':
        return use(c.steps)
      case 'read':
        return use(null)
      case 'land':
        flying.shift()?.()
        return
      case 'take':
        if (at === undefined || (await hold()) === undefined) return
        personLock = false
        return stopped(instance.person.take(at, MINUTE))
      case 'lock':
        if (at === undefined || (await hold()) === undefined) return
        personLock = true
        return stopped(instance.person.lock(at))
      case 'unlock':
        if (at === undefined) return
        personLock = false
        instance.person.unlock(at)
        return
      case 'giveBack': {
        if (at === undefined) return
        personLock = false
        const back = instance.person.giveBack(at, 'done')
        if (typeof back !== 'object' || back.reply === null) return
        const { token } = back.reply
        const waits = token === state.token && state.card === 'pending' && state.work === 'running'
        if (waits) state.card = 'back'
        instance.person.replied(at, token, waits)
        return
      }
      case 'cannot':
        if (state.card === 'pending' && state.work === 'running') state.card = 'cannot'
        return
      case 'handoff': {
        if (at === undefined || state.work !== 'running') return
        if (state.card !== 'none' || state.call !== 'idle' || flying.length > 0) return
        await reclaim()
        state.token = `token-${String(++tokens)}`
        const given = await instance.give(scope, {
          tab: at,
          token: state.token,
          returnAfterMs: MINUTE,
        })
        if (given.kind === 'done') Object.assign(state, { card: 'pending', call: 'waiting' })
        return
      }
      case 'consume': {
        if ((state.card !== 'back' && state.card !== 'cannot') || state.call !== 'waiting') return
        if (rules.returnOnAnswer && at !== undefined)
          await instance.takeBack(scope, { tab: at, token: state.token, answered: true })
        state.call = 'resumed'
        const now = await hold()
        if (now?.holder === 'person' && now.token === state.token)
          broken.add('ReturnedBeforeResume')
        return
      }
      case 'rearm':
        if (state.work === 'running' && (state.call === 'resumed' || state.call === 'closed'))
          Object.assign(state, { card: 'none', call: 'idle' })
        return
      case 'workEnds':
        if (state.work !== 'running') return
        state.work = 'ended'
        if (state.card === 'pending') state.card = 'void'
        if (state.call === 'waiting') state.call = 'ended'
        return
      case 'nextWork':
        if (state.work === 'ended')
          Object.assign(state, { work: 'running', card: 'none', call: 'idle' })
        return
      case 'crash':
        fake.crash()
        tab = undefined
        return
      case 'release':
        await instance.release(scope)
        scope = `scope-${String(++scopes)}`
        tab = undefined
        return
      case 'reopen':
        if (tab === undefined && state.work === 'running' && state.call !== 'waiting') await open()
        return
      case 'wait':
        await vi.advanceTimersByTimeAsync(MINUTE)
        return
    }
  }

  const judge = async () => {
    await settle()
    const now = tab === undefined ? undefined : await hold()
    if (now !== undefined && !barredHold(now)) {
      stoppedAt = undefined
      if (personLock) broken.add('OnlyPersonUnlocks')
    }
    if (now !== undefined && stoppedAt !== undefined && landings() > stoppedAt)
      broken.add('NothingAfterStop')
    if (now === undefined) {
      stoppedAt = undefined
      personLock = false
    }
  }

  await open()
  return { step, judge, broken }
}

async function run(rules: Rules, commands: readonly Command[]) {
  const w = await world(rules)
  for (const c of commands) {
    await w.step(c)
    await w.judge()
  }
  return w.broken
}

const RUNS = { numRuns: 250, seed: 2026_1223 }
const histories = fc.array(command, { minLength: 8, maxLength: 36, size: 'max' })
const cutActs = histories.map((list): Command[] => [
  { do: 'act', steps: 5 },
  { do: 'land' },
  { do: 'take' },
  { do: 'land' },
  { do: 'land' },
  ...list,
])
const deadCards = histories.map((list): Command[] => [
  { do: 'handoff' },
  { do: 'workEnds' },
  { do: 'nextWork' },
  ...list,
])

async function brokenBy(rules: Partial<Rules>, from: fc.Arbitrary<Command[]>) {
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(from, async list => {
      for (const each of await run({ ...RULES, ...rules }, list)) seen.add(each)
    }),
    { ...RUNS, numRuns: 60 },
  )
  return seen
}

describe(
  'the hold and the lock of a tab as the BrowserHandoff model says',
  { timeout: 60_000 },
  () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('keeps the safety properties under any order of the agent, the person, the card and the time', async () => {
      await fc.assert(
        fc.asyncProperty(fc.oneof(histories, cutActs, deadCards), async list => {
          expect([...(await run(RULES, list))]).toEqual([])
        }),
        RUNS,
      )
    })

    it('breaks NothingAfterStop when the gate is asked once an act instead of once a command', async () => {
      expect(await brokenBy({ gate: 'act' }, cutActs)).toContain('NothingAfterStop')
    })

    it('breaks NotBlockedByDeadCard when the agent does not take back a tab held for a dead card', async () => {
      expect(await brokenBy({ reclaimOnUse: false }, deadCards)).toContain('NotBlockedByDeadCard')
    })

    it('breaks ReturnedBeforeResume when the call goes on without taking the tab back', async () => {
      expect(await brokenBy({ returnOnAnswer: false }, histories)).toContain('ReturnedBeforeResume')
    })
  },
)
