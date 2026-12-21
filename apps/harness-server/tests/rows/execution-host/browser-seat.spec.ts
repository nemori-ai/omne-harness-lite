import { Context } from '@deepseek-ai/cordis'
import type {
  BrowserBackend,
  BrowserDriver,
  BrowserPolicy,
  DriverAction,
  DriverPage,
} from '@omne-harness/browser'
import { createFakeBrowserBackend, FAKE_SITE_ORIGIN } from '@omne-harness/browser/testing'
import { originRef } from '@omne-harness/execution-environment-contract'
import { type BrowserFacility } from '@omne-harness/browser-contract'
import {
  browserTabWhere,
  createBrowserFacility,
  personBrowser,
  releaseBrowserScope,
  type HostBrowser,
} from '@omne-harness/browser-host-local'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { encodeFormSecretRef, FormSecretRefSchema } from '@omne-harness/human-intervention'
import type { SessionId } from '@omne-harness/session-contract'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import { secretReference } from '@omne-harness/tool-contract'
import { afterEach, describe, expect, it } from 'vitest'
import { createLocality, LocalityService, type BodyPeers } from '../../../src/locality/index.ts'
import { PROCESSES_TOPIC } from '../../../src/rows/browser/browser-processes.ts'
import {
  hostBrowserOffer,
  hostBrowserSeat,
  offerBrowser,
  offerNoBrowser,
} from '../../../src/rows/browser/browser.ts'
import { browserLiveValue } from '../../../src/rows/browser/live-block.ts'
import { FORM_SECRET_KEEPER } from '../../../src/rows/tool-hitl/bridge.ts'
import { toolHitlHolder } from '../../../src/rows/tool-hitl/holder.ts'

function tenantOf(account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}

const A = tenantOf('acc_0123456789abcdefghjkmnpqrs')
const B = tenantOf('acc_1agv4vfym4e07zx6k6nt7md0nr')
const textOf = (tenant: TenantId) => {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('tenant fixture did not encode')
  return text.value
}

type Worker = {
  readonly id: string
  up: boolean
  /** It takes asks in and never answers them. */
  silent: boolean
  /** The topics of the asks it was sent, answered or not. */
  readonly heard: string[]
  /** It answers asks while the ledger still names it, as one that no longer holds the tenant does. */
  disowned: boolean
  readonly handlers: Map<string, (asking: unknown) => Promise<unknown>>
  readonly fake: ReturnType<typeof createFakeBrowserBackend>
  readonly root: Context
  host: HostBrowser
  died: () => void
  readonly death: Promise<void>
}

const GONE = Symbol('gone')
const roots: Context[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await root.fiber.dispose()
})

