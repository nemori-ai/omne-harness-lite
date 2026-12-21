import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  acquisitionRef,
  originRef,
  type OriginalAcquisition,
  type Placement,
  type ProviderAcquireInput,
} from '@omne-harness/execution-environment-contract'
import { type BrowserFacility } from '@omne-harness/browser-contract'
import {
  createHostFilesDomain,
  createHostFilesProvider,
} from '@omne-harness/execution-environment-host-local'
import {
  browserTabWhere,
  createBrowserFacility,
  personBrowser,
  releaseBrowserScope,
  type BrowserSeat,
  type SeatAnswer,
  type SeatCall,
  browserDevice,
} from '../src/host-device.ts'
import type { BrowserPrerequisites } from '../src/platforms.ts'

function tenantOf(account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}

const tenant = tenantOf('acc_0123456789abcdefghjkmnpqrs')
const scope = { ref: 'scope-browser' } as ProviderAcquireInput['scope']

/** A seat that records what it is asked and answers each call from a script. */
function seatAnswering(answer: (call: SeatCall) => SeatAnswer) {
  const asked: { tenant: TenantId; call: SeatCall }[] = []
  const seat: BrowserSeat = {
    ask: async (who, call) => {
      asked.push({ tenant: who, call })
      return answer(call)
    },
  }
  return { seat, asked }
}

let sequence = 0
const request = () => ({
  requestId: `request-${String(++sequence)}`,
  access: { principal: 'someone', tenant },
  origin: originRef('call-browser'),
  binding: { kind: 'host_machine' } as const,
})

const everyOperation = (facility: BrowserFacility<unknown>) =>
  [
    ['open', () => facility.open({ ...request(), tab: null, destination: { url: 'http://s/' } })],
    ['find', () => facility.find({ ...request(), tab: 't1', query: 'Save', role: null })],
    [
      'read',
      () => facility.read({ ...request(), tab: 't1', what: 'text', scope: null, cursor: null }),
    ],
    ['act', () => facility.act({ ...request(), tab: 't1', steps: [{ do: 'press', key: 'Tab' }] })],
    ['shot', () => facility.shot({ ...request(), tab: 't1', scope: null, longSide: 800 })],
    ['tabs', () => facility.tabs({ ...request(), close: null })],
    ['give', () => facility.give({ ...request(), tab: 't1', token: 'k1' })],
    ['takeBack', () => facility.takeBack({ ...request(), tab: 't1', token: 'k1' })],
    ['signInFacts', () => facility.signInFacts({ ...request(), tab: 't1' })],
  ] as const

