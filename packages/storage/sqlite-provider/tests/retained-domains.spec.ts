// What the provider remembers of a domain nobody uses any more ends at a bound; the counts it gives do not lose any.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReportLatch } from '../src/close.ts'
import { validateConfig } from '../src/config.ts'
import { Domains } from '../src/domains.ts'
import { EARLIER } from '../src/readings.ts'
import { advance, gate, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  commitOf,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  DOMAIN,
  TENANT_A,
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

const RETAINED = 4
const TIGHT = {
  maxWorkers: 3,
  reservedWriterSlots: 1,
  maxReadWorkersPerDomain: 1,
  maxRetainedDomains: RETAINED,
}
const ONE_READER = { ...TIGHT, maxWorkers: 2, writerIdleMs: 200 }
const names = Array.from({ length: 10 }, (_, at) => `domain-${String(at)}`)

let workspace: Workspace
let built: Built
const tables: Domains[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {})
})

afterEach(async () => {
  for (const made of tables.splice(0)) await made.closeAll()
  await closeProviders()
  await workspace.remove()
})

async function registered(): Promise<Provider> {
  const provider = await readyProvider(workspace, built, TIGHT, 0, names[0])
  for (const transactionDomain of names.slice(1))
    await provider.storage.registerCombination(registration(built, { transactionDomain }))
  return provider
}

const writersOf = (provider: Provider) => provider.control.readings().writers ?? []
const sum = (provider: Provider, of: 'opened' | 'yielded') =>
  writersOf(provider).reduce((all, row) => all + row[of], 0)

describe('more domains used one after another than the provider retains', () => {
  it('gives the ones used last rows of their own and adds up the earlier ones, losing no count', async () => {
    const provider = await registered()
    const rows = writersOf(provider)
    expect(rows.map(row => row.domain)).toEqual([EARLIER, ...names.slice(-RETAINED)])
    expect([sum(provider, 'opened'), sum(provider, 'yielded')]).toEqual([10, 7])
    expect(rows[0]).toMatchObject({ opened: 6, yielded: 6 })
  })

  it('still commits to and reads a domain it no longer remembers', async () => {
    const provider = await registered()
    expect(
      summary(await provider.storage.read(readRequest('rows', { limit: 5 }, 'domain-1'))),
    ).toBe('read')
    const back = commitRequest(built, {
      identity: identity({ scope: TENANT_A, transactionDomain: 'domain-0', operationKey: 'back' }),
    })
    expect(kindOf(await provider.storage.commit(back))).toBe('committed')
    expect(sum(provider, 'opened')).toBe(12)
    expect(writersOf(provider).length).toBeLessThanOrEqual(RETAINED + 1)
  })

  it('lets go of no domain a read still waits on, with as many of them as it retains and more domains opened after them', async () => {
    const provider = await readyProvider(workspace, built, ONE_READER, 0, names[0])
    const { storage } = provider
    const waitedOn = names.slice(0, RETAINED)
    for (const transactionDomain of waitedOn.slice(1))
      await storage.registerCombination(registration(built, { transactionDomain }))
    advance(ONE_READER.writerIdleMs)
    await until(() => writersOf(provider).some(row => row.idled === 1))
    const holding = gate(workspace.root)
    const running = storage.read(readRequest('held', { gate: holding.path }, names[0]))
    await holding.entered()
    const waiting = waitedOn.map(domain => storage.read(readRequest('rows', { limit: 5 }, domain)))
    for (const transactionDomain of names.slice(RETAINED))
      expect(
        kindOf(await storage.registerCombination(registration(built, { transactionDomain }))),
      ).toBe('registered')
    holding.open()
    const read = [running, ...waiting]
    expect((await Promise.all(read)).map(summary)).toEqual(read.map(() => 'read'))
  })

  it('remembers as read before only the last ones, and one a read still waits on whatever comes after it', async () => {
    await (await registered()).control.close({ initiator: 'disposal' })
    const judged = validateConfig({ ...defaultConfig(workspace.storageRoot), ...TIGHT })
    if (judged.kind !== 'valid') throw new Error('config')
    const made = new Domains(
      judged.config,
      built.catalog,
      leases,
      { closing: false },
      {
        latch: new ReportLatch(),
        readGate: { pause: () => undefined, resume: () => undefined },
        readers: {
          count: () => 0,
          readsPending: domain => domain === names[0],
          retireIdle: () => null,
          slotFreed: () => undefined,
        },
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
    for (const domain of names) expect((await made.ensure(domain, null)).kind).toBe('ready')
    expect(names.filter(domain => made.readable(domain) !== null)).toEqual([
      names[0],
      ...names.slice(-RETAINED + 1),
    ])
  })
})

describe('a domain whose writer leaves and comes back', () => {
  it('keeps its read Worker, however often the writer was opened again', async () => {
    const idle = { writerIdleMs: 200, maxReadWorkersPerDomain: 1 }
    const { control, storage } = await readyProvider(workspace, built, idle)
    const writer = () => control.readings().writers?.find(row => row.domain === DOMAIN)
    for (const round of [1, 2, 3]) {
      expect(kindOf(await storage.commit(commitOf(built, `round-${String(round)}`)))).toBe(
        'committed',
      )
      expect(writer()?.opened).toBe(round)
      expect(summary(await storage.read(readRequest('rows', { limit: 5 })))).toBe('read')
      advance(idle.writerIdleMs)
      await until(() => writer()?.idled === round)
    }
    expect(control.readings().readers).toEqual([{ domain: DOMAIN, opened: 1, stayed: 0 }])
  })
})