/** Workers that share one ledger of who holds which unit, each with its own fake browser backend. */
async function cluster(
  ids: readonly string[] = ['worker-1', 'worker-2'],
  deadlineMs = 2_000,
  wrap: (backend: BrowserBackend) => BrowserBackend = backend => backend,
  processes = 4,
  policy?: Partial<BrowserPolicy>,
) {
  const holders = new Map<string, string>()
  const ledger = { down: false }
  const workers = new Map<string, Worker>()
  const unitOf = (domain: { scope: { kind: string; tenant?: string } }) =>
    domain.scope.kind === 'system' ? 'system' : (domain.scope.tenant ?? '')
  for (const id of ids) {
    let died: () => void = () => undefined
    const death = new Promise<void>(resolve => (died = resolve))
    const worker: Worker = {
      id,
      up: true,
      silent: false,
      heard: [],
      disowned: false,
      handlers: new Map(),
      fake: createFakeBrowserBackend(),
      root: new Context(),
      host: undefined as unknown as HostBrowser,
      died,
      death,
    }
    const claim = (unit: string): boolean => {
      if (!worker.up || worker.disowned) return false
      if (!holders.has(unit)) holders.set(unit, id)
      return holders.get(unit) === id
    }
    const peers: BodyPeers = {
      self: id,
      answer(topic, by) {
        worker.handlers.set(topic, by)
        return () => void worker.handlers.delete(topic)
      },
      async ask(owner, topic, asking): Promise<AskAnswer> {
        if (!worker.up) return new Promise(() => undefined)
        const target = workers.get(owner)
        if (target === undefined || !target.up)
          return { kind: 'unknown', diagnostic: 'unit_holder_unreachable' }
        target.heard.push(topic)
        if (target.silent) return new Promise(() => undefined)
        const by = target.handlers.get(topic)
        if (by === undefined) return { kind: 'failed', diagnostic: 'no such ask' }
        const told = await Promise.race([
          by(structuredClone(asking)),
          target.death.then(() => GONE),
        ])
        if (told === GONE || !target.up) return { kind: 'unknown', diagnostic: 'unit_holder_gone' }
        return { kind: 'answered', answer: structuredClone(told) }
      },
      async holderOf(domain) {
        if (ledger.down) return undefined
        const owner = holders.get(unitOf(domain))
        return owner === undefined ? null : { owner, live: workers.get(owner)?.up === true }
      },
    }
    const runtime = createLocality({
      jobs: { contribute: () => () => undefined },
      unit: async tenant => claim(tenant),
      system: async () => claim('system'),
      tenants: async () => [],
      stand: async () => ({
        kind: 'opened' as const,
        epoch: 1,
        committed: { generation: 1, seq: 0 },
        lastByOthers: 0,
      }),
      notices: { subscribe: () => () => undefined },
      peers: () => peers,
      after: () => () => undefined,
    })
    roots.push(worker.root)
    await worker.root.plugin({
      name: 'units',
      apply: child => void new LocalityService(child, runtime),
    })
    await worker.root.plugin({
      name: 'browser',
      apply: child => {
        worker.host = offerBrowser(child, {
          parts: { backend: wrap(worker.fake.backend), prerequisites: async () => 'satisfied' },
          processes,
          ...(policy === undefined ? {} : { policy }),
          clock: () => '2026-12-15T00:00:00.000Z',
          deadlineMs,
        })
      },
    })
    workers.set(id, worker)
  }
  const at = (id: string): Worker => {
    const worker = workers.get(id)
    if (worker === undefined) throw new Error(`no ${id}`)
    return worker
  }
  /** The worker is killed: its asks go unanswered, its locks are let go, and its browsers go with it. */
  const kill = async (id: string) => {
    const worker = at(id)
    worker.up = false
    worker.died()
    for (const [unit, owner] of holders) if (owner === id) holders.delete(unit)
    await worker.root.fiber.dispose()
  }
  const facility = (id: string, tenant: TenantId, scope: string): BrowserFacility<unknown> =>
    createBrowserFacility(at(id).host.seat, tenant, scope)
  return { at, kill, facility, holders, ledger }
}

/** Actions on pages wait at a gate the test opens, and tell when the first one got there. */
function gated() {
  let reach: () => void = () => undefined
  let open: () => void = () => undefined
  const reached = new Promise<void>(resolve => (reach = resolve))
  const gate = new Promise<void>(resolve => (open = resolve))
  const delegate = <T extends object>(target: T, own: Partial<T>): T =>
    new Proxy(target, {
      get(of, key) {
        if (key in own) return own[key as keyof T]
        const value = Reflect.get(of, key) as unknown
        return typeof value === 'function' ? value.bind(of) : value
      },
    })
  const page = (inner: DriverPage): DriverPage =>
    delegate(inner, {
      perform: async (action: DriverAction) => {
        reach()
        await gate
        return inner.perform(action)
      },
    })
  const wrap = (backend: BrowserBackend): BrowserBackend => ({
    async start(input) {
      const driver = await backend.start(input)
      if (!('open' in driver)) return driver
      return delegate<BrowserDriver>(driver, {
        open: async identity => page(await driver.open(identity)),
      })
    },
  })
  return { wrap, reached, open }
}

