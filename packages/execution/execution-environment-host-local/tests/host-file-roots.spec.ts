import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  acquisitionRef,
  originRef,
  type EnvironmentBinding,
  type FacilityResult,
  type FileRequest,
  type FilesScope,
  type FileSystemFacility,
  type ObjectToken,
  type ProviderAcquireInput,
  type ResourceLedger,
} from '@omne-harness/execution-environment-contract'
import { hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { createHostFilesEngine } from '../src/host-files.ts'
import { createHostFilesDomain, domainInternals } from '../src/host-domain.ts'
import { createHostFilesProvider } from '../src/host-provider.ts'

const bases: string[] = []

beforeEach(({ skip }) => {
  skip(process.platform !== 'linux' && process.platform !== 'darwin')
})

afterEach(async () => {
  await Promise.all(bases.splice(0).map(base => rm(base, { recursive: true, force: true })))
})

const tenant = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
})()

const text = (value: string) => new TextEncoder().encode(value)
const token = hostObjectToken

function request(path: string, named: ObjectToken | null, requestId: string): FileRequest<string> {
  return {
    requestId,
    access: { principal: 'subject-a', tenant },
    origin: originRef('call-1'),
    binding: { kind: 'host_machine' },
    path,
    named,
  }
}

const refused = (requestId: string) => ({ kind: 'rejected', requestId, reason: 'notAuthorized' })

type Place = Readonly<{ dir: string; file: string }>

async function base(): Promise<string> {
  const made = await realpath(await mkdtemp(join(tmpdir(), 'omne-exec-roots-')))
  bases.push(made)
  await mkdir(join(made, 'state'))
  return made
}

async function place(dir: string): Promise<Place> {
  await mkdir(join(dir, 'sub'), { recursive: true })
  const file = join(dir, 'file.txt')
  await writeFile(file, `${dir} bytes`)
  await writeFile(join(dir, 'sub', 'inner.txt'), 'inner')
  return { dir, file }
}

async function world(scopeOf: (a: string, b: string) => FilesScope) {
  const root = await base()
  const a = await place(join(root, 'a'))
  const b = await place(join(root, 'b'))
  const outside = await place(join(root, 'outside'))
  const state = join(root, 'state')
  const engine = createHostFilesEngine({ scope: scopeOf(a.dir, b.dir), stateDirectory: state })
  return { root, a, b, outside, state, engine, facility: engine.facilityFor('roots') }
}

type Operation = (
  facility: FileSystemFacility<unknown>,
  from: Place,
  to: Place,
) => Promise<FacilityResult<unknown>>

const reads: Readonly<Record<string, Operation>> = {
  read: async (f, from) => f.read(request(from.file, await token(from.file), 'read')),
  stat: async (f, from) => f.stat(request(from.file, await token(from.file), 'stat')),
  list: async (f, from) => f.list(request(from.dir, await token(from.dir), 'list')),
  search: async (f, from) =>
    f.search({
      ...request(from.dir, await token(from.dir), 'search'),
      pattern: text('inner'),
      match: 'content',
      recursive: true,
    }),
}

const writes: Readonly<Record<string, Operation>> = {
  replace: async (f, from) =>
    f.write({
      ...request(from.file, await token(from.file), 'replace'),
      bytes: text('replaced'),
      mode: 'replace',
    }),
  create: async (f, from) =>
    f.write({
      ...request(join(from.dir, 'created.txt'), await token(from.dir), 'create'),
      bytes: text('created'),
      mode: 'create',
    }),
  mkdir: async (f, from) =>
    f.mkdir({ ...request(join(from.dir, 'made'), await token(from.dir), 'mkdir'), parents: false }),
  remove: async (f, from) =>
    f.remove({ ...request(from.file, await token(from.file), 'remove'), recursive: false }),
}

const copy: Operation = async (f, from, to) =>
  f.copy({
    ...request(from.file, await token(from.file), 'copy'),
    target: { path: join(to.dir, 'copied.txt'), named: await token(to.dir) },
    replace: false,
  })

const move: Operation = async (f, from, to) =>
  f.move({
    ...request(from.file, await token(from.file), 'move'),
    target: { path: join(to.dir, 'moved.txt'), named: await token(to.dir) },
    replace: false,
  })

const everyOperation = { ...reads, ...writes }

for (const [name, operation] of Object.entries(everyOperation))
  it(`${name} is carried out below each of two roots and refused below neither, as one root refuses`, async () => {
    const severalRoots = await world((a, b) => ({ read: [a, b], write: [a, b] }))
    expect(await operation(severalRoots.facility, severalRoots.a, severalRoots.a)).toMatchObject({
      kind: 'done',
    })
    expect(await operation(severalRoots.facility, severalRoots.b, severalRoots.b)).toMatchObject({
      kind: 'done',
    })
    const outside = await operation(
      severalRoots.facility,
      severalRoots.outside,
      severalRoots.outside,
    )
    const oneRoot = await world(a => ({ read: a, write: a }))
    expect(outside).toEqual(await operation(oneRoot.facility, oneRoot.outside, oneRoot.outside))
    expect(outside).toEqual(refused(name))
  })

