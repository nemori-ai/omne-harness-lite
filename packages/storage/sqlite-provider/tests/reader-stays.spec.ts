// A migration closes the connections of the read Workers of its domain; the Workers stay and open a new one when next used.
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advance, chance, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  heldRead,
  providers,
  readRequest,
  summary,
} from './read-support.ts'
import {
  DOMAIN,
  TENANT_A,
  createProvider,
  makeWorkspace,
  recordingLeases,
  type RecordingLeases,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built
let leases: RecordingLeases

const JOURNALED = `export default {
  handler: 'journaled', protocol: '1',
  read(input, port) {
    const result = port.execute('select count(*) as n from t_journal limit 1', [])
    return { kind: 'read', output: { journal: result.rows.length } }
  },
}`

beforeEach(async () => {
  workspace = await makeWorkspace()
  const base = await buildReadMaterials(workspace, {}, { journal: 'ok', declaredVersion: 'v1' })
  const file = join(workspace.materialsDir, 'handler-journaled.mjs')
  await writeFile(file, JOURNALED, 'utf8')
  built = {
    ...base,
    catalog: {
      ...base.catalog,
      readHandlers: [
        ...base.catalog.readHandlers,
        {
          handler: 'journaled',
          protocol: '1',
          moduleUrl: pathToFileURL(file).href,
          codeDigest: createHash('sha256').update(JOURNALED).digest('hex'),
          ordering: 'snapshot',
          readTables: ['t_journal'],
          requiresMigrations: [{ owner: 'journal', id: '0001-base' }],
          maxOutputBytes: 4096,
          maxRowsRead: 100,
        },
      ],
    },
  }
  leases = recordingLeases()
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

/** Each step adds the participants whose migration it runs: ledger, then auditor, then journal. */
const STEPS: readonly (readonly string[])[] = [
  ['ledger'],
  ['auditor', 'ledger'],
  ['auditor', 'journal', 'ledger'],
]

const register = (provider: Provider, domain: string, step: number) =>
  provider.storage.registerCombination({
    scope: TENANT_A,
    transactionDomain: domain,
    combinationVersion: `v${String(step + 1)}`,
    manifestDigest: built.digest(STEPS[step]!),
    participants: [...STEPS[step]!],
  })

async function provider(
  config: Parameters<typeof createProvider>[2] = {},
  domain = DOMAIN,
): Promise<Provider> {
  const made = await createProvider(workspace, built, config, leases)
  providers.push(made)
  expect((await register(made, domain, 0)).kind).toBe('registered')
  return made
}

const hex = (domain: string): string => Buffer.from(domain, 'utf8').toString('hex')
const readerLeasesOf = (domain: string, names: readonly string[]): string[] =>
  names.filter(name => name.includes(`/reader/${hex(domain)}.sqlite/`))
const liveReadersOf = (domain: string): number =>
  readerLeasesOf(domain, leases.admitted).length - readerLeasesOf(domain, leases.released).length
const readersOf = (made: Provider, domain = DOMAIN) =>
  made.control.readings().readers?.find(row => row.domain === domain)

describe('a read Worker stays across a migration of its domain', () => {
  it('keeps an idle read Worker, and serves the next read on a new connection that sees the new tables', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 })
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect((await register(made, DOMAIN, 1)).kind).toBe('registered')
    expect((await register(made, DOMAIN, 2)).kind).toBe('registered')
    expect(summary(await made.storage.read(readRequest('journaled')))).toBe('read')
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(made)).toEqual({ domain: DOMAIN, opened: 1, stayed: 2 })
    expect(readerLeasesOf(DOMAIN, leases.released)).toEqual([])
  })

  it('waits for the read in flight, then keeps its Worker and closes only its connection', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 })
    const events: string[] = []
    const running = await heldRead(made.storage, workspace)
    const reading = running.result.then(result => {
      events.push('read')
      return result
    })
    const registering = register(made, DOMAIN, 1).then(result => {
      events.push('register')
      return result
    })
    await chance()
    expect(events).toEqual([])
    running.gate.open()
    expect((await reading).kind).toBe('read')
    expect((await registering).kind).toBe('registered')
    expect(events).toEqual(['read', 'register'])
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(made)).toEqual({ domain: DOMAIN, opened: 1, stayed: 1 })
    expect(readerLeasesOf(DOMAIN, leases.released)).toEqual([])
  })

  it('lets a Worker that stayed leave after readerIdleMs without a read', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1, readerIdleMs: 100 })
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect((await register(made, DOMAIN, 1)).kind).toBe('registered')
    advance(100)
    await until(() => liveReadersOf(DOMAIN) === 0)
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(made)).toEqual({ domain: DOMAIN, opened: 2, stayed: 1 })
  })

  it('gives the slot of a Worker that stayed to a writer that needs it', async () => {
    const tight = { maxWorkers: 2, reservedWriterSlots: 1, maxReadWorkersPerDomain: 1 }
    const made = await provider(tight)
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect((await register(made, DOMAIN, 1)).kind).toBe('registered')
    expect(liveReadersOf(DOMAIN)).toBe(1)
    expect((await register(made, 'domain-other', 0)).kind).toBe('registered')
    await until(() => liveReadersOf(DOMAIN) === 0)
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
  })

  it('lets the migration go on when the Worker it waits for dies in its read', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 })
    const crashing = made.storage.read(readRequest('crash'))
    await chance()
    const registering = register(made, DOMAIN, 1)
    expect(summary(await crashing)).toBe('unavailable/worker_exited')
    expect((await registering).kind).toBe('registered')
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
  })

  it('lets the provider close while a migration waits for a read in flight', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 })
    const running = await heldRead(made.storage, workspace)
    const registering = register(made, DOMAIN, 1)
    await chance()
    const closing = made.control.close({ initiator: 'disposal' })
    running.gate.open()
    await running.result
    await registering
    expect((await closing).kind).toBe('closed')
  })

  it('counts the read Workers of each domain apart, in the order of the domain names', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 }, 'domain-b')
    expect((await register(made, 'domain-a', 0)).kind).toBe('registered')
    for (const domain of ['domain-b', 'domain-a'])
      expect(summary(await made.storage.read(readRequest('page', {}, domain)))).toBe('read')
    expect((await register(made, 'domain-b', 1)).kind).toBe('registered')
    expect(made.control.readings().readers).toEqual([
      { domain: 'domain-a', opened: 1, stayed: 0 },
      { domain: 'domain-b', opened: 1, stayed: 1 },
    ])
  })

  it('starts a new Worker after the one that stayed dies on its next read', async () => {
    const made = await provider({ maxReadWorkersPerDomain: 1 })
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect((await register(made, DOMAIN, 1)).kind).toBe('registered')
    expect(summary(await made.storage.read(readRequest('crash')))).toBe('unavailable/worker_exited')
    expect(summary(await made.storage.read(readRequest('page')))).toBe('read')
    expect(readersOf(made)).toEqual({ domain: DOMAIN, opened: 2, stayed: 1 })
  })
})