let sequence = 0
const request = () => ({
  requestId: `request-${String(++sequence)}`,
  access: { principal: 'someone', tenant: A },
  origin: originRef('call-browser'),
  binding: { kind: 'host_machine' } as const,
})

async function opened(facility: BrowserFacility<unknown>, path = '/form') {
  const answer = await facility.open({
    ...request(),
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
  })
  if (answer.kind !== 'done') throw new Error(`open answered ${JSON.stringify(answer)}`)
  return answer.value
}

const readTab = (facility: BrowserFacility<unknown>, tab: string) =>
  facility.read({ ...request(), tab, what: 'text', scope: null, cursor: null })

describe('a tenant has one browser, at the worker that holds the tenant unit', () => {
  it('a tab opened through one worker is read through another, and only in its own scope', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    expect(world.holders.get(textOf(A))).toBe('worker-1')
    expect(await readTab(world.facility('worker-2', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'done',
      value: { tab: page.tab },
    })
    expect(await readTab(world.facility('worker-2', A, 'scope-2'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'notFound',
    })
    expect(world.at('worker-2').fake.observe().live).toBe(0)
  })

  it('another tenant has a browser of its own that knows none of the first one’s tabs', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const other = world.facility('worker-2', B, 'scope-1')
    expect(await other.tabs({ ...request(), close: null })).toEqual({
      kind: 'done',
      requestId: expect.any(String),
      value: [],
    })
    expect(await readTab(other, page.tab)).toMatchObject({ kind: 'rejected' })
    expect(await readTab(world.facility('worker-1', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'done',
    })
  })
})

describe('the browser capacity policy', () => {
  it('applies the configured tab limit and read maximum to every tenant browser', async () => {
    const world = await cluster(['worker-1'], 2_000, backend => backend, 4, {
      tabsPerTenant: 1,
      readCharsMax: 5,
    })
    const facility = world.facility('worker-1', A, 'scope-1')
    const page = await opened(facility)
    expect(
      await facility.open({
        ...request(),
        tab: null,
        destination: { url: `${FAKE_SITE_ORIGIN}/help` },
      }),
    ).toMatchObject({ kind: 'rejected', reason: 'capacity' })
    const read = await facility.read({
      ...request(),
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
    })
    expect(read).toMatchObject({ kind: 'done', value: { cursor: '5' } })
    expect(read.kind === 'done' && read.value.content).toHaveLength(5)
  })
})

describe('the execution.browser live block', () => {
  const access = (tenant: TenantId) => ({ principal: 'someone', tenant, session: 'ses-1' }) as never
  const work = (scope: string) =>
    ({
      contextScopes: [{ generation: '1', scope, operation: 'op-1', ended: null }],
    }) as never
  const valueOf = (world: Awaited<ReturnType<typeof cluster>>, tenant: TenantId, scope: string) =>
    browserLiveValue(world.at('worker-1').root, access(tenant), work(scope))

  it('changes on open, navigate, give, take back and close, and not on read, find, fill or shot', async () => {
    const world = await cluster(['worker-1'], 2_000, backend => backend, 4, { tabsPerTenant: 3 })
    const facility = world.facility('worker-1', A, 'scope-1')
    expect(await valueOf(world, A, 'scope-1')).toEqual({ tabs: [], used: 0, limit: 3 })
    const page = await opened(facility)
    const openedValue = await valueOf(world, A, 'scope-1')
    expect(openedValue).toEqual({
      tabs: [{ tab: page.tab, url: `${FAKE_SITE_ORIGIN}/form`, title: 'Profile', holder: 'agent' }],
      used: 1,
      limit: 3,
    })
    expect(
      await facility.read({
        ...request(),
        tab: page.tab,
        what: 'text',
        scope: null,
        cursor: null,
      }),
    ).toMatchObject({ kind: 'done' })
    expect(await valueOf(world, A, 'scope-1')).toEqual(openedValue)
    await facility.find({ ...request(), tab: page.tab, query: 'Save', role: null })
    expect(await valueOf(world, A, 'scope-1')).toEqual(openedValue)
    await facility.shot({ ...request(), tab: page.tab, scope: null, longSide: 200 })
    expect(await valueOf(world, A, 'scope-1')).toEqual(openedValue)
    await facility.act({
      ...request(),
      tab: page.tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'name', role: 'textbox', name: 'Name' },
          value: { kind: 'text', text: 'Ada' },
        },
      ],
    })
    expect(await valueOf(world, A, 'scope-1')).toEqual(openedValue)
    await facility.act({
      ...request(),
      tab: page.tab,
      steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Save' } }],
    })
    expect(await valueOf(world, A, 'scope-1')).toEqual({
      tabs: [{ tab: page.tab, url: `${FAKE_SITE_ORIGIN}/saved`, title: 'Saved', holder: 'agent' }],
      used: 1,
      limit: 3,
    })
    await facility.give({ ...request(), tab: page.tab, token: 'token-1' })
    const held = await valueOf(world, A, 'scope-1')
    expect(held).toMatchObject({
      tabs: [{ tab: page.tab, holder: 'person', window: 'hidden' }],
      used: 1,
      limit: 3,
    })
    expect(Object.keys((held as unknown as { tabs: object[] }).tabs[0] ?? {}).sort()).toEqual([
      'holder',
      'tab',
      'title',
      'url',
      'window',
    ])
    await facility.takeBack({ ...request(), tab: page.tab, token: 'token-1' })
    expect(await valueOf(world, A, 'scope-1')).toMatchObject({
      tabs: [{ tab: page.tab, holder: 'agent' }],
    })
    await facility.tabs({ ...request(), close: page.tab })
    expect(await valueOf(world, A, 'scope-1')).toEqual({ tabs: [], used: 0, limit: 3 })
  })

  it('lists only the tabs of the session scope and is absent when no browser is offered', async () => {
    const world = await cluster(['worker-1'])
    await opened(world.facility('worker-1', A, 'scope-1'))
    expect(await valueOf(world, A, 'scope-2')).toEqual({ tabs: [], used: 0, limit: 20 })
    const bare = new Context()
    roots.push(bare)
    expect(await browserLiveValue(bare, access(A), work('scope-1'))).toBeUndefined()
    await bare.plugin({ name: 'browser', apply: child => offerNoBrowser(child) })
    expect(await browserLiveValue(bare, access(A), work('scope-1'))).toBeNull()
    const gone = await cluster(['worker-1'])
    await opened(gone.facility('worker-1', A, 'scope-1'))
    gone.at('worker-1').disowned = true
    expect(await valueOf(gone, A, 'scope-1')).toBeNull()
  })
})

