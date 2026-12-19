import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { TabHold } from '@omne-harness/execution-environment-contract'
import { createBrowserInstance, DEFAULT_BROWSER_POLICY } from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

// The judge is docs/architecture/verification/browser-handoff: the card and the call that waits on it are a
// double here, as human intervention keeps them; the two rules the Browser tool keeps (take a tab held for a
// dead card back before using it; take the tab back before the call goes on) are played by the agent below.
type Card = 'none' | 'pending' | 'decided' | 'void'
type Call = 'idle' | 'waiting' | 'resumed' | 'ended'
type Agent = Readonly<{ reclaimOnUse: boolean; returnOnAnswer: boolean }>
const RULES: Agent = { reclaimOnUse: true, returnOnAnswer: true }

type Command =
  | { readonly do: 'act' | 'read' | 'find' | 'shot' }
  | { readonly do: 'handoff' }
  | { readonly do: 'show'; readonly present: 'yes' | 'no' | 'unknown'; readonly fails: boolean }
  | { readonly do: 'hide' }
  | { readonly do: 'closeWindow' }
  | { readonly do: 'giveBack' }
  | { readonly do: 'answer' }
  | { readonly do: 'consume' }
  | { readonly do: 'rearm' }
  | { readonly do: 'workEnds' }
  | { readonly do: 'nextWork' }
  | { readonly do: 'crash' }
  | { readonly do: 'release' }
  | { readonly do: 'reconcile' }
  | { readonly do: 'reopen' }

const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom(...(['act', 'read', 'find', 'shot'] as const)).map(d => ({ do: d })),
  },
  { weight: 4, arbitrary: fc.constant({ do: 'handoff' as const }) },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('show' as const),
      present: fc.constantFrom('yes' as const, 'no' as const, 'unknown' as const),
      fails: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.constant({ do: 'hide' as const }) },
  fc.constant({ do: 'closeWindow' as const }),
  { weight: 3, arbitrary: fc.constant({ do: 'giveBack' as const }) },
  { weight: 3, arbitrary: fc.constant({ do: 'answer' as const }) },
  { weight: 3, arbitrary: fc.constant({ do: 'consume' as const }) },
  { weight: 2, arbitrary: fc.constant({ do: 'rearm' as const }) },
  { weight: 2, arbitrary: fc.constant({ do: 'workEnds' as const }) },
  { weight: 2, arbitrary: fc.constant({ do: 'nextWork' as const }) },
  fc.constant({ do: 'crash' as const }),
  fc.constant({ do: 'release' as const }),
  fc.constant({ do: 'reconcile' as const }),
  { weight: 2, arbitrary: fc.constant({ do: 'reopen' as const }) },
)

