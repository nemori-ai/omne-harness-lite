import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  openTenantDirectory,
  type RegisterOutcome,
} from '../../../src/rows/session-storage/tenant-directory.ts'
import {
  answerDirectoryAsks,
  keepTenantDirectory,
  keptByService,
  TENANT_DIRECTORY_TOPIC,
} from '../../../src/rows/session-storage/directory.ts'
import { TENANT_A, TENANT_B, textOf } from '../storage/fixtures/tree.ts'

const workspaces: string[] = []
afterEach(() => {
  for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true })
})

function workspace() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenant-directory-')))
  workspaces.push(root)
  return { root, file: join(root, 'tenants.json') }
}

function writeEmpty(file: string) {
  writeFileSync(
    file,
    JSON.stringify({
      format: 'tenant-domain-directory/1',
      domainRule: 'organization-account/1',
      tenants: [],
    }),
  )
}

test('opening a missing registration file fails instead of publishing an empty directory', () => {
  const { file } = workspace()
  expect(() =>
    openTenantDirectory({ file, register: async () => ({ kind: 'registered' }) }),
  ).toThrow('tenant domain directory')
  expect(existsSync(file)).toBe(false)
})

test('a persisted tenant must confirm this run registration and concurrent callers share it', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const original = openTenantDirectory({ file, register: async () => ({ kind: 'registered' }) })
  await original.ensureRegistered(textOf(TENANT_A))
  await original.close(performance.now() + 1000)
  const before = readFileSync(file, 'utf8')
  let calls = 0
  let complete!: (answer: RegisterOutcome) => void
  const reply = new Promise<RegisterOutcome>(resolve => {
    complete = resolve
  })
  const restored = openTenantDirectory({
    file,
    register: () => {
      calls++
      return reply
    },
  })
  const first = restored.ensureRegistered(textOf(TENANT_A))
  const second = restored.ensureRegistered(textOf(TENANT_A))
  expect(calls).toBe(1)
  complete({ kind: 'registered' })
  expect((await Promise.all([first, second])).map(value => value.kind)).toEqual(['ready', 'ready'])
  expect(await restored.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'ready' })
  expect(calls).toBe(1)
  expect(readFileSync(file, 'utf8')).toBe(before)
})

test('a refused registration is not cached as confirmation', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const original = openTenantDirectory({ file, register: async () => ({ kind: 'registered' }) })
  await original.ensureRegistered(textOf(TENANT_A))
  let calls = 0
  const restored = openTenantDirectory({
    file,
    register: async () =>
      ++calls === 1
        ? { kind: 'unavailable', diagnostic: 'registration rejected' }
        : { kind: 'registered' },
  })
  expect(await restored.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'unavailable' })
  expect(await restored.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'ready' })
  expect(calls).toBe(2)
})

test('close drains an accepted registration without publishing its late success or starting another', async () => {
  const { file } = workspace()
  writeEmpty(file)
  let calls = 0
  let complete!: (answer: RegisterOutcome) => void
  const reply = new Promise<RegisterOutcome>(resolve => {
    complete = resolve
  })
  const directory = openTenantDirectory({
    file,
    register: () => {
      calls++
      return reply
    },
  })
  const pending = directory.ensureRegistered(textOf(TENANT_A))
  const closing = directory.close(performance.now() + 1000)
  expect(await directory.ensureRegistered(textOf(TENANT_B))).toMatchObject({ kind: 'unavailable' })
  complete({ kind: 'registered' })
  expect(await pending).toMatchObject({ kind: 'unavailable' })
  expect(await closing).toEqual({ kind: 'settled' })
  expect(calls).toBe(1)
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([])
  expect(await directory.lookup.lookup({ tenant: textOf(TENANT_A) })).toEqual({
    kind: 'unregistered',
  })
})

test('a lost registration file cannot be recreated by a subsequent tenant registration', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const directory = openTenantDirectory({ file, register: async () => ({ kind: 'registered' }) })
  await directory.ensureRegistered(textOf(TENANT_A))
  rmSync(file)
  expect(await directory.ensureRegistered(textOf(TENANT_B))).toMatchObject({ kind: 'unavailable' })
  expect(existsSync(file)).toBe(false)
  expect(await directory.access.snapshot()).toMatchObject({
    kind: 'ready',
    value: { revision: '1', entries: [{ tenant: textOf(TENANT_A) }] },
  })
})

test('concurrent registrations publish the complete durable set and a failed write publishes nothing', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const directory = openTenantDirectory({ file, register: async () => ({ kind: 'registered' }) })
  mkdirSync(`${file}.${String(process.pid)}.tmp`)
  expect(await directory.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'unavailable' })
  expect(await directory.access.snapshot()).toEqual({
    kind: 'ready',
    value: { revision: '0', entries: [] },
  })
  rmSync(`${file}.${String(process.pid)}.tmp`, { recursive: true })
  expect(
    (
      await Promise.all([
        directory.ensureRegistered(textOf(TENANT_A)),
        directory.ensureRegistered(textOf(TENANT_B)),
      ])
    ).map(result => result.kind),
  ).toEqual(['ready', 'ready'])
  const snapshot = await directory.access.snapshot()
  expect(snapshot).toMatchObject({
    kind: 'ready',
    value: { revision: '2', entries: [{ tenant: textOf(TENANT_A) }, { tenant: textOf(TENANT_B) }] },
  })
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([
    textOf(TENANT_A),
    textOf(TENANT_B),
  ])
})

