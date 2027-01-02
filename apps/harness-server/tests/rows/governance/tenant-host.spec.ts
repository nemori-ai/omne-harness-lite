import { describe, expect, it, vi } from 'vitest'
import { TenantGovernanceHost } from '../../../src/rows/governance/tenant-host.ts'
import { monotonicClock } from '../../../src/shutdown.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const DOMAIN = { name: 'tenant/one', scope: { kind: 'tenant', tenant: TENANT } }

type HostOptions = ConstructorParameters<typeof TenantGovernanceHost>[0]
type Assembly = ReturnType<HostOptions['prepare']>
type Opened = Awaited<ReturnType<Assembly['open']>>

const created = (close = vi.fn(async () => ({ kind: 'closed' as const }))) =>
  ({ kind: 'created', close, permissionBasis: undefined }) as unknown as Opened
const failedInstallation = (close = vi.fn(async () => ({ kind: 'closed' as const }))) =>
  ({
    kind: 'unavailable',
    owner: 'harness.tenant-governance',
    phase: 'installation',
    reason: 'tool installation adopt',
    close,
  }) as unknown as Opened
const failedStartup = () =>
  ({
    kind: 'unavailable',
    owner: 'harness.tenant-governance',
    phase: 'startup',
    reason: 'governance-startup unavailable',
  }) as unknown as Opened

function hostOver(results: readonly Opened[], extra: Partial<HostOptions> = {}) {
  const opens = vi.fn()
  let prepared = 0
  const host = new TenantGovernanceHost({
    domains: {
      lookup: async () => ({ kind: 'ready', domain: DOMAIN }),
    } as unknown as HostOptions['domains'],
    prepare() {
      const result = results[Math.min(prepared, results.length - 1)]
      prepared += 1
      return {
        destination: { seal: async () => ({ kind: 'unavailable' }) },
        open: async () => {
          opens()
          return result
        },
      } as unknown as Assembly
    },
    retryPauseMs: () => 0,
    ...extra,
  })
  return { host, opens, prepared: () => prepared }
}

it('opens the tenant again with a new assembly after an open that failed', async () => {
  const { host, opens, prepared } = hostOver([failedStartup(), created()])
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(opens).toHaveBeenCalledTimes(2)
  expect(prepared()).toBe(2)
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(opens).toHaveBeenCalledTimes(2)
})

it('closes what a failed installation still holds before the next attempt', async () => {
  const close = vi.fn(async () => ({ kind: 'closed' as const }))
  const { host } = hostOver([failedInstallation(close), created()])
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(close).not.toHaveBeenCalled()
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(close).toHaveBeenCalledTimes(1)
})

