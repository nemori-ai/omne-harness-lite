// A writer whose write set is open is not closed, on request or to make room: the set is committed first.
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReportLatch } from '../src/close.ts'
import { validateConfig } from '../src/config.ts'
import { domainFileOf } from '../src/domain-file.ts'
import { Domains } from '../src/domains.ts'
import { syncLog } from '../src/durability.ts'
import { createSqliteStorage } from '../src/index.ts'
import { advance, tick, until } from './gate.ts'
import type { OwnerDomains } from '../src/provider.ts'
import {
  buildMaterials,
  command,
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

const LINGERS = { writeSetLingerMs: 600_000 }
const ONE = 'session/tenant-a/one'
const TWO = 'session/tenant-a/two'
const THREE = 'session/tenant-a/three'

let workspace: Workspace
let built: Built
let seen: number[]
const providers: Provider[] = []
const tables: Domains[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
  seen = []
})

afterEach(async () => {
  for (const table of tables.splice(0))
    for (const domain of [ONE, TWO]) await table.peekReady(domain)?.client.close()
  for (const provider of providers.splice(0))
    await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

const notesIn = (file: string): number => {
  const other = new DatabaseSync(file, { readOnly: true, timeout: 0 })
  try {
    return Number(other.prepare('select count(*) as n from t_ledger').get()?.['n'])
  } finally {
    other.close()
  }
}

/** A provider that tells, each time the log of the first domain is synced, how many notes its file holds. */
async function start(): Promise<Provider & { owned: OwnerDomains }> {
  const created = await createSqliteStorage({
    config: { ...defaultConfig(workspace.storageRoot), ...LINGERS },
    materials: built.catalog,
    closeLeases: leases,
    syncLog: async file => {
      if (file === domainFileOf(workspace.storageRoot, ONE)) seen.push(notesIn(file))
      await syncLog(file)
    },
  })
  if (created.kind !== 'created') throw new Error(`rejected: ${created.problems.join('; ')}`)
  providers.push(created)
  return created
}

const note = (key: string, domain: string) =>
  commitRequest(built, {
    identity: identity({ operationKey: key, transactionDomain: domain }),
    commands: [command('ledger', { note: key })],
  })

async function withDomains(provider: Provider): Promise<void> {
  for (const transactionDomain of [ONE, TWO, THREE])
    expect(
      kindOf(
        await provider.storage.registerCombination(registration(built, { transactionDomain })),
      ),
    ).toBe('registered')
}

describe('a writer asked to leave while its write set is open', () => {
  it('stays, and a sync asked at the same moment covers what the set holds; it leaves once the set was committed', async () => {
    const provider = await start()
    await withDomains(provider)
    expect(kindOf(await provider.storage.commit(note('kept', ONE)))).toBe('committed')
    seen.length = 0
    const left = provider.owned.release(ONE)
    const gate = provider.control.sync()
    expect([await left, (await gate).kind]).toEqual([false, 'synced'])
    expect(seen).toEqual([1])
    expect(await provider.owned.release(ONE)).toBe(true)
    expect(notesIn(domainFileOf(workspace.storageRoot, ONE))).toBe(1)
  })
})

describe('the writer that gives its slot to another domain', () => {
  /** The table of a provider of its own, over files another provider made and closed. Two seats, shared domains keep theirs. */
  async function table(gapMs = 0): Promise<Domains> {
    const provider = await start()
    await withDomains(provider)
    await provider.control.close({ initiator: 'disposal' })
    const judged = validateConfig({
      ...defaultConfig(workspace.storageRoot),
      ...LINGERS,
      maxWorkers: 2,
      reservedWriterSlots: 1,
      maxReadWorkersPerDomain: 1,
    })
    if (judged.kind !== 'valid') throw new Error('config')
    const made = new Domains(
      judged.config,
      built.catalog,
      leases,
      { closing: false },
      {
        latch: new ReportLatch(),
        readGate: { pause: () => undefined, resume: () => undefined },
        readers: { count: () => 0, retireIdle: () => null, slotFreed: () => undefined },
        durability: {
          sent: () => undefined,
          scoped: () => undefined,
          brokenOf: () => null,
          broke: () => undefined,
        },
        statements: () => undefined,
        settled: () => undefined,
      },
    )
    tables.push(made)
    for (const domain of [TWO, ONE]) {
      expect((await made.ensure(domain, null)).kind).toBe('ready')
      if (domain === TWO) advance(gapMs)
    }
    return made
  }

  /** What the writer of a domain was asked from now on, in order. */
  function askedOf(made: Domains, domain: string): string[] {
    const asked: string[] = []
    const client = made.peekReady(domain)?.client
    if (client === undefined) throw new Error('not ready')
    const request = client.request.bind(client)
    client.request = (message, ...rest) => {
      asked.push(message.kind)
      return request(message, ...rest)
    }
    return asked
  }

  const opened = (made: Domains, domain: string) => {
    const entry = made.peekReady(domain)
    if (entry === null) throw new Error('not ready')
    return entry.writeSet
  }

  it('is one whose write set is closed, however long ago the other was used', async () => {
    const made = await table()
    opened(made, ONE).open = true
    const asked = { one: askedOf(made, ONE), two: askedOf(made, TWO) }
    expect((await made.ensure(THREE, null)).kind).toBe('ready')
    expect(asked).toEqual({ one: [], two: ['close'] })
    expect([made.peekReady(ONE) !== null, made.peekReady(TWO) !== null]).toEqual([true, false])
  })

  it('is, between two that stayed as long, the one whose write set is closed', async () => {
    const made = await table()
    opened(made, TWO).open = true
    const asked = { one: askedOf(made, ONE), two: askedOf(made, TWO) }
    expect((await made.ensure(THREE, null)).kind).toBe('ready')
    expect(asked).toEqual({ one: ['close'], two: [] })
  })

  it('starts nothing new on a domain marked to leave: a request waits until it left, then opens it again', async () => {
    const made = await table(100)
    const holding = made.hold(TWO)
    void made.yieldIdle(TWO)
    const again = made.ensure(TWO, null)
    await tick(5)
    expect(made.opens(TWO)).toBe(1)
    holding()
    expect((await again).kind).toBe('ready')
    expect([made.opens(TWO), made.seatState().leaving]).toEqual([2, []])
  })

  it('has its write set committed first when every candidate has one open, and only then leaves', async () => {
    const made = await table()
    opened(made, ONE).open = true
    opened(made, TWO).open = true
    const asked = { one: askedOf(made, ONE), two: askedOf(made, TWO) }
    expect((await made.ensure(THREE, null)).kind).toBe('ready')
    expect([asked.one, asked.two]).toEqual([[], ['settle', 'close']])
    expect([made.peekReady(ONE) !== null, made.peekReady(TWO) !== null]).toEqual([true, false])
  })

  it('marks a held domain leaving and takes it back once its work ends; the other keeps its seat for now', async () => {
    const made = await table(100)
    opened(made, ONE).open = true
    const asked = askedOf(made, ONE)
    const holding = made.hold(TWO)
    const settling = made.settleWriteSet(ONE)
    expect(asked).toEqual(['settle'])
    const waiting = made.ensure(THREE, null)
    await settling
    await until(() => made.peekReady(TWO) === null)
    expect(made.peekReady(ONE)).not.toBeNull()
    expect(made.seatState().leaving).toEqual([TWO])
    holding()
    expect((await waiting).kind).toBe('ready')
    expect([made.peekReady(ONE) !== null, made.peekReady(TWO) !== null]).toEqual([true, false])
  })

  it('marks a held domain leaving when another writer needs the slot, and resolves once its work ends', async () => {
    const made = await table(100)
    const holding = made.hold(TWO)
    const freeing = made.yieldIdle(TWO)
    expect(made.seatState().leaving).toEqual([TWO])
    expect(made.peekReady(TWO)).toBeNull()
    holding()
    await freeing
    await until(() => made.seatState().seated.length === 1)
    expect(made.seatState().seated).toEqual([ONE])
  })

  it('takes back a domain marked while its WAL was paused once the WAL is normal again', async () => {
    const made = await table(100)
    const client = made.peekReady(TWO)?.client as unknown as {
      worker: { emit: (name: string, message: object) => void }
      generation: number
    }
    const wal = (state: string) =>
      client.worker.emit('message', { event: 'wal', generation: client.generation, state })
    wal('read-paused')
    void made.yieldIdle(null)
    await tick(5)
    expect([made.seatState().leaving, made.writeSetReader(TWO) !== null]).toEqual([[TWO], true])
    wal('normal')
    await until(() => made.seatState().seated.length === 1)
    expect(made.seatState().seated).toEqual([ONE])
  })
})
