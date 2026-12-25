import fc from 'fast-check'
import { expect, it } from 'vitest'
import { createBrowserInstance, type BrowserInstance, type Timers } from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  type FakeBrowserBackend,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

// The judge is docs/architecture/verification/browser-instance: after every step the fake backend is read
// back as the state of the model (live, lease, the scopes owning open pages, tripped, the rules seen broken)
// and its ten properties are checked on it. The refinement table is in the slice notes.
const SCOPES = ['a', 'b'] as const
const TAB_CAP = 3
const PATHS = ['/form', '/popup', '/twins', '/covered'] as const
type Scope = (typeof SCOPES)[number]
type Command =
  | { readonly do: 'open'; readonly scope: Scope; readonly path: string }
  | { readonly do: 'openTwo'; readonly scope: Scope }
  | { readonly do: 'openThenTrip'; readonly scope: Scope }
  | { readonly do: 'openThenIdle'; readonly scope: Scope }
  | { readonly do: 'find'; readonly scope: Scope; readonly tab: number }
  | { readonly do: 'act'; readonly scope: Scope; readonly tab: number; readonly ref: number }
  | { readonly do: 'actByName'; readonly scope: Scope; readonly tab: number }
  | { readonly do: 'close'; readonly scope: Scope; readonly tab: number }
  | { readonly do: 'release'; readonly scope: Scope }
  | { readonly do: 'replace' }
  | { readonly do: 'navigate'; readonly scope: Scope; readonly tab: number }
  | { readonly do: 'crash' }
  | { readonly do: 'trip' }
  | { readonly do: 'idle' }
  | { readonly do: 'lease'; readonly answer: 'held' | 'full' | 'unreachable' }

const scope = fc.constantFrom(...SCOPES)
const index = fc.nat({ max: 20 })
const command: fc.Arbitrary<Command> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constant('open' as const),
      scope,
      path: fc.constantFrom(...PATHS),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('openTwo' as const), scope }) },
  fc.record({ do: fc.constant('openThenTrip' as const), scope }),
  { weight: 3, arbitrary: fc.record({ do: fc.constant('openThenIdle' as const), scope }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('find' as const), scope, tab: index }) },
  {
    weight: 8,
    arbitrary: fc.record({ do: fc.constant('act' as const), scope, tab: index, ref: index }),
  },
  fc.record({ do: fc.constant('actByName' as const), scope, tab: index }),
  fc.record({ do: fc.constant('close' as const), scope, tab: index }),
  fc.record({ do: fc.constant('release' as const), scope }),
  fc.record({ do: fc.constant('replace' as const) }),
  fc.record({ do: fc.constant('navigate' as const), scope, tab: index }),
  fc.record({ do: fc.constant('crash' as const) }),
  { weight: 1, arbitrary: fc.record({ do: fc.constant('trip' as const) }) },
  fc.record({ do: fc.constant('idle' as const) }),
  fc.record({
    do: fc.constant('lease' as const),
    answer: fc.constantFrom('held' as const, 'full' as const, 'unreachable' as const),
  }),
)

function fakeTimers(): Timers & { fire(): void } {
  const due = new Set<() => void>()
  return {
    after(_ms, run) {
      due.add(run)
      return () => due.delete(run)
    },
    fire() {
      const now = [...due]
      due.clear()
      for (const run of now) run()
    },
  }
}
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

type World = {
  readonly fake: FakeBrowserBackend
  readonly instance: BrowserInstance
  readonly timers: ReturnType<typeof fakeTimers>
  readonly tabs: { readonly tab: string; readonly scope: Scope }[]
  readonly refs: { readonly ref: string; readonly tab: string }[]
  readonly released: Set<Scope>
  tripped: boolean
}
const stats = new Map<string, number>()
const count = (key: string) => stats.set(key, (stats.get(key) ?? 0) + 1)
function broken(property: string, ok: boolean, detail: unknown): void {
  if (!ok) throw new Error(`${property} is broken: ${JSON.stringify(detail)}`)
}

/** The scope a page of the browser belongs to, from the name of its identity. */
const scopeOf = (identity: string): string | undefined =>
  identity.startsWith('session:') ? identity.slice('session:'.length) : undefined

/** The ten properties of the model, on the state read back from the backend. */
function judge(world: World, caller: Scope | undefined, performed: readonly string[]): void {
  const seen = world.fake.observe()
  broken('OneProcess', seen.live <= 1 && !seen.bad.has('two-processes'), seen)
  broken('LeaseCovers', !seen.bad.has('no-lease') && (seen.live === 0 || seen.leaseHeld > 0), seen)
  broken('NothingLeft', seen.live > 0 || seen.leaseHeld === 0, seen)
  broken('TabsNeedProcess', seen.openPages.length === 0 || seen.live === 1, seen)
  broken(
    'ReleasedHasNoTabs',
    seen.openPages.every(owner => !world.released.has(scopeOf(owner) as Scope)),
    [...world.released, seen.openPages],
  )
  broken('CapHeld', seen.openPages.length <= TAB_CAP, seen.openPages)
  broken('BusyNeedsTab', !seen.bad.has('closed-page'), seen)
  broken(
    'Clean',
    !['stale', 'idle-cut', 'start-after-trip'].some(rule => seen.bad.has(rule)) &&
      performed.every(owner => scopeOf(owner) === caller),
    { bad: [...seen.bad], caller, performed },
  )
  broken('TrippedMeansNone', !world.tripped || seen.live === 0, seen)
  broken('Settles', seen.starting === 0, seen)
}