async function world(agent: Agent) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-16T00:00:00.000Z',
    incarnation: 'handoff',
    secrets: NO_SECRETS,
  })
  let scopes = 0
  let scope = 'scope-0'
  let tab: string | undefined
  let token = 0
  const state = { card: 'none' as Card, call: 'idle' as Call, work: 'running', given: '' }
  const broken = new Set<string>()
  const cardLive = () =>
    state.work === 'running' &&
    state.call === 'waiting' &&
    (state.card === 'pending' || state.card === 'decided')

  const open = async () => {
    const opened = await instance.open(scope, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    tab = opened.kind === 'done' ? opened.value.tab : undefined
  }
  const holdOf = async (): Promise<TabHold | undefined> => {
    if (tab === undefined) return undefined
    const listed = await instance.tabs(scope, { close: null })
    return listed.kind === 'done' ? listed.value.find(each => each.tab === tab)?.hold : undefined
  }
  const takeBackIfDead = async () => {
    const hold = await holdOf()
    if (tab !== undefined && hold?.holder === 'person' && hold.why === 'card' && !cardLive())
      await instance.takeBack(scope, { tab, token: hold.token })
  }
  const use = async (what: 'act' | 'read' | 'find' | 'shot') => {
    if (tab === undefined || state.work !== 'running') return
    if (agent.reclaimOnUse) await takeBackIfDead()
    const before = await holdOf()
    const answer =
      what === 'act'
        ? await instance.act(scope, { tab, steps: [{ do: 'press', key: 'Tab' }] })
        : what === 'read'
          ? await instance.read(scope, { tab, what: 'text', scope: null, cursor: null })
          : what === 'find'
            ? await instance.find(scope, { tab, query: 'Save', role: null })
            : await instance.shot(scope, { tab, scope: null, longSide: 800 })
    if (answer.kind === 'done' && before?.holder === 'person') broken.add('NoActWhileHeld')
    if (
      answer.kind === 'rejected' &&
      answer.reason === 'conflict' &&
      before?.holder === 'person' &&
      before.why === 'card' &&
      !cardLive()
    )
      broken.add('NotBlockedByDeadCard')
  }

  const step = async (c: Command) => {
    switch (c.do) {
      case 'act':
      case 'read':
      case 'find':
      case 'shot':
        return use(c.do)
      case 'handoff': {
        if (tab === undefined || state.work !== 'running') return
        if (state.card !== 'none' || state.call !== 'idle') return
        await takeBackIfDead()
        state.given = `token-${String(++token)}`
        const given = await instance.give(scope, { tab, token: state.given })
        if (given.kind === 'done') Object.assign(state, { card: 'pending', call: 'waiting' })
        return
      }
      case 'show':
        if (tab === undefined) return
        fake.failShows(c.fails)
        await instance.show(tab, c.present)
        fake.failShows(false)
        return
      case 'hide':
        if (tab !== undefined) await instance.hide(tab)
        return
      case 'closeWindow':
        fake.personHides()
        return
      case 'giveBack': {
        if (tab === undefined) return
        const first = await instance.giveBack(tab, null)
        if (typeof first === 'object')
          await instance.giveBack(tab, {
            token: first.ask,
            waits: first.ask === state.given && cardLive() ? 'yes' : 'no',
          })
        return
      }
      case 'answer':
        if (state.card === 'pending' && state.work === 'running') state.card = 'decided'
        return
      case 'consume': {
        if (state.card !== 'decided' || state.call !== 'waiting' || tab === undefined) return
        if (agent.returnOnAnswer) await instance.takeBack(scope, { tab, token: state.given })
        state.call = 'resumed'
        const hold = await holdOf()
        if (hold?.holder === 'person' && hold.why === 'card') broken.add('ReturnedBeforeResume')
        return
      }
      case 'rearm':
        if (state.work === 'running' && state.call === 'resumed')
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
      case 'reconcile':
        if (tab === undefined && state.call === 'waiting' && state.card === 'decided')
          state.call = 'ended'
        return
      case 'reopen':
        if (tab === undefined && state.work === 'running' && state.call !== 'waiting') await open()
        return
    }
  }

  const judge = async () => {
    const hold = await holdOf()
    const shown = fake.windows()
    if (shown > 0 && !(hold?.holder === 'person' && hold.window === 'shown'))
      broken.add('WindowOnlyForPerson')
    if (hold?.holder === 'person' && (hold.window === 'shown') !== shown > 0)
      broken.add('the window the instance holds is the window the backend shows')
  }

  await open()
  return { step, judge, broken, fake }
}

async function run(agent: Agent, commands: readonly Command[]) {
  const w = await world(agent)
  for (const c of commands) {
    await w.step(c)
    await w.judge()
  }
  return w.broken
}

const RUNS = { numRuns: 300, seed: 2026_1216 }
const commands = fc.array(command, { minLength: 8, maxLength: 40, size: 'max' })
// A tab held for a card whose work ended is reachable at random but rare; half the runs start there.
const DEAD_CARD: readonly Command[] = [{ do: 'handoff' }, { do: 'workEnds' }, { do: 'nextWork' }]
const afterDeadCard = commands.map(list => [...DEAD_CARD, ...list])
const histories = fc.oneof(commands, afterDeadCard)