it('lets the deepest of two nested roots fence a path below both', async () => {
  const root = await base()
  const outer = await place(join(root, 'outer'))
  const inner = await place(join(outer.dir, 'inner'))
  const facility = createHostFilesEngine({
    scope: { read: [outer.dir, inner.dir] },
  }).facilityFor('nested')
  expect(await reads['read']!(facility, outer, outer)).toMatchObject({ kind: 'done' })
  expect(await reads['read']!(facility, inner, inner)).toMatchObject({ kind: 'done' })
  // Only the inner root is replaced; the outer one, which also holds the path, keeps its identity.
  await rename(inner.dir, join(outer.dir, 'inner-old'))
  const fresh = await place(inner.dir)
  expect(await reads['read']!(facility, fresh, fresh)).toEqual(refused('read'))
  expect(await reads['read']!(facility, outer, outer)).toMatchObject({ kind: 'done' })
})

it('pins each root to its own identity: a replaced root refuses, the other one serves', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [b, a] }))
  for (const own of [w.a, w.b])
    expect(await reads['read']!(w.facility, own, own)).toMatchObject({ kind: 'done' })
  await rename(w.a.dir, join(w.root, 'a-old'))
  const replaced = await place(w.a.dir)
  for (const [name, operation] of Object.entries(everyOperation)) {
    expect(await operation(w.facility, replaced, replaced), name).toEqual(refused(name))
    expect(await operation(w.facility, w.b, w.b), name).toMatchObject({ kind: 'done' })
  }
})

it('refuses a path from one root through a link into another root, as a link out of one root', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [a, b] }))
  await symlink(w.b.dir, join(w.a.dir, 'link'))
  const through = join(w.a.dir, 'link', 'file.txt')
  const named = await token(w.b.file)
  expect(await w.facility.read(request(through, named, 'read'))).toEqual(refused('read'))
  expect(
    await w.facility.write({
      ...request(through, named, 'replace'),
      bytes: text('x'),
      mode: 'replace',
    }),
  ).toEqual(refused('replace'))
  expect(await readFile(w.b.file, 'utf8')).toBe(`${w.b.dir} bytes`)
})

it('copies from one root to another, and moves across two write roots whole or not at all', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [a, b] }))
  expect(await copy(w.facility, w.a, w.b)).toMatchObject({ kind: 'done' })
  expect(await readFile(join(w.b.dir, 'copied.txt'), 'utf8')).toBe(`${w.a.dir} bytes`)
  const moved = await move(w.facility, w.a, w.b)
  const target = join(w.b.dir, 'moved.txt')
  if (moved.kind === 'done') {
    expect(await readFile(target, 'utf8')).toBe(`${w.a.dir} bytes`)
    await expect(access(w.a.file)).rejects.toThrow()
    return
  }
  expect(moved).toEqual({ kind: 'rejected', requestId: 'move', reason: 'unsupported' })
  expect(await readFile(w.a.file, 'utf8')).toBe(`${w.a.dir} bytes`)
  await expect(access(target)).rejects.toThrow()
})

it('refuses every operation of a side given no roots, and leaves the other side alone', async () => {
  const noWrites = await world(a => ({ read: [a], write: [] }))
  for (const [name, operation] of Object.entries(writes))
    expect(await operation(noWrites.facility, noWrites.a, noWrites.a), name).toEqual(refused(name))
  for (const [name, operation] of Object.entries(reads))
    expect(await operation(noWrites.facility, noWrites.a, noWrites.a), name).toMatchObject({
      kind: 'done',
    })
  const noReads = await world(a => ({ read: [], write: [a] }))
  for (const [name, operation] of Object.entries(reads))
    expect(await operation(noReads.facility, noReads.a, noReads.a), name).toEqual(refused(name))
  for (const [name, operation] of Object.entries(writes))
    expect(await operation(noReads.facility, noReads.a, noReads.a), name).toMatchObject({
      kind: 'done',
    })
})

it('closes a handle issued below the second root, and refuses a close below no root', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [a] }))
  const read = await w.facility.read(request(w.b.file, await token(w.b.file), 'read'))
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  const handle = read.value.handle
  const close = (path: string) =>
    w.facility.close({ ...request(path, handle.object, 'close'), handle })
  expect(await close(w.outside.file)).toEqual(refused('close'))
  expect(await close(w.b.file)).toMatchObject({ kind: 'done' })
})

