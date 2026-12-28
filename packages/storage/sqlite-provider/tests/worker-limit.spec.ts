// The Worker slots of a provider while its limit changes, with real Workers.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateConfig } from '../src/config.ts'
import type { WorkerSlots } from '../src/index.ts'
import { advance, gate, stillPending, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  commitRequest,
  defaultConfig,
  identity,
  kindOf,
  leases,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace)
  leases.admitted.length = 0
  leases.released = 0
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

type Limited = Provider & Readonly<{ workers: WorkerSlots }>
const roomy = { maxWorkers: 6, reservedWriterSlots: 1, maxReadWorkersPerDomain: 1 }
const domainOf = (index: number): string => `domain-${String(index)}`
const liveWorkers = (): number => leases.admitted.length - leases.released

async function held(provider: Provider, domain?: string) {
  const entered = gate(workspace.root)
  const result = provider.storage.read(readRequest('held', { gate: entered.path }, domain))
  await entered.entered()
  return { gate: entered, result }
}

const limited = async (config: Parameters<typeof readyProvider>[2]): Promise<Limited> =>
  (await readyProvider(workspace, built, config)) as Limited

const commit = (domain: string, key: string) =>
  commitRequest(built, { identity: identity({ transactionDomain: domain, operationKey: key }) })

async function register(provider: Provider, index: number): Promise<string> {
  const domain = domainOf(index)
  const registered = await provider.storage.registerCombination(
    registration(built, { transactionDomain: domain }),
  )
  expect(kindOf(registered)).toBe('registered')
  return domain
}