describe('the browser facility of one acquisition reaches the browser only through the seat', () => {
  it('asks with the tenant and scope it was acquired for, and the call without the request fields', async () => {
    const { seat, asked } = seatAnswering(() => ({
      kind: 'answered',
      answer: { kind: 'done', value: null },
    }))
    const facility = createBrowserFacility(seat, tenant, 'scope-browser')
    for (const [, call] of everyOperation(facility)) await call()
    expect(asked).toEqual([
      {
        tenant,
        call: {
          op: 'open',
          scope: 'scope-browser',
          input: { tab: null, destination: { url: 'http://s/' } },
        },
      },
      {
        tenant,
        call: {
          op: 'find',
          scope: 'scope-browser',
          input: { tab: 't1', query: 'Save', role: null },
        },
      },
      {
        tenant,
        call: {
          op: 'read',
          scope: 'scope-browser',
          input: { tab: 't1', what: 'text', scope: null, cursor: null },
        },
      },
      {
        tenant,
        call: {
          op: 'act',
          scope: 'scope-browser',
          input: { tab: 't1', steps: [{ do: 'press', key: 'Tab' }] },
        },
      },
      {
        tenant,
        call: {
          op: 'shot',
          scope: 'scope-browser',
          input: { tab: 't1', scope: null, longSide: 800 },
        },
      },
      { tenant, call: { op: 'tabs', scope: 'scope-browser', input: { close: null } } },
      { tenant, call: { op: 'give', scope: 'scope-browser', input: { tab: 't1', token: 'k1' } } },
      {
        tenant,
        call: { op: 'takeBack', scope: 'scope-browser', input: { tab: 't1', token: 'k1' } },
      },
      { tenant, call: { op: 'signInFacts', scope: 'scope-browser', input: { tab: 't1' } } },
    ])
  })

  it('answers each request as the holder answered it: done, refused or unknown', async () => {
    const answers = [
      { kind: 'done', value: [{ tab: 't1', url: 'http://s/', title: 'S' }] },
      { kind: 'rejected', reason: 'notFound' },
      { kind: 'unknown' },
    ]
    const { seat } = seatAnswering(() => ({ kind: 'answered', answer: answers.shift() }))
    const facility = createBrowserFacility(seat, tenant, 'scope-browser')
    const first = request()
    expect(await facility.tabs({ ...first, close: null })).toEqual({
      kind: 'done',
      requestId: first.requestId,
      value: [{ tab: 't1', url: 'http://s/', title: 'S' }],
    })
    const second = request()
    expect(await facility.tabs({ ...second, close: 't9' })).toEqual({
      kind: 'rejected',
      requestId: second.requestId,
      reason: 'notFound',
    })
    const third = request()
    expect(await facility.tabs({ ...third, close: null })).toEqual({
      kind: 'unknown',
      requestId: third.requestId,
    })
  })

  it('is unavailable where no holder answers for the tenant, and unknown where the asking got no answer', async () => {
    const replies: SeatAnswer[] = [
      { kind: 'absent' },
      { kind: 'unavailable', holderGone: true },
      { kind: 'unavailable', holderGone: false },
      { kind: 'unknown' },
    ]
    const { seat } = seatAnswering(() => replies.shift() ?? { kind: 'absent' })
    const facility = createBrowserFacility(seat, tenant, 'scope-browser')
    const results = []
    for (let index = 0; index < 4; index += 1) {
      const asked = request()
      results.push({ asked: asked.requestId, got: await facility.tabs({ ...asked, close: null }) })
    }
    expect(results.map(({ asked, got }) => ({ ...got, same: got.requestId === asked }))).toEqual([
      { kind: 'rejected', requestId: results[0]?.asked, reason: 'unavailable', same: true },
      { kind: 'rejected', requestId: results[1]?.asked, reason: 'unavailable', same: true },
      { kind: 'rejected', requestId: results[2]?.asked, reason: 'unavailable', same: true },
      { kind: 'unknown', requestId: results[3]?.asked, same: true },
    ])
  })
})

describe('releasing the browser part of a scope', () => {
  const cases: readonly [
    SeatAnswer,
    ReturnType<typeof releaseBrowserScope> extends Promise<infer R> ? R : never,
  ][] = [
    [{ kind: 'answered', answer: null }, undefined],
    [{ kind: 'absent' }, undefined],
    [{ kind: 'unavailable', holderGone: true }, undefined],
    [{ kind: 'unavailable', holderGone: false }, { kind: 'unavailable' }],
    [{ kind: 'unknown' }, { kind: 'unknown' }],
  ]
  for (const [answer, settlement] of cases)
    it(`a seat answering ${JSON.stringify(answer)} settles as ${JSON.stringify(settlement ?? 'released')}`, async () => {
      const { seat, asked } = seatAnswering(() => answer)
      expect(await releaseBrowserScope(seat, tenant, 'scope-browser')).toEqual(settlement)
      expect(asked).toEqual([{ tenant, call: { op: 'release', scope: 'scope-browser' } }])
    })
})

describe('where a tab of the tenant is', () => {
  it('is the site and the elements the holder gives, and not known otherwise', async () => {
    const given = {
      site: 'http://s',
      elements: [{ role: 'button', name: 'Save' }, null],
    }
    const replies: SeatAnswer[] = [
      { kind: 'answered', answer: given },
      { kind: 'answered', answer: 'http://s' },
      { kind: 'answered', answer: { site: 'http://s', elements: [null] } },
      { kind: 'answered', answer: { site: 'http://s', elements: [{ role: 'button' }, null] } },
      { kind: 'absent' },
      { kind: 'unavailable', holderGone: false },
      { kind: 'unknown' },
    ]
    const { seat, asked } = seatAnswering(() => replies.shift() ?? { kind: 'absent' })
    const answers = []
    for (let index = 0; index < 7; index += 1)
      answers.push(await browserTabWhere(seat, tenant, 't1', ['r1', 'r2']))
    expect(answers).toEqual([given, ...Array.from({ length: 6 }, () => undefined)])
    expect(
      asked.every(
        ({ call }) =>
          call.op === 'where' && 'tab' in call && call.tab === 't1' && call.refs.length === 2,
      ),
    ).toBe(true)
  })
})