async function step(world: World, each: Command): Promise<Scope | undefined> {
  const { instance, fake } = world
  const tabAt = (n: number) => world.tabs[n % Math.max(1, world.tabs.length)]
  const keep = (scope: Scope, answer: Awaited<ReturnType<BrowserInstance['open']>>) => {
    count(`open:${answer.kind === 'rejected' ? answer.reason : answer.kind}`)
    if (answer.kind !== 'done') return
    world.tabs.push({ tab: answer.value.tab, scope })
    for (const item of answer.value.outline)
      world.refs.push({ ref: item.ref, tab: answer.value.tab })
  }
  const open = (scope: Scope, path = '/form') =>
    instance.open(scope, { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}${path}` } })
  switch (each.do) {
    case 'open':
      keep(each.scope, await open(each.scope, each.path))
      return each.scope
    case 'openTwo': {
      const both = await Promise.all([open(each.scope), open(each.scope)])
      for (const answer of both) keep(each.scope, answer)
      return each.scope
    }
    case 'openThenTrip': {
      const resume = fake.holdStarts()
      const pending = open(each.scope)
      await settle()
      fake.trip('window-shown')
      world.tripped = true
      resume()
      keep(each.scope, await pending)
      return each.scope
    }
    case 'openThenIdle': {
      const pending = open(each.scope)
      await Promise.resolve()
      fake.idleWindow(() => world.timers.fire())
      keep(each.scope, await pending)
      return each.scope
    }
    case 'find': {
      const known = tabAt(each.tab)
      if (known === undefined) return undefined
      const answer = await instance.find(each.scope, { tab: known.tab, query: 'e', role: null })
      count(`find:${answer.kind === 'rejected' ? answer.reason : answer.kind}`)
      if (answer.kind === 'done')
        for (const item of answer.value.items) world.refs.push({ ref: item.ref, tab: known.tab })
      return each.scope
    }
    case 'act': {
      const ref = world.refs[each.ref % Math.max(1, world.refs.length)]
      const known = tabAt(each.tab)
      const tab = ref?.tab ?? known?.tab
      if (tab === undefined) return undefined
      const on =
        ref === undefined
          ? { by: 'name' as const, role: 'button', name: 'Save' }
          : { by: 'ref' as const, ref: ref.ref }
      const answer = await instance.act(each.scope, { tab, steps: [{ do: 'click', on }] })
      count(
        `act:${answer.kind === 'rejected' ? answer.reason : answer.kind === 'done' ? (answer.value.outcomes[0]?.kind === 'refused' ? answer.value.outcomes[0].reason : 'done') : 'unknown'}`,
      )
      return each.scope
    }
    case 'actByName': {
      const known = tabAt(each.tab)
      if (known === undefined) return undefined
      await instance.act(each.scope, {
        tab: known.tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Name' },
            value: { kind: 'text', text: 'x' },
          },
        ],
      })
      return each.scope
    }
    case 'navigate': {
      const known = tabAt(each.tab)
      if (known === undefined) return undefined
      await instance.open(each.scope, { tab: known.tab, destination: { go: 'reload' } })
      return each.scope
    }
    case 'close': {
      const known = tabAt(each.tab)
      if (known === undefined) return undefined
      count(`close:${(await instance.tabs(each.scope, { close: known.tab })).kind}`)
      return each.scope
    }
    case 'release':
      world.released.add(each.scope)
      await instance.release(each.scope)
      return each.scope
    case 'replace':
      fake.replace()
      return undefined
    case 'crash':
      fake.crash()
      return undefined
    case 'trip':
      fake.trip('became-active')
      world.tripped = true
      return undefined
    case 'idle':
      fake.idleWindow(() => world.timers.fire())
      return undefined
    case 'lease':
      fake.nextLease(each.answer)
      return undefined
  }
}

it('keeps the ten properties of the model on any sequence of operations', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(command, { minLength: 1, maxLength: 30, size: 'max' }),
      async commands => {
        const fake = createFakeBrowserBackend()
        const timers = fakeTimers()
        const world: World = {
          fake,
          timers,
          instance: createBrowserInstance({
            tenantIdentity: NO_TENANT_IDENTITY,
            backend: fake.backend,
            lease: fake.lease,
            timers,
            clock: () => '2026-12-15T00:00:00.000Z',
            incarnation: 'model',
            secrets: NO_SECRETS,
            policy: {
              tabsPerTenant: TAB_CAP,
              queuePerTab: 2,
              idleStopMs: 1,
              tabIdleMs: 60000,
              waitMs: 1,
              outlineBytes: 2000,
              changeBytes: 600,
              readChars: 4000,
              readCharsMax: 64000,
              lapseRetryMs: 5_000,
            },
          }),
          tabs: [],
          refs: [],
          released: new Set(),
          tripped: false,
        }
        for (const each of commands) {
          const caller = await step(world, each)
          await settle()
          judge(world, caller, fake.performed())
          count(each.do)
        }
        await world.instance.stop()
        await settle()
        judge(world, undefined, fake.performed())
        broken(
          'NothingLeft',
          fake.observe().live === 0 && fake.observe().leaseHeld === 0,
          fake.observe(),
        )
      },
    ),
    { numRuns: Number(process.env['BROWSER_MODEL_RUNS'] ?? 300) },
  )
  for (const [key, value] of [...stats].sort()) console.log(`${key} ${String(value)}`)
  expect(stats.get('open:done') ?? 0).toBeGreaterThan(50)
  expect(stats.get('act:stale') ?? 0).toBeGreaterThan(0)
  expect(stats.get('find:notFound') ?? 0).toBeGreaterThan(0)
  expect(stats.get('open:capacity') ?? 0).toBeGreaterThan(0)
}, 120_000)