describe('the Worker slots of a provider, changed while it runs', () => {
  it('tells its limit and the Workers it has, and that nothing waited for a slot', async () => {
    const provider = await limited(roomy)
    await register(provider, 0)
    expect(provider.workers.state()).toEqual({ limit: 6, used: liveWorkers(), waiting: 0 })
    expect(liveWorkers()).toBeGreaterThan(1)
  })

  it('keeps to a limit lowered while it runs: Workers at rest leave until it fits, and later work stays within it', async () => {
    const provider = await limited(roomy)
    const domains = [0, 1, 2, 3].map(index => register(provider, index))
    const named = await Promise.all(domains)
    expect(liveWorkers()).toBeGreaterThan(3)
    await provider.workers.limit(3)
    expect(provider.workers.state()).toEqual({ limit: 3, used: 3, waiting: 0 })
    expect(liveWorkers()).toBe(3)
    let most = 0
    for (const domain of named) {
      expect(kindOf(await provider.storage.commit(commit(domain, 'lowered')))).toBe('committed')
      most = Math.max(most, liveWorkers())
    }
    expect(most).toBeLessThanOrEqual(3)
  })

  it('uses a limit raised again', async () => {
    const provider = await limited(roomy)
    const named = await Promise.all([0, 1, 2, 3].map(index => register(provider, index)))
    await provider.workers.limit(2)
    expect(liveWorkers()).toBe(2)
    await provider.workers.limit(6)
    for (const domain of named)
      expect(kindOf(await provider.storage.commit(commit(domain, 'raised')))).toBe('committed')
    expect(liveWorkers()).toBeGreaterThan(2)
    expect(provider.workers.state().limit).toBe(6)
  })

  it('counts readers against a lowered limit: a read makes room before its reader starts, and so does a writer', async () => {
    const provider = await limited(roomy)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    const [first] = await Promise.all([register(provider, 0), register(provider, 1)])
    expect(provider.workers.state()).toEqual({ limit: 6, used: 4, waiting: 0 })
    expect(liveWorkers()).toBe(4)
    await provider.workers.limit(3)
    expect(provider.workers.state().waiting).toBe(0)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect(liveWorkers()).toBeLessThanOrEqual(3)
    expect(provider.workers.state().waiting).toBe(1)
    expect(kindOf(await provider.storage.commit(commit(first!, 'beside a reader')))).toBe(
      'committed',
    )
    expect(liveWorkers()).toBeLessThanOrEqual(3)
    expect(summary(await provider.storage.read(readRequest('page')))).toBe('read')
    expect(summary(await provider.storage.read(readRequest('page', {}, first)))).toBe('read')
    expect(liveWorkers()).toBeLessThanOrEqual(3)
  })

  it('reads through the writer of a domain when no slot is left for a reader, and takes no reader from another domain', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 4 })
    const named = await Promise.all([register(provider, 0), register(provider, 1)])
    for (let round = 0; round < 3; round += 1)
      for (const domain of [undefined, ...named])
        expect(summary(await provider.storage.read(readRequest('page', {}, domain)))).toBe('read')
    const started = provider.control.readings().readers?.map(({ opened }) => opened)
    expect(started).toEqual([1])
    expect(liveWorkers()).toBe(4)
    // It still tells that a reader found no slot, so that the limit may rise.
    expect(provider.workers.state()).toEqual({ limit: 4, used: 4, waiting: 1 })
  })

  it('takes the idle reader of another domain for a domain that has neither a reader nor a writer', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 3, writerIdleMs: 1000 })
    const named = await Promise.all([register(provider, 0), register(provider, 1)])
    advance(1000)
    await until(() => liveWorkers() === 0)
    for (const domain of [undefined, ...named])
      expect(summary(await provider.storage.read(readRequest('page', {}, domain)))).toBe('read')
    const started = provider.control.readings().readers?.map(({ opened }) => opened)
    expect(started).toEqual([1, 1, 1])
    expect(liveWorkers()).toBe(2)
  })

  it('lets a read wait for the reader its domain has rather than take the reader of another domain for a second', async () => {
    const two = { ...roomy, maxReadWorkersPerDomain: 2, writerIdleMs: 1000 }
    const provider = await limited({ ...two, maxWorkers: 3 })
    const other = await register(provider, 0)
    advance(1000)
    await until(() => liveWorkers() === 0)
    expect(summary(await provider.storage.read(readRequest('page', {}, other)))).toBe('read')
    const first = await held(provider)
    const second = provider.storage.read(readRequest('page'))
    await stillPending(second)
    expect(liveWorkers()).toBe(2)
    first.gate.open()
    expect([summary(await first.result), summary(await second)]).toEqual(['read', 'read'])
    const started = provider.control.readings().readers?.map(({ opened }) => opened)
    expect(started).toEqual([1, 1])
  })

  it('keeps the Workers whose work is under way when the limit falls below them, keeps readers out of the slots kept for writers, and starts a waiting reader once the limit rises', async () => {
    const provider = await limited(roomy)
    const named = await Promise.all([register(provider, 0), register(provider, 1)])
    const reads = [
      await held(provider),
      await held(provider, named[0]),
      await held(provider, named[1]),
    ]
    expect(provider.workers.state()).toEqual({ limit: 6, used: 6, waiting: 0 })
    await provider.workers.limit(2)
    expect(provider.workers.state()).toEqual({ limit: 2, used: 3, waiting: 0 })
    reads[0]?.gate.open()
    expect(summary((await reads[0]?.result)!)).toBe('read')
    expect(liveWorkers()).toBe(3)
    await provider.workers.limit(2)
    expect(liveWorkers()).toBe(2)
    await provider.workers.limit(3)
    const waiting = provider.storage.read(readRequest('page'))
    await stillPending(waiting)
    expect(liveWorkers()).toBe(2)
    await provider.workers.limit(6)
    expect(summary(await waiting)).toBe('read')
    for (const read of reads.slice(1)) read.gate.open()
    await Promise.all(reads.map(read => read.result))
  })

  it('counts each writer that found no free slot once, however often it had to wait', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 3 })
    await register(provider, 0)
    await register(provider, 1)
    provider.workers.state()
    await Promise.all([register(provider, 2), register(provider, 3)])
    expect(provider.workers.state().waiting).toBe(2)
  })

  it('tells once of a writer that found no free slot, though room was made for it', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 2 })
    await register(provider, 0)
    expect(provider.workers.state().waiting).toBe(0)
    await register(provider, 1)
    expect(provider.workers.state()).toEqual({ limit: 2, used: 2, waiting: 1 })
    expect(provider.workers.state().waiting).toBe(0)
  })

  it('takes no limit below the slots kept for writers and one more, and none above its own most', async () => {
    const provider = await limited(roomy)
    await provider.workers.limit(0)
    expect(provider.workers.state().limit).toBe(2)
    await provider.workers.limit(99)
    expect(provider.workers.state().limit).toBe(6)
  })
})