describe("what the person asks of a tenant's browser", () => {
  const frame = {
    tab: 't1',
    image: { width: 4, height: 3, mediaType: 'image/png', bytes: new Uint8Array([1, 2]) },
    takenAt: '2026-12-18T00:00:00.000Z',
  }
  const info = { tab: 't1', url: 'http://s/', title: 'S', hold: { holder: 'agent' } }
  const listed = [
    { tab: 't1', url: 'http://s/', title: 'S', hold: { holder: 'agent' } },
    {
      tab: 't2',
      url: 'http://s/2',
      title: '',
      hold: { holder: 'person', window: 'shown', why: 'card', token: 'k' },
    },
  ]
  const reach = (answer: unknown) => async (ask: (seat: BrowserSeat) => Promise<unknown>) => {
    const { seat, asked } = seatAnswering(() => ({ kind: 'answered', answer }))
    return { got: await ask(seat), asked: asked.map(each => each.call) }
  }

  it.each([
    [
      'the tabs of a scope',
      listed,
      (seat: BrowserSeat) => personBrowser(seat).tabs(tenant, 's1'),
      { kind: 'tabs', scope: 's1' },
    ],
    [
      'a shown window',
      'shown',
      (seat: BrowserSeat) => personBrowser(seat).show(tenant, 't1', 'yes'),
      { kind: 'show', tab: 't1', present: 'yes' },
    ],
    [
      'a person not there',
      'not-present',
      (seat: BrowserSeat) => personBrowser(seat).show(tenant, 't1', 'no'),
      { kind: 'show', tab: 't1', present: 'no' },
    ],
    [
      'a hidden window',
      'hidden',
      (seat: BrowserSeat) => personBrowser(seat).hide(tenant, 't1'),
      { kind: 'hide', tab: 't1' },
    ],
    [
      'the card to ask about',
      { ask: 'k' },
      (seat: BrowserSeat) => personBrowser(seat).giveBack(tenant, 't1', null),
      { kind: 'giveBack', tab: 't1', card: null },
    ],
    [
      'a card that waits',
      'card-waits',
      (seat: BrowserSeat) =>
        personBrowser(seat).giveBack(tenant, 't1', { token: 'k', waits: 'yes' }),
      { kind: 'giveBack', tab: 't1', card: { token: 'k', waits: 'yes' } },
    ],
    [
      'a picture',
      { info, frame },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
      { kind: 'picture', tab: 't1' },
    ],
    [
      'no such tab',
      'not-found',
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
      { kind: 'picture', tab: 't1' },
    ],
  ] as const)(
    'asks the holder by the tenant alone and reads %s',
    async (_name, answer, ask, call) => {
      const { got, asked } = await reach(answer)(ask)
      expect(got).toEqual({ kind: 'answered', value: answer })
      expect(asked).toEqual([{ op: 'person', call }])
    },
  )

  it.each([
    [
      'tabs that are not a list',
      'shown',
      (seat: BrowserSeat) => personBrowser(seat).tabs(tenant, 's1'),
    ],
    [
      'a tab with no hold',
      [{ tab: 't1', url: 'u', title: 't' }],
      (seat: BrowserSeat) => personBrowser(seat).tabs(tenant, 's1'),
    ],
    [
      'a show answered as a hide',
      'hidden',
      (seat: BrowserSeat) => personBrowser(seat).show(tenant, 't1', 'yes'),
    ],
    [
      'a card with no token',
      { ask: 1 },
      (seat: BrowserSeat) => personBrowser(seat).giveBack(tenant, 't1', null),
    ],
    [
      'a picture without bytes',
      { info, frame: { ...frame, image: { ...frame.image, bytes: [1] } } },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
    ],
    [
      'a picture of no tab',
      { info: { tab: 't1' }, frame },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
    ],
    [
      'a tab with no address',
      [{ ...info, url: null }],
      (seat: BrowserSeat) => personBrowser(seat).tabs(tenant, 's1'),
    ],
    [
      'a picture that is not a PNG',
      { info, frame: { ...frame, image: { ...frame.image, mediaType: 'image/jpeg' } } },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
    ],
    [
      'a picture with no width',
      { info, frame: { ...frame, image: { ...frame.image, width: '4' } } },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
    ],
    [
      'a picture taken at no time',
      { info, frame: { ...frame, takenAt: 0 } },
      (seat: BrowserSeat) => personBrowser(seat).picture(tenant, 't1'),
    ],
  ] as const)('takes %s as not known', async (_name, answer, ask) => {
    expect((await reach(answer)(ask)).got).toEqual({ kind: 'unknown' })
  })

  it.each([
    [{ kind: 'absent' }, { kind: 'absent' }],
    [{ kind: 'unavailable', holderGone: true }, { kind: 'unavailable' }],
    [{ kind: 'unknown' }, { kind: 'unknown' }],
  ] as const)('passes on a seat that answered %o', async (answer, reached) => {
    const { seat } = seatAnswering(() => answer)
    expect(await personBrowser(seat).hide(tenant, 't1')).toEqual(reached)
  })
})