describe('the hold of a tab as the BrowserHandoff model says', () => {
  it('keeps the four safety properties under any order of the agent, the person and the card', async () => {
    await fc.assert(
      fc.asyncProperty(histories, async list => {
        expect([...(await run(RULES, list))]).toEqual([])
      }),
      RUNS,
    )
  })

  it('breaks NotBlockedByDeadCard when the agent does not take back a tab held for a dead card', async () => {
    const seen = new Set<string>()
    await fc.assert(
      fc.asyncProperty(afterDeadCard, async list => {
        for (const each of await run({ ...RULES, reclaimOnUse: false }, list)) seen.add(each)
      }),
      RUNS,
    )
    expect([...seen]).toEqual(['NotBlockedByDeadCard'])
  })

  it('breaks ReturnedBeforeResume when the call goes on without taking the tab back', async () => {
    const seen = new Set<string>()
    await fc.assert(
      fc.asyncProperty(histories, async list => {
        for (const each of await run({ ...RULES, returnOnAnswer: false }, list)) seen.add(each)
      }),
      RUNS,
    )
    expect(seen.has('ReturnedBeforeResume')).toBe(true)
    expect(seen.has('NoActWhileHeld') || seen.has('WindowOnlyForPerson')).toBe(false)
  })
})

describe('giving a tab to the person and taking it back', () => {
  async function opened() {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: fake.backend,
      lease: fake.lease,
      policy: DEFAULT_BROWSER_POLICY,
      clock: () => '2026-12-16T00:00:00.000Z',
      incarnation: 'handoff',
      secrets: NO_SECRETS,
    })
    const page = await instance.open('a', {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    if (page.kind !== 'done') throw new Error(JSON.stringify(page))
    const hold = async () => {
      const listed = await instance.tabs('a', { close: null })
      return listed.kind === 'done' ? listed.value[0]?.hold : undefined
    }
    return { fake, instance, tab: page.value.tab, hold }
  }

  it('refuses a take-back with another token and leaves the tab with the person', async () => {
    const { instance, tab, hold } = await opened()
    expect(await instance.give('a', { tab, token: 't1' })).toMatchObject({ kind: 'done' })
    expect(await instance.takeBack('a', { tab, token: 't0' })).toEqual({
      kind: 'rejected',
      reason: 'conflict',
      why: 'the tab is held for another hand-off',
    })
    expect(await hold()).toEqual({ holder: 'person', window: 'hidden', why: 'card', token: 't1' })
    expect(
      await instance.read('a', { tab, what: 'text', scope: null, cursor: null }),
    ).toMatchObject({
      kind: 'rejected',
      reason: 'conflict',
    })
  })

  it('gives the tab back to the agent with the token, and tells the next receipt the person used it', async () => {
    const { fake, instance, tab, hold } = await opened()
    await instance.give('a', { tab, token: 't1' })
    expect(await instance.show(tab, 'yes')).toBe('shown')
    expect(fake.windows()).toBe(1)
    const back = await instance.takeBack('a', { tab, token: 't1' })
    expect(back).toMatchObject({ kind: 'done', value: { events: [{ kind: 'person-used' }] } })
    expect(fake.windows()).toBe(0)
    expect(await hold()).toEqual({ holder: 'agent' })
  })

  it('turns the hold back when the window cannot be shown, and shows nothing to a person not there', async () => {
    const { fake, instance, tab, hold } = await opened()
    fake.failShows(true)
    expect(await instance.show(tab, 'yes')).toBe('failed')
    expect(await hold()).toEqual({ holder: 'agent' })
    fake.failShows(false)
    for (const present of ['no', 'unknown'] as const)
      expect(await instance.show(tab, present)).toBe('not-present')
    expect(await hold()).toEqual({ holder: 'agent' })
    expect(fake.windows()).toBe(0)
  })

  it('holds the tab for the person with the window hidden until the host answers, and turns it back when the host refuses', async () => {
    const { fake, instance, tab, hold } = await opened()
    const release = fake.holdShows()
    fake.failShows('refused')
    const showing = instance.show(tab, 'yes')
    await new Promise(resolve => setImmediate(resolve))
    expect(await hold()).toEqual({ holder: 'person', window: 'hidden', why: 'person', token: null })
    release()
    expect(await showing).toBe('failed')
    expect(await hold()).toEqual({ holder: 'agent' })
    expect(fake.windows()).toBe(0)
  })

  it('takes a window the person closed or minimized as hidden, and leaves the tab with them', async () => {
    const { fake, instance, tab, hold } = await opened()
    await instance.give('a', { tab, token: 't1' })
    expect(await instance.show(tab, 'yes')).toBe('shown')
    fake.personHides()
    expect(fake.windows()).toBe(0)
    expect(await hold()).toEqual({ holder: 'person', window: 'hidden', why: 'card', token: 't1' })
    expect(await instance.show(tab, 'yes')).toBe('shown')
    expect(await hold()).toEqual({ holder: 'person', window: 'shown', why: 'card', token: 't1' })
  })

  it('counts a window shown only once the host says so: a hide the person did before does not undo it', async () => {
    const { fake, instance, tab, hold } = await opened()
    expect(await instance.show(tab, 'yes')).toBe('shown')
    const release = fake.holdShows()
    const again = instance.show(tab, 'yes')
    await new Promise(resolve => setImmediate(resolve))
    fake.personHides()
    release()
    expect(await again).toBe('shown')
    expect(await hold()).toEqual({ holder: 'person', window: 'shown', why: 'person', token: null })
  })

  it('keeps a tab held for a waiting card when the person gives it back, and lets it go when the card waits no more', async () => {
    const { instance, tab, hold } = await opened()
    await instance.give('a', { tab, token: 't1' })
    expect(await instance.giveBack(tab, null)).toEqual({ ask: 't1' })
    for (const waits of ['yes', 'unknown'] as const)
      expect(await instance.giveBack(tab, { token: 't1', waits })).toBe('card-waits')
    expect(await hold()).toMatchObject({ holder: 'person', why: 'card' })
    expect(await instance.giveBack(tab, { token: 't1', waits: 'no' })).toBe('returned')
    expect(await hold()).toEqual({ holder: 'agent' })
  })

  it('keeps the reason of a tab the person took when the agent hands it off, and takes it back with that token', async () => {
    const { instance, tab, hold } = await opened()
    expect(await instance.show(tab, 'yes')).toBe('shown')
    expect(await hold()).toEqual({ holder: 'person', window: 'shown', why: 'person', token: null })
    expect(await instance.give('a', { tab, token: 't1' })).toMatchObject({ kind: 'done' })
    expect(await hold()).toEqual({ holder: 'person', window: 'shown', why: 'person', token: 't1' })
    expect(await instance.takeBack('a', { tab, token: 't1' })).toMatchObject({ kind: 'done' })
    expect(await hold()).toEqual({ holder: 'agent' })
  })

  it('judges the hold when an operation gets its turn, not when it queues', async () => {
    const { fake, instance, tab } = await opened()
    fake.performed()
    const go = fake.holdPerforms()
    const press = { tab, steps: [{ do: 'press', key: 'Tab' }] } as const
    const first = instance.act('a', press)
    const shown = instance.show(tab, 'yes')
    const second = instance.act('a', press)
    go()
    expect(await first).toMatchObject({ kind: 'done' })
    expect(await shown).toBe('shown')
    expect(await second).toEqual({
      kind: 'rejected',
      reason: 'conflict',
      why: 'the person has the tab',
    })
    expect(fake.performed()).toHaveLength(1)
  })

  it('answers not-found to the person for a tab that is not open, or whose scope was released', async () => {
    const { instance, tab } = await opened()
    expect(await instance.show('first.1.9', 'yes')).toBe('not-found')
    await instance.release('a')
    expect(await instance.show(tab, 'yes')).toBe('not-found')
    expect(await instance.hide(tab)).toBe('not-found')
    expect(await instance.giveBack(tab, null)).toBe('not-found')
    expect(await instance.picture(tab)).toBe('not-found')
  })
})