describe('slots kept for readers', () => {
  it('leave writers the limit less those slots', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 4, reservedReaderSlots: 2 })
    let most = liveWorkers()
    for (const index of [0, 1, 2, 3]) {
      const domain = await register(provider, index)
      expect(kindOf(await provider.storage.commit(commit(domain, 'kept')))).toBe('committed')
      most = Math.max(most, liveWorkers())
    }
    expect(most).toBeLessThanOrEqual(2)
  })

  it.each([
    ['as many as leave writers none', { reservedReaderSlots: 3 }, 'reservedReaderSlots'],
    ['a count below none', { reservedReaderSlots: -1 }, 'reservedReaderSlots'],
    ['a minimum stay that is no whole number', { writerMinStayMs: 1.5 }, 'writerMinStayMs'],
    ['a slot wait that is no whole number', { slotWaitMs: 1.5 }, 'slotWaitMs'],
    ['a slot wait shorter than the lock wait', { slotWaitMs: 100, lockWaitMs: 5000 }, 'slotWaitMs'],
  ])('are refused in a config that states %s', (_name, stated, field) => {
    const judged = validateConfig({
      ...defaultConfig(workspace.storageRoot),
      maxWorkers: 4,
      reservedWriterSlots: 1,
      maxReadWorkersPerDomain: 1,
      ...stated,
    })
    expect(judged.kind).toBe('invalid')
    expect(JSON.stringify(judged)).toContain(field)
  })
})

describe('the rule between the slots kept for readers, those kept for writers and the most', () => {
  const stated = (more: object) =>
    validateConfig({
      ...defaultConfig(workspace.storageRoot),
      maxWorkers: 4,
      reservedWriterSlots: 1,
      maxReadWorkersPerDomain: 1,
      ...more,
    })
  const fields = (more: object): string[] => {
    const judged = stated(more)
    return judged.kind === 'invalid' ? judged.problems.map(problem => problem.field) : []
  }

  it('is named once, by its field and its rule, when only it is broken', () => {
    expect(stated({ reservedReaderSlots: 3 })).toEqual({
      kind: 'invalid',
      problems: [
        {
          field: 'reservedReaderSlots',
          rule: 'reservedReaderSlots + reservedWriterSlots < maxWorkers',
        },
      ],
    })
    expect(fields({ reservedReaderSlots: '3' })).toEqual(['reservedReaderSlots'])
  })

  it('is not judged when one of the numbers it relates is itself refused', () => {
    expect(fields({ maxWorkers: 0, reservedReaderSlots: 1 })).not.toContain('reservedReaderSlots')
    expect(fields({ reservedWriterSlots: -1, reservedReaderSlots: 5 })).not.toContain(
      'reservedReaderSlots',
    )
  })
})