function inputFor(
  provider: { name: string; generation: string; version: string },
  key: string,
): ProviderAcquireInput {
  const binding = { kind: 'host_machine' } as const
  const placement: Placement = {
    kind: 'placement',
    requirement: { allowedBindings: [binding], facilities: ['browser'], isolation: [] },
    binding,
    provider: { name: provider.name, generation: provider.generation, version: provider.version },
    continuity: { kind: 'not_guaranteed' },
    quotaDomain: 'host-files',
  }
  return {
    acquisition: acquisitionRef(key),
    origin: originRef('call-browser'),
    scope,
    placement,
    tenant,
    ledger: {
      closed: new AbortController().signal,
      plan: async () => 'recorded',
      permit: async () => 'confirmed',
      adopt: async () => 'confirmed',
      stopped: async () => 'recorded',
    },
  }
}

const originalOf = (input: ProviderAcquireInput): OriginalAcquisition => ({
  tenant: input.tenant,
  acquisition: input.acquisition,
  origin: input.origin,
  scope: input.scope,
  placement: input.placement,
})

function browserHost(
  answer: (call: SeatCall) => SeatAnswer,
  prerequisites: BrowserPrerequisites = 'satisfied',
) {
  const { seat, asked } = seatAnswering(answer)
  const provider = createHostFilesProvider({
    domain: createHostFilesDomain(),
    devices: [browserDevice({ seat, prerequisites: async () => prerequisites })],
  })
  return { provider, asked }
}

const answered = (): SeatAnswer => ({ kind: 'answered', answer: { kind: 'done', value: [] } })

describe('the host provider offers the browser only where it reaches a seat', () => {
  it('lists browser among its facilities and in what it describes only with a seat', async () => {
    const without = createHostFilesProvider({ domain: createHostFilesDomain() })
    expect(without.facilities).toEqual(['files', 'command', 'terminal'])
    expect((await without.describe()).facilities).toEqual(['files', 'command', 'terminal'])
    const { provider } = browserHost(answered)
    expect(provider.facilities).toEqual(['files', 'command', 'terminal', 'browser'])
    expect((await provider.describe()).facilities).toEqual([
      'files',
      'command',
      'terminal',
      'browser',
    ])
  })

  it('lets go of the browser part of a released scope under the tenant it is given, with no acquisition open', async () => {
    const without = createHostFilesProvider({ domain: createHostFilesDomain() })
    expect(without.releaseScopeHoldings).toBeUndefined()
    const cases: readonly [SeatAnswer, 'released' | 'unavailable'][] = [
      [{ kind: 'answered', answer: null }, 'released'],
      [{ kind: 'unavailable', holderGone: true }, 'released'],
      [{ kind: 'unavailable', holderGone: false }, 'unavailable'],
      [{ kind: 'unknown' }, 'unavailable'],
    ]
    for (const [answer, expected] of cases) {
      const { provider, asked } = browserHost(() => answer)
      const scope = { ref: 'scope-browser' } as Parameters<
        NonNullable<typeof provider.releaseScopeHoldings>
      >[0]
      expect(await provider.releaseScopeHoldings?.(scope, tenant)).toBe(expected)
      expect(asked).toEqual([{ tenant, call: { op: 'release', scope: 'scope-browser' } }])
    }
  })

  it('does not describe its prerequisites as satisfied while the browser ones are unknown or missing', async () => {
    expect((await browserHost(answered, 'unknown').provider.describe()).prerequisites).not.toBe(
      'satisfied',
    )
    expect((await browserHost(answered, 'unsatisfied').provider.describe()).prerequisites).toBe(
      'unsatisfied',
    )
  })

  it('hands out a browser facility bound to the tenant and scope of the acquisition', async () => {
    const { provider, asked } = browserHost(answered)
    const acquired = await provider.acquire(inputFor(provider, 'acq-lease'))
    if (acquired.kind !== 'acquired')
      throw new Error(`expected a lease: ${JSON.stringify(acquired)}`)
    const browser = acquired.lease.facility('browser')
    if (browser === undefined) throw new Error('the lease has no browser facility')
    expect(await browser.tabs({ ...request(), close: null })).toMatchObject({ kind: 'done' })
    expect(await acquired.lease.release()).toEqual({ kind: 'released' })
    expect(asked).toEqual([
      { tenant, call: { op: 'tabs', scope: 'scope-browser', input: { close: null } } },
    ])
  })
})

