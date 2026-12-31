// What the threads that session writers share leave of the Worker slots to readers and to the other writers.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkerSlots } from '../src/index.ts'
import type { OwnerDomains } from '../src/provider.ts'
import { advance, chance, gate, stillPending, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  command,
  commitRequest,
  identity,
  kindOf,
  leases,
  makeWorkspace,
  registration,
  TENANT_B,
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

type Limited = Provider & Readonly<{ workers: WorkerSlots; owned: OwnerDomains }>
const SLOTS = {
  maxWorkers: 12,
  reservedWriterSlots: 2,
  maxReadWorkersPerDomain: 2,
  ownerWriterThreads: 4,
  maxOwnerWriters: 64,
}
const sharing = async (): Promise<Limited> =>
  (await readyProvider(workspace, built, SLOTS)) as Limited

const IDLE_MS = 200

const sessions = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `session/tenant-a/s${String(index)}`)
const tenants = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `domain-${String(index)}`)

const opened = async (provider: Provider, transactionDomain: string): Promise<string> =>
  kindOf(await provider.storage.registerCombination(registration(built, { transactionDomain })))

const committed = async (provider: Provider, domain: string, key: string): Promise<string> =>
  kindOf(
    await provider.storage.commit(
      commitRequest(built, {
        identity: identity({ transactionDomain: domain, operationKey: key }),
      }),
    ),
  )

const heldCommit = (transactionDomain: string, at: string) =>
  commitRequest(built, {
    identity: identity({ transactionDomain, operationKey: 'held' }),
    commands: [command('ledger', { mode: 'hold', gate: at, note: 'held' })],
  })

/** Two reads of each domain that do not end until their gates open. */
async function readersAtWork(provider: Provider, domains: readonly string[]) {
  const held: { at: ReturnType<typeof gate>; result: ReturnType<Provider['storage']['read']> }[] =
    []
  for (const domain of domains)
    for (const _ of [1, 2]) {
      const at = gate(workspace.root)
      const result = provider.storage.read(readRequest('held', { gate: at.path }, domain))
      await at.entered()
      held.push({ at, result })
    }
  return async () => {
    for (const { at } of held) at.open()
    for (const { result } of held) expect(summary(await result)).toBe('read')
  }
}

