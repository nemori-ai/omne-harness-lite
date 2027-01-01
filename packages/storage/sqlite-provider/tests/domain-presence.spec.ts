import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildMaterials,
  commitRequest,
  createProvider,
  DOMAIN,
  identity,
  kindOf,
  makeWorkspace,
  recordingLeases,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const fault = vi.hoisted(() => ({
  statDenied: null as string | null,
  writerFails: false,
  another: null as string | null,
}))

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const stat = ((path: Parameters<typeof actual.stat>[0], ...rest: unknown[]) =>
    fault.statDenied !== null && String(path) === fault.statDenied
      ? Promise.reject(
          Object.assign(new Error(`EACCES: permission denied, stat '${String(path)}'`), {
            code: 'EACCES',
            errno: -13,
            syscall: 'stat',
          }),
        )
      : (actual.stat as (...args: unknown[]) => unknown)(path, ...rest)) as typeof actual.stat
  // The file at this path is read as another file than the one a create made: someone replaced it.
  const real = stat as unknown as (...args: unknown[]) => Promise<Record<string, unknown>>
  const moved = (async (path: unknown, ...rest: unknown[]) => {
    const found = await real(path, ...rest)
    if (fault.another === null || String(path) !== fault.another) return found
    return { ...found, ino: Number(found['ino']) + 1 }
  }) as unknown as typeof actual.stat
  return { ...actual, stat: moved }
})

vi.mock('node:worker_threads', async importOriginal => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  return {
    ...actual,
    Worker: class extends actual.Worker {
      constructor(...args: ConstructorParameters<typeof actual.Worker>) {
        if (fault.writerFails && String(args[0]).includes('/worker/writer.'))
          throw Object.assign(new Error('EAGAIN'), { code: 'ERR_WORKER_INIT_FAILED' })
        super(...args)
      }
    },
  }
})

const hex = (text: string): string => Buffer.from(text, 'utf8').toString('hex')

let workspace: Workspace
let built: Built
const providers: Provider[] = []

const domainsDir = (): string => join(workspace.storageRoot, 'domains')
const domainFile = (): string => join(domainsDir(), `${hex(DOMAIN)}.sqlite`)

async function provide(leases = recordingLeases()): Promise<Provider> {
  const provider = await createProvider(workspace, built, {}, leases)
  providers.push(provider)
  return provider
}

async function existingDomain(): Promise<void> {
  const first = await provide()
  expect(kindOf(await first.storage.registerCombination(registration(built)))).toBe('registered')
  expect(kindOf(await first.storage.commit(commitRequest(built)))).toBe('committed')
  expect(await first.control.close({ initiator: 'disposal' })).toEqual({ kind: 'closed' })
}

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
})

afterEach(async () => {
  fault.statDenied = null
  fault.writerFails = false
  fault.another = null
  for (const provider of providers.splice(0))
    await provider.control.close({ initiator: 'disposal' }).catch(() => undefined)
  await workspace.remove()
})

it('answers an existing domain whose presence cannot be read as unavailable, not as unregistered', async () => {
  await existingDomain()
  const provider = await provide()
  fault.statDenied = domainFile()
  const second = commitRequest(built, { identity: identity({ operationKey: 'key-2' }) })
  expect(kindOf(await provider.storage.commit(second))).toBe(
    'rejected_before_accept/domain_unavailable',
  )
  expect(kindOf(await provider.storage.query(identity()))).toBe('unknown')
  fault.statDenied = null
  expect(kindOf(await provider.storage.commit(second))).toBe('committed')
  expect(kindOf(await provider.storage.query(identity()))).toBe('committed')
})

it('starts no Worker and removes no file when a registration cannot read the presence', async () => {
  await existingDomain()
  const before = (await readdir(domainsDir())).sort()
  const leases = recordingLeases()
  const provider = await provide(leases)
  fault.statDenied = domainFile()
  fault.writerFails = true
  expect(kindOf(await provider.storage.registerCombination(registration(built)))).toBe(
    'rejected_before_accept/domain_unavailable',
  )
  expect((await readdir(domainsDir())).sort()).toEqual(before)
  expect(leases.admitted.filter(name => name.includes('/writer/'))).toEqual([])
  fault.statDenied = null
  fault.writerFails = false
  expect(kindOf(await provider.storage.registerCombination(registration(built)))).toBe('registered')
  expect(kindOf(await provider.storage.query(identity()))).toBe('committed')
})

describe('a domain that could not be opened says which way, and the reason stays domain_unavailable', () => {
  const told = (result: Readonly<{ kind: string }>) => {
    const { kind, reason, diagnostic } = result as Record<string, unknown>
    return [kind, reason, diagnostic]
  }
  it.each([
    [
      'the presence of its file is not known',
      'domain_presence_unknown',
      async () => {
        const provider = await provide()
        fault.statDenied = domainFile()
        return provider
      },
    ],
    [
      'another generation still holds its writer',
      'writer_claim_held',
      async () => {
        const holding = await provide()
        await holding.storage.commit(
          commitRequest(built, { identity: identity({ operationKey: 'holding' }) }),
        )
        return provide()
      },
    ],
    [
      'its writer does not start',
      'worker_unavailable',
      async () => {
        const provider = await provide()
        fault.writerFails = true
        return provider
      },
    ],
  ] as const)('%s', async (_name, diagnostic, unable) => {
    await existingDomain()
    const { storage } = await unable()
    const expected = ['rejected_before_accept', 'domain_unavailable', diagnostic]
    const next = commitRequest(built, { identity: identity({ operationKey: 'key-2' }) })
    expect(told(await storage.commit(next))).toEqual(expected)
    expect(told(await storage.registerCombination(registration(built)))).toEqual(expected)
  })
})

const domainFiles = async (): Promise<string[]> =>
  (await readdir(domainsDir()).catch(() => [])).filter(name => name.startsWith(hex(DOMAIN)))

async function failedCreate(): Promise<void> {
  const failing = await buildMaterials(workspace, { suffix: '-f', migration: 'throw' })
  const provider = await createProvider(workspace, failing, {}, recordingLeases())
  providers.push(provider)
  expect(kindOf(await provider.storage.registerCombination(registration(failing)))).toBe(
    'rejected_before_accept/domain_unavailable',
  )
}

it('removes the file of a create that failed, with what the database keeps beside it', async () => {
  await failedCreate()
  expect(await domainFiles()).toEqual([])
})

it('leaves the file where it is when it is no longer the file the failed create made', async () => {
  fault.another = domainFile()
  await failedCreate()
  expect(await domainFiles()).toContain(`${hex(DOMAIN)}.sqlite`)
})

it('answers a file that holds no domain as not registered, and registers the domain into it', async () => {
  await mkdir(domainsDir(), { recursive: true })
  await writeFile(domainFile(), '')
  const provider = await provide()
  expect(kindOf(await provider.storage.commit(commitRequest(built)))).toBe(
    'rejected_before_accept/combination_unregistered',
  )
  expect(kindOf(await provider.storage.registerCombination(registration(built)))).toBe('registered')
  expect(kindOf(await provider.storage.commit(commitRequest(built)))).toBe('committed')
})