it('answers unavailable without another attempt until the pause after a failure is over', async () => {
  let now = 1000
  const { host, opens } = hostOver([failedStartup(), created()], {
    retryPauseMs: failures => (failures === 1 ? 5000 : 0),
    now: () => now,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  now += 4999
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(opens).toHaveBeenCalledTimes(1)
  now += 1
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(opens).toHaveBeenCalledTimes(2)
})

it('lengthens the pause with every failure in a row and reports each one', async () => {
  let now = 0
  const pauses: number[] = []
  const reports: string[] = []
  const { host } = hostOver([failedStartup(), failedStartup(), failedStartup(), created()], {
    retryPauseMs: failures => {
      pauses.push(failures)
      return 10
    },
    now: () => now,
    report: failure => reports.push(`${failure.phase}/${failure.reason}/${failure.failures}`),
  })
  for (let round = 0; round < 3; round += 1) {
    expect(await host.runtime(TENANT)).toBeUndefined()
    now += 10
  }
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(pauses).toEqual([1, 2, 3])
  expect(reports).toEqual([
    'startup/governance-startup unavailable/1',
    'startup/governance-startup unavailable/2',
    'startup/governance-startup unavailable/3',
  ])
})

it('shares one attempt between callers that arrive while it is in flight', async () => {
  const { host, opens } = hostOver([created()])
  const [first, second] = await Promise.all([host.runtime(TENANT), host.runtime(TENANT)])
  expect(first).toBe(second)
  expect(opens).toHaveBeenCalledTimes(1)
})

it('closes the open runtime and what a failed installation holds when the host closes', async () => {
  const closeOpen = vi.fn(async () => ({ kind: 'closed' as const }))
  const open = hostOver([created(closeOpen)])
  await open.host.runtime(TENANT)
  expect(await open.host.close(monotonicClock.now() + 1000)).toEqual({ kind: 'settled' })
  expect(closeOpen).toHaveBeenCalledTimes(1)

  const closeFailed = vi.fn(async () => ({ kind: 'closed' as const }))
  const failed = hostOver([failedInstallation(closeFailed)])
  await failed.host.runtime(TENANT)
  expect(await failed.host.close(monotonicClock.now() + 1000)).toEqual({ kind: 'settled' })
  expect(closeFailed).toHaveBeenCalledTimes(1)
  expect(await failed.host.runtime(TENANT)).toBeUndefined()
})

it('closes many tenants a few at a time: the time one close may take is not spent waiting behind the others', async () => {
  const waitsBehind = 10
  let line: Promise<void> = Promise.resolve()
  let ahead = 0
  // The store writes one close after another, and a close gives up once too many are before it.
  const close = vi.fn(async () => {
    if (ahead >= waitsBehind) return { kind: 'pending' as const, phase: 'isolation', inFlight: 0 }
    ahead += 1
    line = line.then(() => new Promise<void>(done => setImmediate(done)))
    await line
    ahead -= 1
    return { kind: 'closed' as const }
  })
  const { host } = hostOver([created(close as never)], {
    domains: {
      lookup: async ({ tenant }: { tenant: string }) => ({
        kind: 'ready',
        domain: { name: tenant, scope: { kind: 'tenant', tenant } },
      }),
    } as unknown as HostOptions['domains'],
  })
  const tenants = Array.from({ length: 40 }, (_, at) => TENANT.replace(/.."\}$/u, `${at + 10}"}`))
  await Promise.all(tenants.map(tenant => host.runtime(tenant)))
  expect(await host.close(monotonicClock.now() + 10_000)).toEqual({ kind: 'settled' })
  expect(close).toHaveBeenCalledTimes(tenants.length)
})

it('closes again, while there is time, a runtime whose store was away for a moment', async () => {
  const close = vi.fn(async () =>
    close.mock.calls.length < 3
      ? { kind: 'pending' as const, phase: 'isolation', inFlight: 0 }
      : { kind: 'closed' as const },
  )
  const { host } = hostOver([created(close as never)])
  await host.runtime(TENANT)
  expect(await host.close(monotonicClock.now() + 5000)).toEqual({ kind: 'settled' })
  expect(close).toHaveBeenCalledTimes(3)
})

it('says at which step the runtimes that did not close stand', async () => {
  const stuck = vi.fn(async () => ({ kind: 'pending' as const, phase: 'calls', inFlight: 2 }))
  const { host } = hostOver([created(stuck as never)])
  await host.runtime(TENANT)
  expect(await host.close(monotonicClock.now() + 1000)).toEqual({
    kind: 'incomplete',
    detail: '1 governance runtime(s) retain closing responsibility: calls',
  })
})

function lookupOf(...answers: readonly object[]) {
  const lookup = vi.fn(
    async () => answers[Math.min(lookup.mock.calls.length - 1, answers.length - 1)],
  )
  return lookup as unknown as HostOptions['domains']['lookup'] & typeof lookup
}
const READY = { kind: 'ready', domain: DOMAIN }

it('says it halted as soon as it is told to close, while an opening is still in flight', async () => {
  let release = (): void => {}
  const held = new Promise<void>(done => (release = done))
  const { host } = hostOver([], {
    prepare: () =>
      ({
        destination: { seal: async () => ({ kind: 'unavailable' }) },
        open: async () => (await held, created()),
      }) as unknown as Assembly,
  })
  const opening = host.runtime(TENANT)
  expect(host.halted).toBe(false)
  const closing = host.close(monotonicClock.now() + 1000)
  expect(host.halted).toBe(true)
  release()
  expect(await opening).toBeUndefined()
  expect(await closing).toEqual({ kind: 'settled' })
})

it('answers undefined without a report or a pause for a tenant that was never registered', async () => {
  const lookup = lookupOf({ kind: 'unregistered' }, READY)
  const report = vi.fn()
  const { host } = hostOver([created()], {
    domains: { lookup },
    report,
    retryPauseMs: () => 60_000,
    now: () => 0,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(report).not.toHaveBeenCalled()
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(lookup).toHaveBeenCalledTimes(2)
})

it('reports a lookup that cannot be read and prepares again after the pause', async () => {
  let now = 0
  const lookup = lookupOf({ kind: 'unavailable', diagnostic: 'directory down' }, READY)
  const reports: object[] = []
  const { host } = hostOver([created()], {
    domains: { lookup },
    report: failure => reports.push(failure),
    retryPauseMs: () => 500,
    now: () => now,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(reports).toEqual([
    { tenantRef: TENANT, phase: 'lookup', reason: 'directory down', failures: 1, againInMs: 500 },
  ])
  now += 500
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(lookup).toHaveBeenCalledTimes(2)
})

it('reports a prepare that throws and prepares again after the pause', async () => {
  let now = 0
  let calls = 0
  const reports: object[] = []
  const { host } = hostOver([created()], {
    prepare() {
      calls += 1
      if (calls === 1) throw new Error('governance principal unavailable')
      return { destination: {}, open: async () => created() } as unknown as Assembly
    },
    report: failure => reports.push(failure),
    retryPauseMs: () => 500,
    now: () => now,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(reports).toEqual([
    { tenantRef: TENANT, phase: 'prepare', reason: 'threw', failures: 1, againInMs: 500 },
  ])
  now += 500
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
  expect(calls).toBe(2)
})

it('does not ask the directory again while the pause after a failed lookup lasts', async () => {
  let now = 0
  const lookup = lookupOf({ kind: 'unavailable', diagnostic: 'directory down' }, READY)
  const { host } = hostOver([created()], {
    domains: { lookup },
    retryPauseMs: () => 500,
    now: () => now,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  now += 499
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(await host.settings(TENANT)).toBeUndefined()
  expect(lookup).toHaveBeenCalledTimes(1)
})

function withSettings(opened: Opened) {
  const settings = { read: vi.fn(), writer: { write: vi.fn() } }
  return {
    settings,
    prepare: () =>
      ({
        destination: {},
        settings,
        open: async () => opened,
      }) as unknown as Assembly,
  }
}

it('registers the domain of an unregistered tenant before it opens the settings of the tenant', async () => {
  let registered = false
  const lookup = vi.fn(async () => (registered ? READY : { kind: 'unregistered' }))
  const ensure = vi.fn(async () => {
    registered = true
    return { kind: 'ready' as const }
  })
  const { settings, prepare } = withSettings(created())
  const { host } = hostOver([], {
    domains: { lookup } as unknown as HostOptions['domains'],
    registration: () => ({ ensure }),
    prepare,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(ensure).not.toHaveBeenCalled()
  expect(await host.settings(TENANT)).toBe(settings)
  expect(ensure).toHaveBeenCalledWith({ tenant: TENANT })
})

it.each([
  ['answers unavailable', async () => ({ kind: 'unavailable' as const, diagnostic: 'stopping' })],
  [
    'throws',
    async () => {
      throw new Error('registration transport failure')
    },
  ],
] as const)(
  'answers no settings and opens nothing when the registration %s',
  async (_name, ensure) => {
    const opens = vi.fn()
    const { host } = hostOver([created()], {
      domains: { lookup: async () => READY } as unknown as HostOptions['domains'],
      registration: () => ({ ensure }),
      prepare: () =>
        ({
          destination: {},
          open: async () => {
            opens()
            return created()
          },
        }) as unknown as Assembly,
    })
    expect(await host.settings(TENANT)).toBeUndefined()
    expect(opens).not.toHaveBeenCalled()
  },
)

it('registers a tenant its holder is to work for and the directory does not list yet, and opens it at once', async () => {
  let registered = false
  const ensure = vi.fn(async () => {
    registered = true
    return { kind: 'ready' as const }
  })
  const { host, opens } = hostOver([created()], {
    domains: {
      lookup: async () =>
        registered ? { kind: 'ready', domain: DOMAIN } : { kind: 'unregistered' },
    } as unknown as HostOptions['domains'],
    registration: () => ({ ensure }),
  })
  expect(await host.runtimeAtOnce(TENANT)).toBeUndefined()
  expect(await host.runtimeOfHeld(TENANT)).toMatchObject({ kind: 'created' })
  expect(await host.runtimeOfHeld(TENANT)).toMatchObject({ kind: 'created' })
  expect([ensure.mock.calls.length, opens.mock.calls.length]).toEqual([1, 1])
})

it('opens a registered tenant as before when no registration is mounted', async () => {
  const { settings, prepare } = withSettings(created())
  const { host } = hostOver([], { registration: () => undefined, prepare })
  expect(await host.settings(TENANT)).toBe(settings)
})

it('opens a reader anew, in the same call, once that reader says the provider opened the tenant on another epoch', async () => {
  const stale = vi.fn(async () => ({ kind: 'closed' as const }))
  let moved = false
  const reader = {
    kind: 'created',
    close: stale,
    permissionBasis: undefined,
    superseded: async () => moved,
  } as unknown as Opened
  const current = created()
  const { host, prepared } = hostOver([reader, current])
  expect(await host.runtime(TENANT)).toBe(reader)
  expect(await host.runtime(TENANT)).toBe(reader)
  expect(prepared()).toBe(1)
  moved = true
  expect(await host.runtime(TENANT)).toBe(current)
  expect([prepared(), stale.mock.calls.length]).toEqual([2, 1])
  expect(await host.runtime(TENANT)).toBe(current)
  expect(prepared()).toBe(2)
})

it('answers unavailable, and counts no failure of its own, while a superseded reader finds no open scope to follow', async () => {
  const reports: unknown[] = []
  const reader = {
    kind: 'created',
    close: async () => ({ kind: 'closed' as const }),
    permissionBasis: undefined,
    superseded: async () => true,
  } as unknown as Opened
  const { host } = hostOver([reader, failedStartup(), created()], {
    report: failure => reports.push(failure.failures),
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(reports).toEqual([1])
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
})

it('opens a tenant whose scope was absent again at once when it is refreshed: its writer may have opened it since', async () => {
  let now = 1000
  const { host, opens } = hostOver([failedStartup(), created()], {
    retryPauseMs: () => 60_000,
    now: () => now,
  })
  expect(await host.runtime(TENANT)).toBeUndefined()
  now += 10
  expect(await host.runtime(TENANT)).toBeUndefined()
  expect(opens).toHaveBeenCalledTimes(1)
  await host.refresh(TENANT)
  expect(opens).toHaveBeenCalledTimes(2)
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
})

it('has a reader that was left behind looked at again when the tenant is refreshed, and opens it anew', async () => {
  let left = true
  const suspected = vi.fn()
  const reader = (() => {
    let suspicious = false
    return {
      kind: 'created',
      mode: 'reader',
      close: vi.fn(async () => ({ kind: 'closed' as const })),
      suspect: () => {
        suspected()
        suspicious = true
      },
      superseded: async () => suspicious && left,
    }
  })() as unknown as Opened
  const { host, opens } = hostOver([reader, created()])
  expect(await host.runtime(TENANT)).toMatchObject({ mode: 'reader' })
  await host.refresh(TENANT)
  expect(suspected).toHaveBeenCalledTimes(1)
  expect(opens).toHaveBeenCalledTimes(2)
  left = false
  expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
})

it('opens nothing when it refreshes a tenant this process never asked for', async () => {
  const { host, opens } = hostOver([created()])
  await host.refresh(TENANT)
  await host.refreshAll()
  expect(opens).not.toHaveBeenCalled()
})

it('opens anew, as the provider, what it keeps as a reader of a tenant whose unit came to this process; a provider stays', async () => {
  const closed = vi.fn(async () => ({ kind: 'closed' as const }))
  const as = (mode: string, close = vi.fn(async () => ({ kind: 'closed' as const }))) =>
    ({ kind: 'created', mode, close, permissionBasis: undefined }) as unknown as Opened
  const { host, opens, prepared } = hostOver([as('reader', closed), as('provider')])
  expect(await host.runtime(TENANT)).toMatchObject({ mode: 'reader' })
  host.claimed(TENANT)
  expect(await host.runtime(TENANT)).toMatchObject({ mode: 'provider' })
  expect(closed).toHaveBeenCalledTimes(1)
  host.claimed(TENANT)
  expect(await host.runtime(TENANT)).toMatchObject({ mode: 'provider' })
  expect([opens.mock.calls.length, prepared()]).toEqual([2, 2])
})

it('opens a tenant whose unit came to this process while it was being opened as a reader anew at once', async () => {
  const as = (mode: string) =>
    ({
      kind: 'created',
      mode,
      close: async () => ({ kind: 'closed' as const }),
      permissionBasis: undefined,
    }) as unknown as Opened
  const { host, prepared } = hostOver([as('reader'), as('provider')])
  const opening = host.runtime(TENANT)
  host.claimed(TENANT)
  expect(await opening).toMatchObject({ mode: 'provider' })
  expect(prepared()).toBe(2)
})

describe('a tenant that another process holds and has not opened yet', () => {
  const notYet = () =>
    ({
      kind: 'unavailable',
      owner: 'harness.tenant-governance',
      phase: 'startup',
      reason: 'the governance scope is absent: worker-1 holds the tenant and has not opened it',
      holderOpens: true,
    }) as unknown as Opened
  const reader = () =>
    ({
      kind: 'created',
      mode: 'reader',
      close: async () => ({ kind: 'closed' as const }),
      permissionBasis: undefined,
    }) as unknown as Opened
  const provider = () => ({ ...reader(), mode: 'provider' }) as unknown as Opened
  const turns = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate)
  }
  const reported = () => {
    const reports: string[] = []
    return {
      reports,
      report: ({ phase, reason }: { phase: string; reason: string }) =>
        void reports.push(`${phase}: ${reason}`),
    }
  }

  it('is waited for, by whoever asks, until a commit of its holder tells that it is open: that is no failure', async () => {
    const { reports, report } = reported()
    const { host, opens } = hostOver([notYet(), notYet(), reader()], {
      report,
      holderWaitMs: 60_000,
      retryPauseMs: () => 60_000,
    })
    const first = host.runtime(TENANT)
    await turns()
    const second = host.runtime(TENANT)
    await turns()
    expect(opens).toHaveBeenCalledTimes(1)
    await host.refresh(TENANT)
    expect(opens).toHaveBeenCalledTimes(2)
    await host.refresh(TENANT)
    expect([await first, await second]).toMatchObject([{ mode: 'reader' }, { mode: 'reader' }])
    expect(opens).toHaveBeenCalledTimes(3)
    expect(reports).toEqual([])
  })

  it('is looked at again when the commit is told of while it is being looked at', async () => {
    const looked = Promise.withResolvers<Opened>()
    const results = [looked.promise, Promise.resolve(reader())]
    const { host } = hostOver([], {
      holderWaitMs: 60_000,
      prepare: () =>
        ({
          destination: { seal: async () => ({ kind: 'unavailable' }) },
          open: () => results.shift(),
        }) as unknown as Assembly,
    })
    const asked = host.runtime(TENANT)
    await turns()
    const told = host.refresh(TENANT)
    await turns()
    looked.resolve(notYet())
    await told
    expect(await asked).toMatchObject({ mode: 'reader' })
  })

  it('is looked at once more at a limit and given up on, which is one failure: nobody waits again until it was open', async () => {
    const { reports, report } = reported()
    let now = 0
    const { host, opens } = hostOver([notYet(), notYet(), notYet(), reader()], {
      report,
      holderWaitMs: 20,
      retryPauseMs: () => 1000,
      now: () => now,
    })
    expect(await Promise.all([host.runtime(TENANT), host.runtime(TENANT)])).toEqual([
      undefined,
      undefined,
    ])
    expect(reports).toEqual([
      'startup: the governance scope is absent: worker-1 holds the tenant and has not opened it',
    ])
    expect(await host.runtime(TENANT)).toBeUndefined()
    expect(opens).toHaveBeenCalledTimes(2)
    now = 1000
    expect(await host.runtime(TENANT)).toBeUndefined()
    expect([opens.mock.calls.length, reports.length]).toEqual([3, 2])
    await host.refresh(TENANT)
    expect(await host.runtime(TENANT)).toMatchObject({ mode: 'reader' })
  })

  it('is opened by the last look at the limit when nothing told of it', async () => {
    const { reports, report } = reported()
    const { host } = hostOver([notYet(), reader()], { report, holderWaitMs: 20 })
    expect(await host.runtime(TENANT)).toMatchObject({ mode: 'reader' })
    expect(reports).toEqual([])
  })

  it('is opened here, as its provider, once its unit came to this process', async () => {
    const { host } = hostOver([notYet(), provider()], { holderWaitMs: 60_000 })
    const asked = host.runtime(TENANT)
    await turns()
    host.claimed(TENANT)
    expect(await asked).toMatchObject({ mode: 'provider' })
  })

  it('is waited for no longer once this process closes', async () => {
    const { host } = hostOver([notYet()], { holderWaitMs: 60_000 })
    const asked = host.runtime(TENANT)
    await turns()
    expect(await host.close(monotonicClock.now() + 1000)).toEqual({ kind: 'settled' })
    expect(await asked).toBeUndefined()
  })

  it('is waited for no longer from the moment the server is to stop, before this row is its turn', async () => {
    const { host, opens } = hostOver([notYet()], { holderWaitMs: 60_000 })
    const asked = host.runtime(TENANT)
    await turns()
    host.waitNoMore()
    expect(await asked).toBeUndefined()
    expect(await host.runtime(TENANT)).toBeUndefined()
    expect(opens).toHaveBeenCalledTimes(1)
  })

  it('holds up nobody who only looks: the beat over the tenants and the queue that opens them go on to the next', async () => {
    const { host } = hostOver([notYet(), reader()], { holderWaitMs: 60_000 })
    expect(await host.runtimeAtOnce(TENANT)).toBeUndefined()
    await host.refresh(TENANT)
    expect(await host.runtimeAtOnce(TENANT)).toMatchObject({ mode: 'reader' })
  })
})

describe('what is opened anew while a call it took is under way', () => {
  type Seal = ReturnType<HostOptions['prepare']>['destination']['seal']
  const reservation = { binding: { scopeRef: TENANT } } as unknown as Parameters<Seal>[0]
  const turns = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate)
  }

  /** Each opening seals under its own name, and its close waits for the calls it took. */
  function openings(...kinds: readonly ('reader' | 'provider' | 'not installed')[]) {
    const sealed: string[] = []
    const calls = new Map<number, Promise<unknown>>()
    const state = { left: false, closes: [] as string[], storage: true, prepares: 0 }
    const lookup = vi.fn(async () => ({ kind: 'ready', domain: DOMAIN }))
    const host = new TenantGovernanceHost({
      domains: { lookup } as unknown as HostOptions['domains'],
      retryPauseMs: () => 0,
      prepare: () => {
        const at = state.prepares
        state.prepares += 1
        const kind = kinds[at] ?? 'provider'
        const close = async () => {
          await calls.get(at)
          state.closes.push(`${String(at)}${state.storage ? '' : ' pending'}`)
          return state.storage
            ? { kind: 'closed' }
            : { kind: 'pending', phase: 'isolation', inFlight: 0 }
        }
        const opened =
          kind === 'not installed'
            ? { kind: 'unavailable', phase: 'installation', reason: 'adopt', close }
            : { kind: 'created', mode: kind, close, superseded: async () => at === 0 && state.left }
        return {
          destination: {
            seal: async () => {
              sealed.push(String(at))
              return state.storage
                ? { kind: 'terminal' }
                : { kind: 'unavailable', diagnostic: 'away' }
            },
          },
          open: async () => opened,
        } as unknown as Assembly
      },
    })
    /** A call the opening took, which seals what it reserved once it is let go on. */
    const call = (at: number) => {
      const held = Promise.withResolvers<void>()
      const answer = held.promise.then(() => host.destination.seal(reservation))
      calls.set(at, answer)
      return { goOn: () => held.resolve(), answer }
    }
    return { host, sealed, state, call, lookup }
  }

  it('closes, for its call seals with it and not with the one that comes after: nobody waits in a ring', async () => {
    const { host, sealed, state, call } = openings('reader', 'reader')
    await host.runtime(TENANT)
    const read = call(0)
    state.left = true
    const again = host.runtime(TENANT)
    await turns()
    expect(state.prepares).toBe(1)
    read.goOn()
    expect(await read.answer).toEqual({ kind: 'terminal' })
    expect(await again).toMatchObject({ kind: 'created' })
    expect([sealed, state.closes, state.prepares]).toEqual([['0'], ['0'], 2])
  })

  it('has the one after it seal what comes once it closed: nothing is left unsealed for want of an opening', async () => {
    const { host, sealed, state, lookup } = openings('reader', 'reader')
    await host.runtime(TENANT)
    state.left = true
    const found = Promise.withResolvers<void>()
    lookup.mockImplementationOnce(async () => {
      await found.promise
      return { kind: 'ready', domain: DOMAIN }
    })
    const again = host.runtime(TENANT)
    await turns()
    expect(state.closes).toEqual(['0'])
    const late = host.destination.seal(reservation)
    await turns()
    expect(sealed).toEqual([])
    found.resolve()
    expect(await late).toEqual({ kind: 'terminal' })
    await again
    expect(sealed).toEqual(['1'])
  })

  it('opens again after an installation that failed while a write of it still has to be sealed', async () => {
    const { host, sealed, state, call } = openings('not installed', 'provider')
    expect(await host.runtime(TENANT)).toBeUndefined()
    const write = call(0)
    const again = host.runtime(TENANT)
    await turns()
    write.goOn()
    expect(await again).toMatchObject({ mode: 'provider' })
    expect([sealed, state.closes]).toEqual([['0'], ['0']])
  })

  it('keeps what it could not close while the store was away, and opens anew once it is back', async () => {
    const { host, sealed, state, call } = openings('reader', 'reader')
    await host.runtime(TENANT)
    const read = call(0)
    Object.assign(state, { left: true, storage: false })
    const again = host.runtime(TENANT)
    await turns()
    read.goOn()
    expect(await read.answer).toMatchObject({ kind: 'unavailable' })
    expect(await again).toBeUndefined()
    expect([state.closes, state.prepares]).toEqual([['0 pending'], 1])
    await host.destination.seal(reservation)
    state.storage = true
    expect(await host.runtime(TENANT)).toMatchObject({ kind: 'created' })
    expect([sealed, state.closes, state.prepares]).toEqual([['0', '0'], ['0 pending', '0'], 2])
  })

  it('closes with the host as well, in the middle of being opened anew', async () => {
    const { host, state, call } = openings('reader', 'reader')
    await host.runtime(TENANT)
    const read = call(0)
    state.left = true
    const again = host.runtime(TENANT)
    await turns()
    const closing = host.close(monotonicClock.now() + 5_000)
    await turns()
    read.goOn()
    expect(await closing).toEqual({ kind: 'settled' })
    expect(await again).toBeUndefined()
  })
})