describe('settling an acquisition releases the browser part of its scope', () => {
  it('settles once the holder released the scope, asks each time, and settles one never handed out as not allocated', async () => {
    const { provider, asked } = browserHost(() => ({ kind: 'answered', answer: null }))
    const input = inputFor(provider, 'acq-settle')
    expect((await provider.acquire(input)).kind).toBe('acquired')
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
    const never = inputFor(provider, 'acq-never')
    expect(await provider.settleAcquisition(originalOf(never))).toEqual({ kind: 'notAllocated' })
    expect(asked).toEqual([
      { tenant, call: { op: 'release', scope: 'scope-browser' } },
      { tenant, call: { op: 'release', scope: 'scope-browser' } },
      { tenant, call: { op: 'release', scope: 'scope-browser' } },
    ])
  })

  it('stays open while the holder cannot be asked, and unknown while the asking got no answer', async () => {
    for (const [reply, settlement] of [
      [{ kind: 'unavailable', holderGone: false }, { kind: 'unavailable' }],
      [{ kind: 'unknown' }, { kind: 'unknown' }],
    ] as const) {
      const { provider } = browserHost(() => reply)
      const input = inputFor(provider, 'acq-open')
      expect((await provider.acquire(input)).kind).toBe('acquired')
      expect(await provider.settleAcquisition(originalOf(input))).toEqual(settlement)
      expect(await provider.settleAcquisition(originalOf(input))).toEqual(settlement)
    }
  })

  it('settles an acquisition never handed out by what the holder says about the scope', async () => {
    const { provider } = browserHost(() => ({ kind: 'unknown' }))
    const never = inputFor(provider, 'acq-never-unknown')
    expect(await provider.settleAcquisition(originalOf(never))).toEqual({ kind: 'unknown' })
  })

  it('settles by the files part alone where there is no browser', async () => {
    const provider = createHostFilesProvider({ domain: createHostFilesDomain() })
    const input = inputFor(provider, 'acq-files-only')
    expect((await provider.acquire(input)).kind).toBe('acquired')
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
  })

  it('a holder that is gone took the browser with it', async () => {
    const { provider } = browserHost(() => ({ kind: 'unavailable', holderGone: true }))
    const input = inputFor(provider, 'acq-gone')
    expect((await provider.acquire(input)).kind).toBe('acquired')
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
  })

  it('a conflicting description of an acquisition does not reach the seat', async () => {
    const { provider, asked } = browserHost(() => ({ kind: 'answered', answer: null }))
    const input = inputFor(provider, 'acq-conflict')
    expect((await provider.acquire(input)).kind).toBe('acquired')
    const forged = { ...originalOf(input), origin: originRef('another-call') }
    expect(await provider.settleAcquisition(forged)).toEqual({ kind: 'conflict' })
    expect(asked).toEqual([])
  })
})
