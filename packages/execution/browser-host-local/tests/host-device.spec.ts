import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  acquisitionRef,
  originRef,
  type OriginalAcquisition,
  type Placement,
  type ProviderAcquireInput,
} from '@omne-harness/execution-environment-contract'
import type { BrowserInstance } from '@omne-harness/browser'
import { type BrowserFacility } from '@omne-harness/browser-contract'
import {
  createHostFilesDomain,
  createHostFilesProvider,
} from '@omne-harness/execution-environment-host-local'
import {
  browserTabWhere,
  createBrowserFacility,
  personalAnswer,
  personBrowser,
  releaseBrowserScope,
  type BrowserSeat,
  type PersonCall,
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
    ['give', () => facility.give({ ...request(), tab: 't1', token: 'k1', returnAfterMs: null })],
    ['takeBack', () => facility.takeBack({ ...request(), tab: 't1', token: 'k1', answered: true })],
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
      {
        tenant,
        call: {
          op: 'give',
          scope: 'scope-browser',
          input: { tab: 't1', token: 'k1', returnAfterMs: null },
        },
      },
      {
        tenant,
        call: {
          op: 'takeBack',
          scope: 'scope-browser',
          input: { tab: 't1', token: 'k1', answered: true },
        },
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
  const listed = [
    {
      tab: 't1',
      scope: 's1',
      url: 'http://s/',
      title: 'S',
      busy: true,
      hold: { holder: 'agent', locked: false },
    },
  ]
  const cut = { scope: 's1', notice: 't1/1/taken' }
  const batch = { by: 'panel', number: 1, inputs: [{ act: 'key', key: 'a' }] } as const
  const part = { ask: 3, file: 0, name: 'a', part: 1, bytes: new Uint8Array([1]) }
  const opening = { url: 'http://s/', identity: 'tenant', returnAfterMs: 5 } as const
  type Ask = (person: ReturnType<typeof personBrowser>) => Promise<unknown>
  const reach = async (answer: unknown, ask: Ask) => {
    const { seat, asked } = seatAnswering(() => ({ kind: 'answered', answer }))
    return { got: await ask(personBrowser(seat)), asked: asked.map(each => each.call) }
  }

  it.each<[string, unknown, Ask, unknown]>([
    ['every tab', listed, person => person.list(tenant), { kind: 'list' }],
    [
      'a tab opened',
      { kind: 'done', value: 't2' },
      person => person.open(tenant, 's1', opening),
      { kind: 'open', scope: 's1', input: opening },
    ],
    [
      'a tab there is no room for',
      { kind: 'rejected', reason: 'capacity' },
      person => person.open(tenant, 's1', opening),
      { kind: 'open', scope: 's1', input: opening },
    ],
    [
      'an open nobody knows of',
      { kind: 'unknown' },
      person => person.open(tenant, 's1', opening),
      { kind: 'open', scope: 's1', input: opening },
    ],
    [
      'a tab taken over',
      cut,
      person => person.take(tenant, 't1', 9),
      { kind: 'take', tab: 't1', returnAfterMs: 9 },
    ],
    ['a tab locked', cut, person => person.lock(tenant, 't1'), { kind: 'lock', tab: 't1' }],
    ['a tab closed', cut, person => person.close(tenant, 't1'), { kind: 'close', tab: 't1' }],
    ['no such tab', 'not-found', person => person.lock(tenant, 't1'), { kind: 'lock', tab: 't1' }],
    [
      'a tab unlocked',
      'unlocked',
      person => person.unlock(tenant, 't1'),
      { kind: 'unlock', tab: 't1' },
    ],
    [
      'an agent to be told',
      'noted',
      person => person.heard(tenant, 't1', 'n', true),
      { kind: 'heard', tab: 't1', notice: 'n', interrupted: true },
    ],
    [
      'a tab given back whose card is to be answered',
      { ...cut, reply: { token: 'k', did: 'cannot', stopped: true } },
      person => person.giveBack(tenant, 't1', 'cannot'),
      { kind: 'giveBack', tab: 't1', did: 'cannot' },
    ],
    [
      'a tab given back',
      { ...cut, reply: null },
      person => person.giveBack(tenant, 't1', 'done'),
      { kind: 'giveBack', tab: 't1', did: 'done' },
    ],
    [
      'a card that heard',
      cut,
      person => person.replied(tenant, 't1', 'k', true),
      { kind: 'replied', tab: 't1', token: 'k', heard: true },
    ],
    [
      'input that did not get in',
      'not-operating',
      person => person.use(tenant, 't1', batch),
      { kind: 'use', tab: 't1', batch },
    ],
    [
      'a part of a file out of its order',
      'not-in-order',
      person => person.handFile(tenant, 't1', part),
      { kind: 'handFile', tab: 't1', part },
    ],
    [
      'an answer',
      'done',
      person => person.answer(tenant, 't1', 3, { text: 'x' }),
      { kind: 'answer', tab: 't1', ask: 3, answer: { text: 'x' } },
    ],
    [
      'a login state cleared',
      'cleared',
      person => person.clearIdentity(tenant),
      { kind: 'clearIdentity' },
    ],
  ])('asks the holder by the tenant alone and reads %s', async (_name, answer, ask, call) => {
    const { got, asked } = await reach(answer, ask)
    expect(got).toEqual({ kind: 'answered', value: answer })
    expect(asked).toEqual([{ op: 'person', call }])
  })

  it.each<[string, unknown, Ask]>([
    ['tabs that are not a list', 'shown', person => person.list(tenant)],
    ['a tab with no hold', [{ ...listed[0], hold: undefined }], person => person.list(tenant)],
    ['a tab of no scope', [{ ...listed[0], scope: 1 }], person => person.list(tenant)],
    ['a tab with no address', [{ ...listed[0], url: null }], person => person.list(tenant)],
    ['a tab opened under no name', { kind: 'done' }, person => person.open(tenant, 's', opening)],
    ['a lock answered as an unlock', 'unlocked', person => person.lock(tenant, 't1')],
    ['a turn with no word of a notice', { scope: 's' }, person => person.take(tenant, 't1', null)],
    [
      'a card with no token',
      { ...cut, reply: { did: 'done', stopped: false } },
      person => person.giveBack(tenant, 't1', 'done'),
    ],
    ['a return with no word of a card', cut, person => person.giveBack(tenant, 't1', 'done')],
    ['a return to nobody', { reply: null }, person => person.giveBack(tenant, 't1', 'done')],
    ['input answered as a lock', cut, person => person.use(tenant, 't1', batch)],
  ])('takes %s as not known', async (_name, answer, ask) => {
    expect((await reach(answer, ask)).got).toEqual({ kind: 'unknown' })
  })

  it.each([
    [{ kind: 'absent' }, { kind: 'absent' }],
    [{ kind: 'unavailable', holderGone: true }, { kind: 'unavailable' }],
    [{ kind: 'unknown' }, { kind: 'unknown' }],
  ] as const)('passes on a seat that answered %o', async (answer, reached) => {
    const { seat } = seatAnswering(() => answer)
    expect(await personBrowser(seat).lock(tenant, 't1')).toEqual(reached)
  })

  it('has the holder do each to the instance it has, and nothing else', async () => {
    const calls: unknown[] = []
    const did =
      (name: string) =>
      (...given: unknown[]) => {
        calls.push([name, ...given])
        return name
      }
    const instance = {
      list: did('list'),
      openForPerson: did('open'),
      closeForPerson: did('close'),
      clearTenantIdentity: did('clear'),
      person: {
        take: did('take'),
        lock: did('lock'),
        unlock: did('unlock'),
        heard: did('heard'),
        giveBack: did('giveBack'),
        replied: did('replied'),
        use: did('use'),
        answer: did('answer'),
        handFile: did('handFile'),
      },
    } as unknown as BrowserInstance
    const asked: [PersonCall, unknown, unknown[]][] = [
      [{ kind: 'list' }, 'list', []],
      [{ kind: 'open', scope: 's', input: opening }, 'open', ['s', opening]],
      [{ kind: 'close', tab: 't' }, 'close', ['t']],
      [{ kind: 'take', tab: 't', returnAfterMs: 1 }, 'take', ['t', 1]],
      [{ kind: 'lock', tab: 't' }, 'lock', ['t']],
      [{ kind: 'unlock', tab: 't' }, 'unlock', ['t']],
      [{ kind: 'giveBack', tab: 't', did: 'done' }, 'giveBack', ['t', 'done']],
      [{ kind: 'replied', tab: 't', token: 'k', heard: false }, 'replied', ['t', 'k', false]],
      [{ kind: 'use', tab: 't', batch }, 'use', ['t', batch]],
      [{ kind: 'handFile', tab: 't', part }, 'handFile', ['t', part]],
      [{ kind: 'answer', tab: 't', ask: 2, answer: null }, 'answer', ['t', 2, null]],
      [{ kind: 'clearIdentity' }, 'clear', []],
    ]
    for (const [call, name, given] of asked) {
      expect(await personalAnswer(instance, call)).toBe(name)
      expect(calls.splice(0)).toEqual([[name, ...given]])
    }
    expect(
      await personalAnswer(instance, { kind: 'heard', tab: 't', notice: 'n', interrupted: true }),
    ).toBe('noted')
    expect(calls).toEqual([['heard', 't', 'n', true]])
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