type Op =
  | Readonly<{ kind: 'reads'; count: number }>
  | Readonly<{ kind: 'migrate'; during: number }>
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'crash' }>

describe('read Workers across random reads, migrations, idle time and deaths', () => {
  it(
    'never starts a Worker that a migration took away, and every read answers on the tables of its time',
    { tags: ['slow'] },
    async () => {
      const idleMs = 1000
      const most = 2
      let state = 0x2f1e2d
      const next = (bound: number): number => {
        state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d)
        state = Math.imul(state ^ (state >>> 12), 0x297a2d39)
        state ^= state >>> 15
        return (state >>> 0) % bound
      }
      const made = await createProvider(
        workspace,
        built,
        // Room for the writers of all its domains: with none left a read goes through the writer.
        { maxReadWorkersPerDomain: most, readerIdleMs: idleMs, maxWorkers: 64 },
        leases,
      )
      providers.push(made)
      const seen = new Set<string>()
      for (let seed = 0; seed < 48; seed += 1) {
        const domain = `domain-${String(seed)}`
        expect((await register(made, domain, 0)).kind).toBe('registered')
        let step = 0
        let expectedExits = 0
        const ops: Op[] = []
        for (let index = 0; index < 7; index += 1) {
          const pick = next(8)
          if (pick < 4) ops.push({ kind: 'reads', count: 1 + next(3) })
          else if (pick < 6) ops.push({ kind: 'migrate', during: next(3) })
          else if (pick === 6) ops.push({ kind: 'idle' })
          else ops.push({ kind: 'crash' })
        }
        seen.add(JSON.stringify(ops))
        const handler = (): 'page' | 'journaled' =>
          step === 2 && next(2) === 0 ? 'journaled' : 'page'
        for (const op of ops) {
          if (op.kind === 'reads') {
            const results = await Promise.all(
              Array.from({ length: op.count }, () =>
                made.storage.read(readRequest(handler(), {}, domain)),
              ),
            )
            expect(results.map(summary)).toEqual(results.map(() => 'read'))
          } else if (op.kind === 'migrate' && step < 2) {
            const reads = Array.from({ length: op.during }, () =>
              made.storage.read(readRequest('page', {}, domain)),
            )
            step += 1
            expect((await register(made, domain, step)).kind).toBe('registered')
            expect((await Promise.all(reads)).map(summary)).toEqual(reads.map(() => 'read'))
          } else if (op.kind === 'idle') {
            const live = liveReadersOf(domain)
            advance(idleMs)
            await until(() => liveReadersOf(domain) === 0)
            expectedExits += live
          } else if (op.kind === 'crash') {
            const live = liveReadersOf(domain)
            const crashed = await made.storage.read(readRequest('crash', {}, domain))
            expect(summary(crashed)).toBe('unavailable/worker_exited')
            await until(() => liveReadersOf(domain) <= Math.max(live, 1) - 1 || live === 0)
            expectedExits += 1
          }
          const opened = readersOf(made, domain)?.opened ?? 0
          expect(opened).toBe(readerLeasesOf(domain, leases.admitted).length)
          expect(liveReadersOf(domain)).toBeLessThanOrEqual(most)
          expect(opened).toBeLessThanOrEqual(most + expectedExits)
        }
      }
      console.log(`read Workers across migrations random check distinct=${String(seen.size)}`)
      expect(seen.size).toBeGreaterThanOrEqual(40)
    },
  )
})