/** Two workers of one assembly: each asks the one keeper the storage service's process holds. */
function twoWorkers(file: string) {
  const answer = answerDirectoryAsks(keepTenantDirectory(file))
  let reachable = true
  const topics: string[] = []
  const worker = () =>
    openTenantDirectory({
      store: keptByService(async (topic, asking) => {
        topics.push(topic)
        if (!reachable) return { kind: 'unknown', diagnostic: 'storage_service_gone' }
        try {
          return { kind: 'answered', answer: await answer(JSON.parse(JSON.stringify(asking))) }
        } catch (error) {
          return { kind: 'failed', diagnostic: error instanceof Error ? error.message : 'failed' }
        }
      }),
      register: async () => ({ kind: 'registered' }),
    })
  return {
    first: worker(),
    second: worker(),
    topics,
    cut: () => {
      reachable = false
    },
  }
}

test('a tenant one worker registered is held by the other at once, and neither loses the other', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const { first, second, topics } = twoWorkers(file)
  expect(await second.standing(textOf(TENANT_A))).toBe('absent')
  expect(await first.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'ready' })
  expect(await second.standing(textOf(TENANT_A))).toBe('held')
  expect(await second.lookup.lookup({ tenant: textOf(TENANT_A) })).toMatchObject({ kind: 'ready' })
  expect(await second.ensureRegistered(textOf(TENANT_B))).toMatchObject({ kind: 'ready' })
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([
    textOf(TENANT_A),
    textOf(TENANT_B),
  ])
  expect(await first.access.snapshot()).toMatchObject({
    kind: 'ready',
    value: { revision: '2', entries: [{ tenant: textOf(TENANT_A) }, { tenant: textOf(TENANT_B) }] },
  })
  expect(new Set(topics)).toEqual(new Set([TENANT_DIRECTORY_TOPIC]))
})

test('a worker that cannot ask the keeper says unknown, not absent, and keeps what it has seen', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const { first, second, cut } = twoWorkers(file)
  await first.ensureRegistered(textOf(TENANT_A))
  cut()
  expect(await first.standing(textOf(TENANT_A))).toBe('held')
  expect(await second.standing(textOf(TENANT_A))).toBe('unknown')
  expect(await second.lookup.lookup({ tenant: textOf(TENANT_A) })).toEqual({
    kind: 'unavailable',
    diagnostic: 'tenant directory: storage_service_gone',
  })
  expect(await second.access.snapshot()).toEqual({
    kind: 'unavailable',
    diagnostic: 'tenant directory: storage_service_gone',
  })
  expect(await second.ensureRegistered(textOf(TENANT_B))).toEqual({
    kind: 'unavailable',
    diagnostic: 'tenant directory: storage_service_gone',
  })
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([textOf(TENANT_A)])
})

test('the keeper refuses an asking that is neither a listing nor an addition', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const answer = answerDirectoryAsks(keepTenantDirectory(file))
  expect(() => answer({ do: 'remove', tenant: textOf(TENANT_A) })).toThrow()
  expect(await answer({ do: 'add', tenant: 'not a tenant' })).toEqual({
    kind: 'unavailable',
    diagnostic: 'the tenant domain directory could not be written',
  })
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([])
})

test('a registration that succeeds is told once, with the tenant; one that does not is not told', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const told: string[] = []
  const directory = openTenantDirectory({
    file,
    register: async entry =>
      entry.tenant === textOf(TENANT_A)
        ? { kind: 'registered' }
        : { kind: 'unavailable', diagnostic: 'registration rejected' },
    registered: tenant => told.push(tenant),
  })
  expect(await directory.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'ready' })
  expect(await directory.ensureRegistered(textOf(TENANT_B))).toMatchObject({ kind: 'unavailable' })
  expect(await directory.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'ready' })
  expect(told).toEqual([textOf(TENANT_A)])
})

test('a registration whose telling throws is registered all the same', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const directory = openTenantDirectory({
    file,
    register: async () => ({ kind: 'registered' }),
    registered: () => {
      throw new Error('the listener failed')
    },
  })
  expect(await directory.ensureRegistered(textOf(TENANT_A))).toMatchObject({
    kind: 'ready',
    entry: { tenant: textOf(TENANT_A) },
  })
  expect(await directory.standing(textOf(TENANT_A))).toBe('held')
  expect(JSON.parse(readFileSync(file, 'utf8')).tenants).toEqual([textOf(TENANT_A)])
})

test('a registration that failed to be written is not told', async () => {
  const { file } = workspace()
  writeEmpty(file)
  const told: string[] = []
  const directory = openTenantDirectory({
    file,
    register: async () => ({ kind: 'registered' }),
    registered: tenant => told.push(tenant),
  })
  mkdirSync(`${file}.${String(process.pid)}.tmp`)
  expect(await directory.ensureRegistered(textOf(TENANT_A))).toMatchObject({ kind: 'unavailable' })
  expect(told).toEqual([])
})