it('commits a batch below one root, and a batch across two roots whole', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [a, b] }))
  const commit = async (requestId: string, places: readonly Place[]) =>
    w.facility.commitBatch({
      requestId,
      access: { principal: 'subject-a', tenant },
      origin: originRef('call-1'),
      binding: { kind: 'host_machine' },
      entries: await Promise.all(
        places.map(async own => ({
          path: join(own.dir, `${requestId}.txt`),
          named: await token(own.dir),
          bytes: text(requestId),
          expectedVersion: null,
        })),
      ),
    })
  expect(await commit('one', [w.a])).toMatchObject({
    kind: 'done',
    value: { kind: 'committed', published: [join(w.a.dir, 'one.txt')] },
  })
  const across = await commit('across', [w.a, w.b])
  const written = [join(w.a.dir, 'across.txt'), join(w.b.dir, 'across.txt')]
  if (across.kind === 'done') {
    expect(across.value).toMatchObject({ kind: 'committed', published: written })
    for (const path of written) expect(await readFile(path, 'utf8')).toBe('across')
    return
  }
  expect(across).toEqual({ kind: 'rejected', requestId: 'across', reason: 'unsupported' })
  for (const path of written) await expect(access(path)).rejects.toThrow()
  expect(await commit('outside', [w.a, w.outside])).toEqual(refused('outside'))
})

it('refuses a batch with one entry below no root, and writes none of it', async () => {
  const w = await world((a, b) => ({ read: [a, b], write: [a, b] }))
  const entries = await Promise.all(
    [w.a, w.outside].map(async own => ({
      path: join(own.dir, 'mixed.txt'),
      named: await token(own.dir),
      bytes: text('mixed'),
      expectedVersion: null,
    })),
  )
  expect(
    await w.facility.commitBatch({
      requestId: 'mixed',
      access: { principal: 'subject-a', tenant },
      origin: originRef('call-1'),
      binding: { kind: 'host_machine' },
      entries,
    }),
  ).toEqual(refused('mixed'))
  for (const entry of entries) await expect(access(entry.path)).rejects.toThrow()
})

type ScopeRef = ProviderAcquireInput['scope']
const isScopeText = (value: string): value is ScopeRef['ref'] => value.length > 0
const scopeText = 'scope-1'
if (!isScopeText(scopeText)) throw new TypeError('empty scope')
const scopeRef: ScopeRef = { ref: scopeText }

const host: EnvironmentBinding = { kind: 'host_machine' }
const ledger: ResourceLedger = {
  closed: new AbortController().signal,
  plan: async () => 'recorded',
  permit: async () => 'confirmed',
  adopt: async () => 'confirmed',
  stopped: async () => 'recorded',
}

it('takes one set of roots in another order as the same placement and the same engine', async () => {
  const root = await base()
  const a = await place(join(root, 'a'))
  const b = await place(join(root, 'b'))
  const domain = createHostFilesDomain()
  const internals = domainInternals(domain)
  if (internals === undefined) throw new Error('no internals')
  const joined: (FilesScope | undefined)[] = []
  const joinEngine = internals.joinEngine.bind(internals)
  Object.assign(internals, {
    joinEngine: (...input: Parameters<typeof joinEngine>) => {
      joined.push(input[0].scope)
      return joinEngine(...input)
    },
  })
  const providerOf = () => createHostFilesProvider({ domain, stateDirectory: join(root, 'state') })
  const inputOf = (
    provider: ReturnType<typeof providerOf>,
    key: string,
    filesScope: FilesScope,
  ): ProviderAcquireInput => ({
    acquisition: acquisitionRef(key),
    origin: originRef('call-1'),
    scope: scopeRef,
    tenant,
    ledger,
    placement: {
      kind: 'placement',
      requirement: { allowedBindings: [host], facilities: ['files'], isolation: [] },
      binding: host,
      provider: { name: provider.name, generation: provider.generation, version: provider.version },
      continuity: { kind: 'not_guaranteed' },
      quotaDomain: provider.quotaDomain,
      filesScope,
    },
  })
  const engineOf = (input: ProviderAcquireInput) =>
    internals.find({
      tenant: input.tenant,
      acquisition: input.acquisition,
      origin: input.origin,
      scope: input.scope,
      placement: input.placement,
    })?.engine
  const provider = providerOf()
  const first = inputOf(provider, 'same', { read: [a.dir, b.dir], write: [b.dir, a.dir] })
  const acquired = await provider.acquire(first)
  if (acquired.kind !== 'acquired') throw new Error(JSON.stringify(acquired))
  const reordered = { read: [b.dir, a.dir], write: [a.dir, b.dir] }
  expect(await provider.acquire(inputOf(provider, 'same', reordered))).toMatchObject({
    kind: 'acquired',
    lease: acquired.lease,
  })
  const repeated = { read: [b.dir, a.dir, a.dir], write: [a.dir, b.dir] }
  const other = inputOf(provider, 'other', repeated)
  expect(await provider.acquire(other)).toMatchObject({ kind: 'acquired' })
  const second = providerOf()
  const elsewhere = inputOf(second, 'elsewhere', reordered)
  expect(await second.acquire(elsewhere)).toMatchObject({ kind: 'acquired' })
  expect(engineOf(first)).toBeDefined()
  for (const input of [other, elsewhere]) expect(engineOf(input)).toBe(engineOf(first))
  // Each provider joins the engine without a scope when it is made, and this scope once.
  expect(joined).toEqual([{}, first.placement.filesScope, {}, reordered])
  expect(
    await provider.acquire(inputOf(provider, 'same', { read: [a.dir], write: [a.dir, b.dir] })),
  ).toEqual({ kind: 'rejected', reason: 'acquisitionConflict' })
})