describe('the four ways an ask of the holder can go', () => {
  it('a holder that says it is not one is unavailable, and nothing was done', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    world.at('worker-1').disowned = true
    expect(await readTab(world.facility('worker-2', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
    expect(world.at('worker-1').fake.observe().live).toBe(0)
  })

  it('a holder that cannot be asked is unavailable: the ledger cannot be read, or the holder is down', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    world.ledger.down = true
    expect(await readTab(world.facility('worker-2', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
    world.ledger.down = false
    world.at('worker-1').up = false
    expect(await readTab(world.facility('worker-2', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
  })

  it('an ask that is not answered in time is unknown, and is not sent again', async () => {
    const world = await cluster(['worker-1', 'worker-2'], 50)
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
    world.at('worker-1').fake.performed()
    world.at('worker-1').silent = true
    expect(
      await world.facility('worker-2', A, 'scope-1').act({
        ...request(),
        tab: page.tab,
        steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
      }),
    ).toMatchObject({ kind: 'unknown' })
    expect(world.at('worker-1').fake.performed()).toEqual([])
  })
})

describe('when the holder goes', () => {
  it('killed in the middle of an act: unknown to the asker, its browser gone, and the next call is closed', async () => {
    const held = gated()
    const world = await cluster(['worker-1', 'worker-2'], 2_000, held.wrap)
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
    const acting = world.facility('worker-2', A, 'scope-1').act({
      ...request(),
      tab: page.tab,
      steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
    })
    await held.reached
    await world.kill('worker-1')
    held.open()
    expect(await acting).toMatchObject({ kind: 'unknown' })
    expect(world.at('worker-1').fake.observe()).toMatchObject({ live: 0, starting: 0 })
    expect(await readTab(world.facility('worker-2', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'closed',
    })
    expect(world.holders.get(textOf(A))).toBe('worker-2')
    expect(world.at('worker-2').fake.observe()).toMatchObject({ live: 0, starting: 0 })
  })

  it('a worker that finds it no longer holds the tenant stops the browser it still has', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    world.holders.set(textOf(A), 'worker-2')
    expect(await readTab(world.facility('worker-1', A, 'scope-1'), page.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'closed',
    })
    expect(world.at('worker-1').fake.observe().live).toBe(0)
  })

  it('a holder that lets go of the tenant unit stops its browser', async () => {
    const world = await cluster()
    await opened(world.facility('worker-1', A, 'scope-1'))
    expect(world.at('worker-1').fake.observe().live).toBe(1)
    const locality = world.at('worker-1').root.get('locality') as LocalityService
    locality.dropUnit({ kind: 'tenant', tenant: textOf(A) })
    await new Promise(resolve => setImmediate(resolve))
    expect(world.at('worker-1').fake.observe().live).toBe(0)
  })
})

describe('releasing a scope from a worker that is not the holder', () => {
  it('clears the tabs and the identity of that scope at the holder, and only of that scope', async () => {
    const world = await cluster()
    const first = await opened(world.facility('worker-1', A, 'scope-1'))
    const second = await opened(world.facility('worker-1', A, 'scope-2'))
    expect(await releaseBrowserScope(world.at('worker-2').host.seat, A, 'scope-1')).toBeUndefined()
    expect(world.at('worker-1').fake.observe().openPages).toEqual(['session:scope-2'])
    expect(await readTab(world.facility('worker-1', A, 'scope-1'), first.tab)).toMatchObject({
      kind: 'rejected',
      reason: 'closed',
    })
    expect(await readTab(world.facility('worker-2', A, 'scope-2'), second.tab)).toMatchObject({
      kind: 'done',
    })
  })

  it('is done where the holder went down: its browser went with it', async () => {
    const world = await cluster()
    await opened(world.facility('worker-1', A, 'scope-1'))
    world.at('worker-1').up = false
    expect(await releaseBrowserScope(world.at('worker-2').host.seat, A, 'scope-1')).toBeUndefined()
  })

  it('stays to be done while the holder cannot be asked, and is done where nobody holds the tenant', async () => {
    const world = await cluster()
    await opened(world.facility('worker-1', A, 'scope-1'))
    world.ledger.down = true
    expect(await releaseBrowserScope(world.at('worker-2').host.seat, A, 'scope-1')).toEqual({
      kind: 'unavailable',
    })
    world.ledger.down = false
    expect(await releaseBrowserScope(world.at('worker-2').host.seat, B, 'scope-1')).toBeUndefined()
    expect(world.holders.has(textOf(B))).toBe(false)
  })
})

describe('the release detail of an action', () => {
  it('reads where a tab is at the holder, from a worker that is not the holder, and claims no tenant', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const seat = world.at('worker-2').host.seat
    const save = page.outline.find(item => item.name === 'Save')?.ref ?? ''
    expect(await browserTabWhere(seat, A, page.tab, [save])).toEqual({
      site: new URL(page.url).origin,
      elements: [{ role: 'button', name: 'Save' }],
    })
    expect(await browserTabWhere(seat, A, 'nonsense', [])).toBeUndefined()
    expect(await browserTabWhere(seat, B, page.tab, [])).toBeUndefined()
    expect(world.holders.has(textOf(B))).toBe(false)
  })
})

describe("what the person asks of a tenant's browser", () => {
  it('starts no browser for a tenant that has none, and claims no tenant', async () => {
    const world = await cluster()
    const person = personBrowser(world.at('worker-2').host.seat)
    expect(await person.tabs(A, 'scope-1')).toEqual({ kind: 'absent' })
    expect(await person.show(A, 'first.1.1', 'yes')).toEqual({ kind: 'absent' })
    expect(world.holders.has(textOf(A))).toBe(false)
    expect(
      world.at('worker-1').fake.observe().live + world.at('worker-2').fake.observe().live,
    ).toBe(0)
  })

  it('clears the login state a tenant keeps without starting a browser, and says so when the custody is not there', async () => {
    const world = await cluster()
    const person = personBrowser(world.at('worker-2').host.seat)
    expect(await person.clearIdentity(A)).toEqual({ kind: 'answered', value: 'unavailable' })
    expect(world.holders.has(textOf(A))).toBe(false)
    expect(
      world.at('worker-1').fake.observe().live + world.at('worker-2').fake.observe().live,
    ).toBe(0)
  })

  it('is answered at the holder from a worker that is not the holder, as at the holder', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    for (const id of ['worker-2', 'worker-1']) {
      const person = personBrowser(world.at(id).host.seat)
      expect(await person.tabs(A, 'scope-1')).toMatchObject({
        kind: 'answered',
        value: [{ tab: page.tab, hold: { holder: 'agent' } }],
      })
      expect(await person.tabs(A, 'scope-2')).toEqual({ kind: 'answered', value: [] })
      expect(await person.show(A, page.tab, 'yes')).toEqual({ kind: 'answered', value: 'shown' })
      expect(await person.picture(A, page.tab)).toMatchObject({
        kind: 'answered',
        value: {
          info: { tab: page.tab, hold: { holder: 'person' } },
          frame: { tab: page.tab, image: { mediaType: 'image/png' } },
        },
      })
      expect(await person.giveBack(A, page.tab, null)).toEqual({
        kind: 'answered',
        value: 'returned',
      })
      expect(await person.hide(B, page.tab)).toEqual({ kind: 'absent' })
    }
    expect(world.at('worker-1').fake.windows()).toBe(0)
  })

  it('tells who listens at the holder that the tabs of the tenant may have changed', async () => {
    const world = await cluster()
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const heard = { holder: 0, other: 0 }
    const changesAt = (id: string) => {
      const offer = hostBrowserOffer(world.at(id).root)
      return offer === undefined || offer === 'none' ? undefined : offer.changes
    }
    changesAt('worker-1')?.subscribe(textOf(A), () => (heard.holder += 1))
    changesAt('worker-2')?.subscribe(textOf(A), () => (heard.other += 1))
    const stop = changesAt('worker-1')?.subscribe(textOf(B), () => {
      throw new Error('another tenant changed nothing')
    })
    await personBrowser(world.at('worker-2').host.seat).show(A, page.tab, 'yes')
    expect(heard.holder).toBeGreaterThan(0)
    expect(heard.other).toBe(0)
    stop?.()
  })
})

async function eventually(what: string, check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`${what} did not happen`)
}

const opening = (facility: BrowserFacility<unknown>) =>
  facility.open({ ...request(), tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } })

/** How many asks about the machine's browser processes worker-3 was sent. */
const seatAsks = (world: Awaited<ReturnType<typeof cluster>>) =>
  world.at('worker-3').heard.filter(topic => topic === PROCESSES_TOPIC).length

/** Three workers and one browser process for the whole machine, counted at worker-3, which holds the system unit. */
async function oneProcess() {
  const world = await cluster(['worker-1', 'worker-2', 'worker-3'], 2_000, undefined, 1)
  world.holders.set('system', 'worker-3')
  return world
}

describe('the browser processes of the machine, counted at the holder of the system unit', () => {
  it('a second tenant gets capacity while the first one’s browser runs, and starts once it stopped', async () => {
    const world = await oneProcess()
    await opened(world.facility('worker-1', A, 'scope-1'))
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'rejected',
      reason: 'capacity',
    })
    expect(world.at('worker-2').fake.observe()).toMatchObject({ live: 0, starting: 0 })
    const given = seatAsks(world)
    const locality = world.at('worker-1').root.get('locality') as LocalityService
    locality.dropUnit({ kind: 'tenant', tenant: textOf(A) })
    await eventually('the seat to be given back', async () => seatAsks(world) > given)
    const checks = world.at('worker-1').heard.length
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'done',
    })
    expect(world.at('worker-1').heard.length).toBe(checks)
  })

  it('the seat of a worker that was killed comes back, and checking it claims no tenant', async () => {
    const world = await oneProcess()
    await opened(world.facility('worker-1', A, 'scope-1'))
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      reason: 'capacity',
    })
    await world.kill('worker-1')
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'done',
    })
    expect(world.holders.has(textOf(A))).toBe(false)
  })

  it('the seat of a worker the ledger still names but that is down comes back too', async () => {
    const world = await oneProcess()
    await opened(world.facility('worker-1', A, 'scope-1'))
    world.at('worker-1').up = false
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'done',
    })
  })

  it('two tenants asking for the last seat at once: one starts and the other gets capacity', async () => {
    const world = await oneProcess()
    const answers = await Promise.all([
      opening(world.facility('worker-1', A, 'scope-1')),
      opening(world.facility('worker-2', B, 'scope-1')),
    ])
    expect(answers.map(answer => answer.kind).sort()).toEqual(['done', 'rejected'])
    expect(
      world.at('worker-1').fake.observe().live + world.at('worker-2').fake.observe().live,
    ).toBe(1)
  })

  it('two tenants asking at once for the seat a killed worker left: one starts', async () => {
    const world = await oneProcess()
    const C = tenantOf('acc_2bhw5wgzn5f18ay7m7pv8ne1ps')
    await opened(world.facility('worker-1', A, 'scope-1'))
    await world.kill('worker-1')
    const answers = await Promise.all([
      opening(world.facility('worker-2', B, 'scope-1')),
      opening(world.facility('worker-3', C, 'scope-1')),
    ])
    expect(answers.map(answer => answer.kind).sort()).toEqual(['done', 'rejected'])
  })

  it('a seat whose giving back was lost comes back at the next check', async () => {
    const world = await oneProcess()
    await opened(world.facility('worker-1', A, 'scope-1'))
    const given = seatAsks(world)
    world.at('worker-3').silent = true
    const locality = world.at('worker-1').root.get('locality') as LocalityService
    locality.dropUnit({ kind: 'tenant', tenant: textOf(A) })
    await eventually('the seat to be given back, unheard', async () => seatAsks(world) > given)
    world.at('worker-3').silent = false
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'done',
    })
  })

  it('a browser that starts again after its seat’s giving back was lost keeps its seat', async () => {
    const world = await oneProcess()
    await opened(world.facility('worker-1', A, 'scope-1'))
    const given = seatAsks(world)
    world.at('worker-3').silent = true
    world.at('worker-1').fake.crash()
    await eventually('the seat to be given back, unheard', async () => seatAsks(world) > given)
    world.at('worker-3').silent = false
    expect(await opening(world.facility('worker-1', A, 'scope-1'))).toMatchObject({
      kind: 'done',
    })
  })

  it('no browser starts where the holder of the system unit cannot be asked', async () => {
    const world = await oneProcess()
    world.at('worker-3').up = false
    expect(await opening(world.facility('worker-1', A, 'scope-1'))).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
    world.at('worker-3').up = true
    world.ledger.down = true
    expect(await opening(world.facility('worker-2', B, 'scope-1'))).toMatchObject({
      kind: 'rejected',
      reason: 'unavailable',
    })
    for (const id of ['worker-1', 'worker-2'])
      expect(world.at(id).fake.observe()).toMatchObject({ live: 0, starting: 0 })
  })
})