describe('the slots beside the threads that session writers share', () => {
  it('a process with no session open keeps a slot for the other writers while its readers are all at work', async () => {
    const provider = await sharing()
    const read = tenants(4)
    for (const domain of read) expect(await opened(provider, domain)).toBe('registered')
    const end = await readersAtWork(provider, read)
    expect(await opened(provider, 'domain-late')).toBe('registered')
    expect(await committed(provider, 'domain-late', 'late')).toBe('committed')
    await end()
  })

  it('takes no slot while no session is open', async () => {
    const provider = await sharing()
    for (const domain of tenants(3)) expect(await opened(provider, domain)).toBe('registered')
    expect(provider.workers.state().used).toBe(leases.admitted.length - leases.released)
  })

  it('a session that finds every slot at work gets the one of the first reader to come to rest', async () => {
    const provider = await sharing()
    const busy = ['domain-a', ...tenants(3)]
    for (const domain of tenants(3)) expect(await opened(provider, domain)).toBe('registered')
    const end = await readersAtWork(provider, busy)
    const at = busy.map(() => gate(workspace.root))
    const writing = busy.map((domain, index) =>
      provider.storage.commit(heldCommit(domain, at[index]!.path)),
    )
    for (const { entered } of at) await entered()
    expect(provider.workers.state().used).toBe(SLOTS.maxWorkers)
    // Of another tenant: a registration answers once the writes of its own tenant are on disk, and those are held here.
    const session = provider.storage
      .registerCombination(
        registration(built, {
          scope: TENANT_B,
          transactionDomain: 'session/tenant-b/s0',
        }),
      )
      .then(kindOf)
    await stillPending(session)
    await end()
    expect(await session).toBe('registered')
    for (const { open } of at) open()
    for (const written of writing) expect(kindOf(await written)).toBe('committed')
  })

  describe('a domain that wants a writer while every slot is at work', () => {
    const BUSY = ['domain-a', ...tenants(3)]
    const LATE = ['domain-late', 'domain-later'] as const
    const UNAVAILABLE = 'rejected_before_accept/domain_unavailable'

    /** Four writers in the middle of an operation and eight readers in the middle of a read: every slot at work. */
    async function everySlotAtWork(over: Readonly<Record<string, number>> = {}) {
      const before = await sharing()
      for (const domain of LATE) expect(await opened(before, domain)).toBe('registered')
      await before.control.close({ initiator: 'disposal' })
      const provider = (await readyProvider(workspace, built, { ...SLOTS, ...over })) as Limited
      for (const domain of tenants(3)) expect(await opened(provider, domain)).toBe('registered')
      const readersEnd = await readersAtWork(provider, BUSY)
      const at = BUSY.map(() => gate(workspace.root))
      const writing = BUSY.map((domain, index) =>
        provider.storage.commit(heldCommit(domain, at[index]!.path)).then(kindOf),
      )
      for (const { entered } of at) await entered()
      expect(provider.workers.state().used).toBe(SLOTS.maxWorkers)
      const within = () =>
        expect(provider.workers.state().used).toBeLessThanOrEqual(SLOTS.maxWorkers)
      const end = async () => {
        for (const { open } of at) open()
        expect(await Promise.all(writing)).toEqual(BUSY.map(() => 'committed'))
      }
      return { provider, at, writing, readersEnd, within, end }
    }

    it('waits, and gets the slot of the first writer to end its operation', async () => {
      const { provider, at, writing, readersEnd, within, end } = await everySlotAtWork()
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      at[2]!.open()
      expect(await writing[2]).toBe('committed')
      expect(await late).toBe('committed')
      within()
      await end()
      await readersEnd()
    })

    it('gets the slot of a reader that comes to rest, while every writer is still at work', async () => {
      const { provider, readersEnd, within, end } = await everySlotAtWork()
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      await readersEnd()
      expect(await late).toBe('committed')
      within()
      await end()
    })

    it('those that wait get theirs in the order they came', async () => {
      const { provider, at, readersEnd, end } = await everySlotAtWork()
      const holding = gate(workspace.root)
      const first = provider.storage.commit(heldCommit(LATE[0], holding.path)).then(kindOf)
      // Each looks for its file before it joins the line: sent at once, either may be there first.
      await stillPending(first)
      const second = committed(provider, LATE[1], 'two')
      await stillPending(second)
      at[0]!.open()
      await holding.entered()
      await stillPending(second)
      at[1]!.open()
      expect(await second).toBe('committed')
      holding.open()
      expect(await first).toBe('committed')
      await end()
      await readersEnd()
    })

    it('gets one though the domains with a writer are used without a break: the one told to leave takes nothing new until it had its turn', async () => {
      const { provider, at, readersEnd, within, end } = await everySlotAtWork()
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      // The domain that stayed longest was told to leave: what comes for it now begins after the one that waits.
      const holding = gate(workspace.root)
      const next = provider.storage
        .commit(
          commitRequest(built, {
            identity: identity({ transactionDomain: BUSY[0]!, operationKey: 'next' }),
            commands: [command('ledger', { mode: 'hold', gate: holding.path, note: 'next' })],
          }),
        )
        .then(kindOf)
      at[0]!.open()
      expect(await late).toBe('committed')
      within()
      await holding.entered()
      expect(await provider.owned.release(BUSY[0]!), 'what began there holds it').toBe(false)
      holding.open()
      expect(await next).toBe('committed')
      await end()
      await readersEnd()
    })

    it('gets one though the domain told to leave has a registration that waits for its turn: that one goes on after it', async () => {
      const { provider, readersEnd, within, end } = await everySlotAtWork({
        controlQueuePerDomain: 1,
      })
      const under = opened(provider, BUSY[0]!)
      await chance()
      const waiting = opened(provider, BUSY[0]!)
      await chance()
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      await end()
      expect(await Promise.all([under, late, waiting])).toEqual([
        'registered',
        'committed',
        'registered',
      ])
      expect(await committed(provider, BUSY[0]!, 'after')).toBe('committed')
      within()
      await readersEnd()
    })

    it('gets one though the domain is told to leave between two registrations sent together: neither waits for the other', async () => {
      const stay = 1_000
      const { provider, readersEnd, within, end } = await everySlotAtWork({
        writerMinStayMs: stay,
      })
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      const before = opened(provider, BUSY[0]!)
      advance(stay)
      const together = [before, opened(provider, BUSY[0]!)]
      await end()
      expect(await Promise.all([...together, late])).toEqual([
        'registered',
        'registered',
        'committed',
      ])
      within()
      await readersEnd()
    })

    it('is refused once it waited as long as a write waits for a lock, as one that may be sent again', async () => {
      const waited = 1_000
      const { provider, readersEnd, end } = await everySlotAtWork({
        lockWaitMs: waited,
        writerMinStayMs: 600_000,
      })
      const late = provider.storage.commit(
        commitRequest(built, {
          identity: identity({ transactionDomain: LATE[0], operationKey: 'late' }),
        }),
      )
      await stillPending(late)
      advance(waited - 1)
      await stillPending(late)
      advance(1)
      expect(await late).toMatchObject({
        kind: 'rejected_before_accept',
        reason: 'domain_unavailable',
        diagnostic: 'no_worker_slot',
      })
      await end()
      await readersEnd()
      expect(await committed(provider, LATE[0], 'late')).toBe('committed')
    })

    it('what comes to the domain told to leave is refused at the same limit, though the operation under way there does not end', async () => {
      const waited = 1_000
      const { provider, readersEnd, end } = await everySlotAtWork({ lockWaitMs: waited })
      const late = committed(provider, LATE[0], 'late')
      await stillPending(late)
      const next = identity({ transactionDomain: BUSY[0]!, operationKey: 'next' })
      const came = Promise.all([
        committed(provider, BUSY[0]!, 'next'),
        opened(provider, BUSY[0]!),
        provider.storage.query(next).then(kindOf),
      ])
      // A registration collects what comes with it for a moment before it asks for the writer.
      advance(10)
      await stillPending(came)
      advance(waited)
      expect(await came).toEqual([UNAVAILABLE, UNAVAILABLE, 'unknown'])
      await end()
      await readersEnd()
      expect(await committed(provider, BUSY[0]!, 'next')).toBe('committed')
    })

    it('registrations of one domain sent together are refused together, not one limit after the other', async () => {
      const waited = 1_000
      const { provider, readersEnd, end } = await everySlotAtWork({
        lockWaitMs: waited,
        writerMinStayMs: 600_000,
      })
      const together = Promise.all([1, 2, 3].map(async () => opened(provider, LATE[0])))
      advance(10)
      await stillPending(together)
      advance(waited)
      expect(await together).toEqual([1, 2, 3].map(() => UNAVAILABLE))
      await end()
      await readersEnd()
      expect(await opened(provider, LATE[0])).toBe('registered')
    })
  })

  it('at the least limit there is, sessions and the other domains both go on, and no more Workers are used', async () => {
    const provider = await sharing()
    await provider.workers.limit(1)
    const { limit } = provider.workers.state()
    expect(limit).toBe(SLOTS.reservedWriterSlots + 1)
    for (const domain of [...sessions(4), ...tenants(3)]) {
      expect(await opened(provider, domain)).toBe('registered')
      expect(await committed(provider, domain, 'low')).toBe('committed')
      expect(provider.workers.state().used).toBeLessThanOrEqual(limit)
    }
  })

  it('a session gets a thread of its own from a reader at rest, so that work held in another does not hold it', async () => {
    const provider = await sharing()
    const read = tenants(4)
    for (const domain of read) expect(await opened(provider, domain)).toBe('registered')
    await (
      await readersAtWork(provider, read)
    )()
    expect(provider.workers.state().used).toBe(SLOTS.maxWorkers)
    const [busy, free] = sessions(2) as [string, string]
    expect(await opened(provider, busy)).toBe('registered')
    expect(await opened(provider, free)).toBe('registered')
    const held = gate(workspace.root)
    const slow = provider.storage.commit(heldCommit(busy, held.path))
    await held.entered()
    expect(await committed(provider, free, 'free')).toBe('committed')
    held.open()
    expect(kindOf(await slow)).toBe('committed')
  })

  it('a thread nobody lives on ends and gives its slot back; the next session starts another', async () => {
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      writerIdleMs: IDLE_MS,
    })) as Limited
    const [first, second] = sessions(2) as [string, string]
    const rests = async () => {
      // The writers leave at their idle time, and the thread they left at its own, which starts once they are gone.
      while (provider.workers.state().used > 0) {
        advance(IDLE_MS)
        await chance()
      }
    }
    for (const domain of [first, second]) {
      expect(await opened(provider, domain)).toBe('registered')
      expect(await committed(provider, domain, 'once')).toBe('committed')
    }
    expect(await committed(provider, 'domain-a', 'once')).toBe('committed')
    await rests()
    expect(await committed(provider, first, 'again')).toBe('committed')
    await rests()
  })

  it('lets seats that keep coming back go early for one round of the sessions that may be open, not of the Workers', async () => {
    const minStay = 1_000
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      ownerWriterThreads: 2,
      maxOwnerWriters: 2,
      writerMinStayMs: minStay,
    })) as Limited
    const taking = sessions(3)
    const turn = (index: number): Promise<string> =>
      committed(provider, taking[index % 3]!, `turn-${String(index)}`)
    for (const domain of taking) expect(await opened(provider, domain)).toBe('registered')
    // Each comes back twice unprotected; then two seats go early, one for each session that may be open.
    for (let index = 0; index < 7; index += 1) expect(await turn(index)).toBe('committed')
    const spent = turn(7)
    await stillPending(spent)
    advance(minStay / 2)
    expect(await spent).toBe('committed')
  })

  it('takes no more than half of what the reserved slots leave, however many sessions are open, and all end at the close', async () => {
    const provider = (await readyProvider(workspace, built, {
      ...SLOTS,
      ownerWriterThreads: 8,
    })) as Limited
    const others = provider.workers.state().used
    for (const domain of sessions(9)) expect(await opened(provider, domain)).toBe('registered')
    const half = (SLOTS.maxWorkers - SLOTS.reservedWriterSlots) / 2
    expect(provider.workers.state().used).toBe(others + half)
    await provider.control.close({ initiator: 'disposal' })
    await until(() => provider.workers.state().used === 0)
  })
})