describe('a domain waiting for the seat of another', () => {
  const owner = (name: string): string => `session/tenant-a/${name}`
  const registerOwner = (provider: Provider, name: string) =>
    provider.storage.registerCombination(registration(built, { transactionDomain: owner(name) }))
  const marked = (provider: Provider): number =>
    provider.control.readings().writers?.reduce((sum, item) => sum + item.marked, 0) ?? 0
  /** Two seats, both held by a domain that came back twice in a row within the least stay of being taken back; three is out. */
  async function cameBack(provider: Provider): Promise<void> {
    for (const name of ['one', 'two', 'three', 'one', 'two', 'three', 'one', 'two'])
      expect((await registerOwner(provider, name)).kind).toBe('registered')
    expect(marked(provider)).toBe(6)
  }

  /** Takes a round of seats that keep coming back ahead of their least stay: the seats are full again, and three is out. */
  async function spendRound(provider: Provider): Promise<void> {
    for (const name of ['three', 'one', 'two'])
      expect((await registerOwner(provider, name)).kind).toBe('registered')
  }

  it('gives a waiting domain the seat of one new here at once, however short its stay', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 3, writerMinStayMs: 600_000 })
    expect((await registerOwner(provider, 'one')).kind).toBe('registered')
    expect((await registerOwner(provider, 'two')).kind).toBe('registered')
    expect((await registerOwner(provider, 'three')).kind).toBe('registered')
    expect([marked(provider), provider.workers.state().waiting]).toEqual([1, 1])
    expect(liveWorkers()).toBeLessThanOrEqual(3)
  })

  it('waits once a round of seats that keep coming back was taken ahead of their least stay, and gets a seat when one has stayed it', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 3, writerMinStayMs: 600 })
    await cameBack(provider)
    await spendRound(provider)
    const taken = marked(provider)
    const waiting = registerOwner(provider, 'three')
    await until(() => provider.workers.state().waiting === 1)
    await stillPending(waiting)
    expect(marked(provider)).toBe(taken)
    advance(600)
    expect((await waiting).kind).toBe('registered')
    expect(marked(provider)).toBe(taken + 1)
    expect(liveWorkers()).toBeLessThanOrEqual(3)
  })

  it('keeps to a lowered limit however short the stays: a waiter takes the seat of one new here, and a raised limit seats the next with none taken', async () => {
    const provider = await limited({ ...roomy, maxWorkers: 4, writerMinStayMs: 600_000 })
    for (const name of ['one', 'two', 'three'])
      expect((await registerOwner(provider, name)).kind).toBe('registered')
    expect(liveWorkers()).toBe(4)
    await provider.workers.limit(2)
    expect([liveWorkers(), provider.workers.state().used]).toEqual([2, 2])
    expect((await registerOwner(provider, 'four')).kind).toBe('registered')
    expect([liveWorkers(), provider.workers.state().used]).toEqual([2, 2])
    const before = marked(provider)
    await provider.workers.limit(4)
    expect((await registerOwner(provider, 'five')).kind).toBe('registered')
    expect([liveWorkers(), provider.workers.state().used, marked(provider)]).toEqual([3, 3, before])
  })

  it('gives a waiting domain the slot a reader leaves when it idles out', async () => {
    const staying = { ...roomy, maxWorkers: 3, writerMinStayMs: 600_000 }
    const provider = await limited(staying)
    const read = await held(provider)
    // Once each came back twice, the seat is kept: the next three takings spend the round.
    for (const name of ['one', 'two', 'one', 'two', 'one', 'two', 'one', 'two'])
      expect((await registerOwner(provider, name)).kind).toBe('registered')
    expect([liveWorkers(), marked(provider)]).toEqual([3, 7])
    const waiting = registerOwner(provider, 'one')
    await stillPending(waiting)
    read.gate.open()
    expect(summary(await read.result)).toBe('read')
    await stillPending(waiting)
    advance(defaultConfig(workspace.storageRoot).readerIdleMs)
    expect((await waiting).kind).toBe('registered')
  })

  it('answers domain_unavailable once the wait limit passes with no seat given', async () => {
    const provider = await limited({
      ...roomy,
      maxWorkers: 3,
      writerMinStayMs: 600_000,
      lockWaitMs: 100,
      slotWaitMs: 200,
    })
    await cameBack(provider)
    await spendRound(provider)
    const waiting = registerOwner(provider, 'three')
    await stillPending(waiting)
    advance(199)
    await stillPending(waiting)
    advance(1)
    expect(await waiting).toEqual({
      kind: 'rejected_before_accept',
      reason: 'domain_unavailable',
      diagnostic: 'domain_unavailable',
    })
  })
})