describe('the seat other rows of the tree read', () => {
  it('is the one the host row offers, for as long as the row is loaded', async () => {
    const world = await cluster(['worker-1'])
    const worker = world.at('worker-1')
    expect(hostBrowserSeat(worker.root)).toBe(worker.host.seat)
    await world.kill('worker-1')
    expect(hostBrowserSeat(worker.root)).toBeUndefined()
  })

  it('says the host offers none when it has no browser, until the row unloads', async () => {
    const root = new Context()
    roots.push(root)
    expect(hostBrowserOffer(root)).toBeUndefined()
    await root.plugin({ name: 'browser', apply: child => offerNoBrowser(child) })
    expect(hostBrowserOffer(root)).toBe('none')
    expect(hostBrowserSeat(root)).toBeUndefined()
    await root.fiber.dispose()
    expect(hostBrowserOffer(root)).toBeUndefined()
  })
})

describe('a fill with the secret of a form', () => {
  it('is resolved at the holder, for the session of its scope and the origin of the input, and only typed', async () => {
    const world = await cluster()
    const asked: unknown[] = []
    const hitl = toolHitlHolder(world.at('worker-1').root)
    hitl.registrar = () => 'registrar' as never
    hitl.scopeOwners = () => ({
      lookup: async () => ({
        kind: 'bound',
        tenant: A,
        session: 'ses_1' as SessionId,
        generation: 'g',
      }),
    })
    hitl.host = {
      tenant: async () => ({
        kind: 'ready',
        tenant: {
          forms: {
            takeFormSecret: async (_principal: unknown, asking: unknown) => {
              asked.push(asking)
              return { kind: 'secret', text: 'hunter2' }
            },
          },
        },
      }),
    } as never
    const page = await opened(world.facility('worker-1', A, 'scope-1'))
    const ref = FormSecretRefSchema.parse({
      card: { request: { tenantRef: 'tenant-a', requestId: 'request-a' }, cardId: 'card-a' },
      field: 'password',
      submission: 'answer-a',
    })
    const fill = (reference: string) =>
      world.facility('worker-2', A, 'scope-1').act({
        ...request(),
        tab: page.tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Secret' },
            value: { kind: 'secret', reference },
          },
        ],
      })
    const typed = await fill(
      secretReference({ keeper: FORM_SECRET_KEEPER, body: encodeFormSecretRef(ref) }),
    )
    expect(typed).toMatchObject({ kind: 'done', value: { outcomes: [{ kind: 'done' }] } })
    expect(JSON.stringify(typed)).not.toContain('hunter2')
    expect(asked).toEqual([
      {
        ref,
        sessionRef: 'ses_1',
        destination: { kind: 'browser-origin', origin: FAKE_SITE_ORIGIN },
      },
    ])
    expect(world.at('worker-1').fake.typed()).toEqual([
      { scope: expect.any(String), text: 'hunter2', secret: true },
    ])
    expect(await fill(secretReference({ keeper: 'browser', body: 'abc' }))).toMatchObject({
      kind: 'done',
      value: { outcomes: [{ kind: 'refused', reason: 'no-secret' }] },
    })
    expect(world.at('worker-1').fake.typed()).toEqual([])
    expect(world.at('worker-2').fake.typed()).toEqual([])
  })
})
