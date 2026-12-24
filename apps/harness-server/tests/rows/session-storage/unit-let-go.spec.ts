// When a session at rest is let go: what a worker answers its storage, and what it does once nobody watches.
import { Context } from '@deepseek-ai/cordis'
import {
  sessionDomainOf,
  type DomainRef,
  type LetGo,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdSessionUnit } from '../../../src/rows/session-storage/unit-holds.ts'
import { bindUnitLetGo, letGoOnceUnwatched } from '../../../src/rows/session-storage/unit-let-go.ts'
import { unitKeyOf } from '../../../src/unit-activity.ts'
import { UNIT_WATCHING_KEY, type UnitWatching } from '../../../src/unit-gate.ts'

const TENANT = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})
const UNIT = unitKeyOf(TENANT, 'ses_a')
const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT },
  transactionDomain: sessionDomainOf(TENANT, 'ses_a'),
}
const UNITS = Symbol.for('@omne-harness/sqlite-provider/units')
const IDLE_MS = 1_000

function world(watched: readonly string[] = []) {
  const eyes = new Set(watched)
  const listeners = new Set<(unit: string) => void>()
  const asked: DomainRef[] = []
  let reads = 0
  let goer: LetGo | undefined
  const storage = {
    database: {},
    read: async () => ((reads += 1), { kind: 'unavailable' }),
    [UNITS]: {
      letGo: (given: LetGo) => ((goer = given), () => (goer = undefined)),
      leaveNow: async (domain: DomainRef) => (asked.push(domain), true),
    },
  } as unknown as SqlStorage
  const ctx = new Context()
  const watching: UnitWatching = {
    watched: unit => eyes.has(unit),
    onUnwatched: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  return {
    ctx,
    storage,
    asked,
    eyes,
    listeners,
    watching,
    reads: () => reads,
    may: () => goer?.may(DOMAIN),
    stays: () => goer?.staysWhenIdle?.(DOMAIN),
    unwatch: () => {
      eyes.delete(UNIT)
      for (const each of listeners) each(UNIT)
    },
  }
}

const sessionOf = () => ({ tenant: TENANT, session: 'ses_a' })

describe('a session its storage would let go', () => {
  it('stays while somebody watches it, without a look at its work', async () => {
    const w = world([UNIT])
    w.ctx.provide(UNIT_WATCHING_KEY, w.watching)
    bindUnitLetGo(w.ctx, w.storage, sessionOf as never, null)
    expect(w.stays()).toBe(true)
    expect(w.reads()).toBe(0)
  })

  it('is judged by its work alone when nobody watches it, and before the entry is up', async () => {
    const unwatched = world()
    unwatched.ctx.provide(UNIT_WATCHING_KEY, unwatched.watching)
    for (const w of [unwatched, world([UNIT])]) {
      bindUnitLetGo(w.ctx, w.storage, sessionOf as never, null)
      expect(w.stays()).toBe(false)
      expect(await w.may()).toBe(false)
      expect(w.reads()).toBeGreaterThan(0)
    }
  })

  it('goes nowhere, unread, when this process never looked the session up', async () => {
    const w = world([UNIT])
    w.ctx.provide(UNIT_WATCHING_KEY, w.watching)
    bindUnitLetGo(w.ctx, w.storage, (() => undefined) as never, null)
    expect(w.stays()).toBe(false)
    expect(await w.may()).toBe(false)
    expect(w.reads()).toBe(0)
  })
})

describe('a session nobody watches any more', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  async function unwatching() {
    const w = world([UNIT])
    letGoOnceUnwatched(w.ctx, w.storage, IDLE_MS)
    w.ctx.provide(UNIT_WATCHING_KEY, w.watching)
    await vi.waitFor(() => expect(w.listeners.size).toBe(1))
    return w
  }

  it('is asked to leave once, when nobody came back for as long as a writer idles', async () => {
    const w = await unwatching()
    w.unwatch()
    vi.advanceTimersByTime(IDLE_MS / 2)
    w.unwatch()
    vi.advanceTimersByTime(IDLE_MS - 1)
    expect(w.asked).toEqual([])
    vi.advanceTimersByTime(1)
    expect(w.asked).toEqual([DOMAIN])
  })

  it('is left alone when somebody watches it again by then', async () => {
    const w = await unwatching()
    w.unwatch()
    w.eyes.add(UNIT)
    vi.advanceTimersByTime(IDLE_MS * 2)
    expect(w.asked).toEqual([])
  })

  it('is asked nothing once this process ends, nor told of it again', async () => {
    const w = await unwatching()
    w.unwatch()
    await w.ctx.fiber.dispose()
    expect(w.listeners.size).toBe(0)
    vi.advanceTimersByTime(IDLE_MS * 2)
    expect(w.asked).toEqual([])
  })
})

const OWNER = '{"organization":"org_let_go","account":"acc_let_go"}'

type Goer = Readonly<{ may(domain: DomainRef): Promise<boolean>; gone(domain: DomainRef): void }>

function bound(session: string) {
  let goer: Goer | undefined
  const storage = {
    [Symbol.for('@omne-harness/sqlite-provider/units')]: {
      letGo: (given: Goer) => {
        goer = given
        return () => undefined
      },
    },
  } as unknown as SqlStorage
  const domain: DomainRef = {
    scope: { kind: 'tenant', tenant: OWNER },
    transactionDomain: `session/${session}`,
  }
  const atRest = vi.fn(async () => true as const)
  const told: string[][] = []
  const root = new Context()
  bindUnitLetGo(
    root,
    storage,
    name => (name === domain.transactionDomain ? { tenant: OWNER, session } : undefined),
    units => told.push([...units]),
    atRest,
  )
  if (goer === undefined) throw new Error('no goer was registered')
  return { goer, domain, atRest, told }
}

it('a session unit that work of this process holds is not let go, and is not asked whether it rests', async () => {
  const { goer, domain, atRest } = bound('held-unit')
  const release = holdSessionUnit({ tenant: OWNER, session: 'held-unit' })
  expect(await goer.may(domain)).toBe(false)
  expect(atRest).not.toHaveBeenCalled()
  release()
  expect(await goer.may(domain)).toBe(true)
  expect(atRest).toHaveBeenCalledTimes(1)
})

it('a unit held twice stays until both holds are given back, and giving one back twice counts once', async () => {
  const { goer, domain } = bound('held-twice')
  const first = holdSessionUnit({ tenant: OWNER, session: 'held-twice' })
  const second = holdSessionUnit({ tenant: OWNER, session: 'held-twice' })
  first()
  first()
  expect(await goer.may(domain)).toBe(false)
  second()
  expect(await goer.may(domain)).toBe(true)
})

it('a hold on one session does not keep the unit of another', async () => {
  const { goer, domain, told } = bound('not-held')
  const release = holdSessionUnit({ tenant: OWNER, session: 'another-session' })
  expect(await goer.may(domain)).toBe(true)
  goer.gone(domain)
  expect(told).toEqual([[`${OWNER.toLowerCase()}/not-held`]])
  release()
})
