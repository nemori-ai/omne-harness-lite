import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, expect, it, vi } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  acquisitionRef,
  createRecoveryAccess,
  filesFacility,
  originRef,
  type EnvironmentBinding,
  type EnvironmentProvider,
  type FilesScope,
  type FileSystemFacility,
  type ObjectToken,
  type OriginalAcquisition,
  type ProviderAcquireInput,
  type ResourceLedger,
} from '@omne-harness/execution-environment-contract'
import { createEnvironmentRegistry } from '@omne-harness/execution-environment'
import {
  createHostFilesDomain,
  createHostFilesProvider,
  hostObjectToken,
  type HostFilesDiagnostic,
  type HostFilesDomain,
} from '@omne-harness/execution-environment-host-local'
import {
  createHostFilesDomain as createSourceDomain,
  domainInternals,
  type DomainRecord as SourceRecord,
  type HostFilesDomain as SourceDomain,
} from '../src/host-domain.ts'
import { createHostFilesProvider as createSourceProvider } from '../src/host-provider.ts'
import type { RetainedProcessIndex } from '../src/host-retained-processes.ts'

const control = vi.hoisted(() => ({
  marker: 'held-by-test',
  closeFails: 0,
  entered: (): void => undefined,
  release: (): void => undefined,
  released: Promise.resolve(),
  entry: Promise.resolve(),
  closed: 0,
}))

function holdNextOpen(): void {
  control.entry = new Promise<void>(resolve => {
    control.entered = resolve
  })
  control.released = new Promise<void>(resolve => {
    control.release = resolve
  })
}

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    async open(...args: Parameters<typeof actual.open>) {
      if (String(args[0]).includes(control.marker)) {
        control.entered()
        await control.released
      }
      const handle = await actual.open(...args)
      const close = handle.close.bind(handle)
      handle.close = async () => {
        if (control.closeFails > 0) {
          control.closeFails--
          throw new Error('injected close failure on a live descriptor')
        }
        await close()
        control.closed++
      }
      return handle
    },
  }
})

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { holdNativeInput } = await import('./windows-files/native-control.ts')
  return {
    ...actual,
    spawn(...args: Parameters<typeof actual.spawn>) {
      const child = actual.spawn(...args)
      holdNativeInput(child, {
        marker: control.marker,
        entered: () => control.entered(),
        released: () => control.released,
      })
      return child
    },
  }
})

const roots: string[] = []

afterEach(async () => {
  control.release()
  control.closeFails = 0
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function tenantOf(account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}

const tenantA = tenantOf('acc_0123456789abcdefghjkmnpqrs')
const tenantB = tenantOf('acc_0123456789abcdefghjkmnpqrt')
const host: EnvironmentBinding = { kind: 'host_machine' }
const ledger: ResourceLedger = {
  closed: new AbortController().signal,
  plan: async () => 'recorded',
  permit: async () => 'confirmed',
  adopt: async () => 'confirmed',
  stopped: async () => 'recorded',
}

type ScopeRef = ProviderAcquireInput['scope']
function isScopeText(text: string): text is ScopeRef['ref'] {
  return text.length > 0
}
function scopeOf(text: string): ScopeRef {
  if (!isScopeText(text)) throw new TypeError('empty scope')
  return { ref: text }
}
const scope1 = scopeOf('scope-1')

function inputFor(
  provider: EnvironmentProvider,
  key: string,
  tenant: TenantId = tenantA,
): ProviderAcquireInput {
  return {
    acquisition: acquisitionRef(key),
    origin: originRef('call-1'),
    scope: scope1,
    tenant,
    ledger,
    placement: {
      kind: 'placement',
      requirement: { allowedBindings: [host], facilities: ['files'], isolation: [] },
      binding: host,
      provider: { name: provider.name, generation: provider.generation, version: provider.version },
      continuity: { kind: 'not_guaranteed' },
      quotaDomain: provider.quotaDomain,
    },
  }
}

function originalOf(input: ProviderAcquireInput): OriginalAcquisition {
  return {
    tenant: input.tenant,
    acquisition: input.acquisition,
    origin: input.origin,
    scope: input.scope,
    placement: input.placement,
  }
}

async function leaseOf(provider: EnvironmentProvider, input: ProviderAcquireInput) {
  const acquired = await provider.acquire(input)
  if (acquired.kind !== 'acquired') throw new Error(`expected a lease: ${JSON.stringify(acquired)}`)
  const files = acquired.lease.facility('files')
  if (files === undefined) throw new Error('expected files')
  return { lease: acquired.lease, files }
}

async function notes(name = 'notes.txt', contents = 'before') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omne-host-domain-')))
  roots.push(root)
  const path = join(root, name)
  await writeFile(path, contents)
  return { path, named: await hostObjectToken(path) }
}

function base(path: string, named: ObjectToken, requestId: string, tenant: TenantId = tenantA) {
  return {
    requestId,
    access: { principal: 'subject', tenant },
    origin: originRef('call-1'),
    binding: host,
    path,
    named,
  }
}

function write(files: FileSystemFacility<unknown>, path: string, named: ObjectToken, id: string) {
  return files.write({
    ...base(path, named, id),
    bytes: new TextEncoder().encode(`written-by-${id}`),
    mode: 'replace',
  })
}

function quotaOf(perTenant: number, global: number | null = null) {
  return () => ({ perTenant, global })
}

async function settledOrPending<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>(r => setTimeout(r, 20, 'pending'))])
}

it('keeps a settlement pending while the files part drains, and then answers what the browser part says', async () => {
  const provider = createHostFilesProvider({
    domain: createHostFilesDomain(),
    drainBoundMs: 20,
    devices: [
      {
        key: 'screen',
        descriptor: { key: 'screen', operations: [], guarded: [] },
        facility: () => ({}) as never,
        release: async () => ({ kind: 'unknown' }),
        prerequisites: async () => 'satisfied',
      },
    ],
  })
  const held = await notes('held-by-test-settle.txt')
  holdNextOpen()
  const input = inputFor(provider, 'settling')
  const { files } = await leaseOf(provider, input)
  const running = write(files, held.path, held.named, 'in-flight')
  await control.entry
  expect(await provider.settleAcquisition(originalOf(input))).toMatchObject({ kind: 'pending' })
  control.release()
  expect(await running).toMatchObject({ kind: 'done' })
  expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'unknown' })
})

it('drains one acquisition on release: pending with no resources while an operation runs, and the slot stays taken', async () => {
  const domain = createHostFilesDomain({ quota: quotaOf(2) })
  const diagnostics: HostFilesDiagnostic[] = []
  const provider = createHostFilesProvider({
    domain,
    drainBoundMs: 20,
    diagnose: d => diagnostics.push(d),
  })
  const held = await notes(`${'held-by-test'}.txt`)
  const other = await notes('other.txt')
  holdNextOpen()
  const first = await leaseOf(provider, inputFor(provider, 'first'))
  const second = await leaseOf(provider, inputFor(provider, 'second'))
  const running = write(first.files, held.path, held.named, 'in-flight')
  await control.entry
  expect(await first.lease.release()).toEqual({ kind: 'pending', resources: [] })
  expect(diagnostics).toMatchObject([
    { kind: 'drainBoundExceeded', inFlight: 1, openDescriptors: 0, acquisition: 'first' },
  ])
  expect(await provider.acquire(inputFor(provider, 'third'))).toEqual({
    kind: 'rejected',
    reason: 'quotaExceeded',
  })
  expect(await write(second.files, other.path, other.named, 'second-ok')).toMatchObject({
    kind: 'done',
  })
  expect(await write(first.files, other.path, other.named, 'late')).toEqual({
    kind: 'rejected',
    requestId: 'late',
    reason: 'closed',
  })
  control.release()
  expect(await running).toMatchObject({ kind: 'done', requestId: 'in-flight' })
  expect(await readFile(held.path, 'utf8')).toBe('written-by-in-flight')
  expect(await first.lease.release()).toEqual({ kind: 'released' })
  expect((await leaseOf(provider, inputFor(provider, 'third'))).lease).toBeDefined()
  expect(await first.lease.release()).toEqual({ kind: 'released' })
  expect(await provider.acquire(inputFor(provider, 'fourth'))).toEqual({
    kind: 'rejected',
    reason: 'quotaExceeded',
  })
})

it.skipIf(process.platform === 'win32')(
  'keeps a live descriptor whose close failed with its acquisition, until a maintenance retry closes it',
  async () => {
    const domain = createHostFilesDomain()
    const provider = createHostFilesProvider({ domain, drainBoundMs: 20 })
    const file = await notes()
    const { lease, files } = await leaseOf(provider, inputFor(provider, 'owner'))
    control.closeFails = 2
    const read = await files.read(base(file.path, file.named, 'read'))
    expect(read).toMatchObject({
      kind: 'done',
      value: { bytes: new TextEncoder().encode('before') },
    })
    expect(await provider.retire()).toEqual({ kind: 'pending', resources: [] })
    await expect(lease.invalidated).resolves.toEqual({
      source: 'provider',
      reason: 'providerRetired',
    })
    expect(await provider.inspectAcquisition(originalOf(inputFor(provider, 'owner')))).toEqual({
      kind: 'pending',
      phase: 'releasing',
      resources: [],
    })
    const closedBefore = control.closed
    expect(await domain.maintain()).toEqual({ pending: 0 })
    expect(control.closed).toBe(closedBefore + 1)
    expect(await provider.inspectAcquisition(originalOf(inputFor(provider, 'owner')))).toEqual({
      kind: 'settled',
    })
    expect(await provider.retire()).toEqual({ kind: 'drained' })
  },
)

it.skipIf(process.platform === 'win32')(
  'keeps an error-path descriptor with its acquisition and settles only after it is closed',
  async () => {
    const domain = createHostFilesDomain()
    const provider = createHostFilesProvider({ domain, drainBoundMs: 20 })
    const file = await notes()
    const input = inputFor(provider, 'error-path')
    const { files } = await leaseOf(provider, input)
    control.closeFails = 2
    const refused = await files.read(base(file.path, { token: 'other:object' }, 'mismatch'))
    expect(refused).toEqual({ kind: 'rejected', requestId: 'mismatch', reason: 'conflict' })
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({
      kind: 'pending',
      resources: [],
    })
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
    expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
  },
)

it('never lets one acquisition close a handle another acquisition holds on the same file', async () => {
  const domain = createHostFilesDomain()
  const provider = createHostFilesProvider({ domain })
  const file = await notes()
  const a = await leaseOf(provider, inputFor(provider, 'a'))
  const b = await leaseOf(provider, inputFor(provider, 'b'))
  control.closeFails = 1
  const readA = await a.files.read(base(file.path, file.named, 'read-a'))
  const readB = await b.files.read(base(file.path, file.named, 'read-b'))
  if (readA.kind !== 'done' || readB.kind !== 'done') throw new Error('expected reads')
  expect(readA.value.handle.generation).not.toBe(readB.value.handle.generation)
  expect(
    await b.files.close({
      ...base(file.path, file.named, 'b-closes-a'),
      handle: readA.value.handle,
    }),
  ).toEqual({ kind: 'unknown', requestId: 'b-closes-a' })
  expect(
    await a.files.close({ ...base(file.path, file.named, 'a-closes'), handle: readA.value.handle }),
  ).toEqual({ kind: 'done', requestId: 'a-closes', value: { handle: readA.value.handle } })
})

it.skipIf(process.platform === 'win32')(
  'shares quota and original records across a provider reload in one domain, and settles through the new generation',
  async () => {
    const domain = createHostFilesDomain({ quota: quotaOf(1) })
    const old = createHostFilesProvider({ domain, drainBoundMs: 20 })
    const file = await notes()
    const input = inputFor(old, 'before-reload')
    const { lease, files } = await leaseOf(old, input)
    control.closeFails = 2
    expect((await files.read(base(file.path, file.named, 'read'))).kind).toBe('done')
    expect(await old.retire()).toEqual({ kind: 'pending', resources: [] })

    const fresh = createHostFilesProvider({ domain, drainBoundMs: 20 })
    expect(fresh.quotaDomain).toBe(old.quotaDomain)
    expect(await fresh.acquire(inputFor(fresh, 'after-reload'))).toEqual({
      kind: 'rejected',
      reason: 'quotaExceeded',
    })
    expect(await fresh.listAcquisitions(scope1)).toEqual({
      kind: 'listed',
      acquisitions: [originalOf(input)],
    })
    expect(await fresh.inspectAcquisition(originalOf(input))).toEqual({
      kind: 'pending',
      phase: 'releasing',
      resources: [],
    })
    expect(await fresh.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
    expect(await write(files, file.path, file.named, 'revived')).toEqual({
      kind: 'rejected',
      requestId: 'revived',
      reason: 'closed',
    })
    expect(await settledOrPending(lease.invalidated)).toEqual({
      source: 'provider',
      reason: 'providerRetired',
    })
    expect((await leaseOf(fresh, inputFor(fresh, 'after-reload'))).lease).toBeDefined()
  },
)

it('lets a rebuilt registry settle the original acquisition through the recovery path, without a new acquisition', async () => {
  const domain = createHostFilesDomain()
  const recovery = { authorizeRecovery: async () => 'authorized' as const }
  const ports = {
    authority: {
      async authorize(access: { principal: unknown }) {
        return { kind: 'authorized', principal: access.principal, current: () => true } as const
      },
    },
    bindings: { lookup: async () => ({ kind: 'bound', tenant: tenantA }) as const },
  }
  const first = createEnvironmentRegistry<unknown>({ recovery, ...ports })
  first.registerFacility(filesFacility)
  const old = createHostFilesProvider({ domain, drainBoundMs: 20 })
  first.registerProvider(old)
  const placement = await first.resolvePlacement(
    { principal: 'subject', tenant: tenantA },
    {
      scope: scope1,
      requirement: { allowedBindings: [host], facilities: ['files'], isolation: [] },
    },
  )
  if (placement.kind !== 'placement') throw new Error('expected a placement')
  const acquired = await first.acquire(
    { principal: 'subject', tenant: tenantA },
    {
      acquisition: acquisitionRef('kept'),
      origin: originRef('call-1'),
      scope: scope1,
      placement,
      ledger,
      guard: { authorize: async () => 'authorized' },
    },
  )
  expect(acquired.kind).toBe('acquired')
  const original: OriginalAcquisition = {
    tenant: tenantA,
    acquisition: acquisitionRef('kept'),
    origin: originRef('call-1'),
    scope: scope1,
    placement,
  }
  const second = createEnvironmentRegistry<unknown>({ recovery, ...ports })
  second.registerFacility(filesFacility)
  const fresh = createHostFilesProvider({ domain, drainBoundMs: 20 })
  second.registerProvider(fresh)
  const access = createRecoveryAccess()
  expect(await second.inspectRecoveryAcquisition(access, original)).toEqual({
    kind: 'original',
    status: 'allocated',
    original,
    adoption: null,
  })
  const result = await second.recoverOwned(scope1, access, [original])
  if (result.kind !== 'recovered') throw new Error('expected a recovery')
  expect(result.settledAcquisitions).toEqual([{ original, outcome: 'settled' }])
  expect(result.unsupported).toEqual([])
  expect(result.unavailable).toEqual(
    process.platform === 'win32' || process.platform === 'darwin'
      ? [{ name: fresh.name, generation: fresh.generation, version: fresh.version }]
      : [],
  )
  expect(await second.inspectRecoveryAcquisition(access, original)).toMatchObject({
    status: 'settled',
  })
})

it('keeps old use when the quota is lowered, and lets only one of two racing acquisitions take the last slot', async () => {
  let perTenant = 2
  const domain = createHostFilesDomain({ quota: () => ({ perTenant, global: 3 }) })
  const provider = createHostFilesProvider({ domain })
  await leaseOf(provider, inputFor(provider, 'a1'))
  await leaseOf(provider, inputFor(provider, 'a2'))
  perTenant = 1
  expect(await provider.acquire(inputFor(provider, 'a3'))).toEqual({
    kind: 'rejected',
    reason: 'quotaExceeded',
  })
  expect(await provider.quota(tenantA)).toEqual({
    kind: 'declared',
    quota: { unit: 'unsettled-acquisition', perTenant: 1, global: 3 },
  })
  const [b1, b2] = await Promise.all([
    provider.acquire(inputFor(provider, 'b1', tenantB)),
    provider.acquire(inputFor(provider, 'b2', tenantB)),
  ])
  expect([b1.kind, b2.kind].sort()).toEqual(['acquired', 'rejected'])
  const tenantC = tenantOf('acc_0123456789abcdefghjkmnpqrv')
  perTenant = 5
  expect(await provider.acquire(inputFor(provider, 'c1', tenantC))).toEqual({
    kind: 'rejected',
    reason: 'globalCapacityExceeded',
  })
})

it('adds what the other workers say they hold to the quota of the tenant and of the machine', async () => {
  let global: number | null = null
  const domain = createHostFilesDomain({ quota: () => ({ perTenant: 2, global }) })
  const provider = createHostFilesProvider({ domain })
  const [a, b] = [tenantA, tenantB].map(tenant => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) throw new Error('tenant fixture did not encode')
    return text.value
  }) as [string, string]
  await leaseOf(provider, inputFor(provider, 'a1'))
  expect([domain.unsettled(null), domain.unsettled(a), domain.unsettled(b)]).toEqual([1, 1, 0])
  const asked: (string | null)[] = []
  const held = new Map<string | null, number>([
    [a, 1],
    [b, 0],
    [null, 2],
  ])
  const undo = domain.beside(async tenant => (asked.push(tenant), held.get(tenant) ?? 0))
  expect(await provider.acquire(inputFor(provider, 'a2'))).toEqual({
    kind: 'rejected',
    reason: 'quotaExceeded',
  })
  expect(asked).toEqual([a])
  global = 4
  await leaseOf(provider, inputFor(provider, 'b1', tenantB))
  expect(await provider.acquire(inputFor(provider, 'b2', tenantB))).toEqual({
    kind: 'rejected',
    reason: 'globalCapacityExceeded',
  })
  const later = domain.beside(async () => 99)
  undo()
  expect(await provider.acquire(inputFor(provider, 'a2'))).toEqual({
    kind: 'rejected',
    reason: 'quotaExceeded',
  })
  later()
  expect((await provider.acquire(inputFor(provider, 'a2'))).kind).toBe('acquired')
})

it('answers unrecorded, never notAllocated, for a generation the domain never issued, settles it on no word of its own, and answers conflict for another description', async () => {
  const before = createHostFilesProvider({ domain: createHostFilesDomain() })
  const input = inputFor(before, 'from-another-process')
  await leaseOf(before, input)
  const domain: HostFilesDomain = createHostFilesDomain()
  const after = createHostFilesProvider({ domain })
  expect(await after.inspectAcquisition(originalOf(input))).toEqual({ kind: 'unrecorded' })
  expect(await after.settleAcquisition(originalOf(input))).toEqual({ kind: 'unknown' })
  const own = inputFor(after, 'own')
  expect(await after.inspectAcquisition(originalOf(own))).toEqual({ kind: 'notAllocated' })
  await leaseOf(after, own)
  expect(
    await after.inspectAcquisition({ ...originalOf(own), origin: originRef('call-2') }),
  ).toEqual({ kind: 'conflict' })
  expect(await after.acquire({ ...own, origin: originRef('call-2') })).toEqual({
    kind: 'rejected',
    reason: 'acquisitionConflict',
  })
})

it('settles capacity after an unknown file result without rewriting the bytes', async () => {
  const domain = createHostFilesDomain()
  const provider = createHostFilesProvider({ domain })
  const file = await notes()
  const input = inputFor(provider, 'unknown-effect')
  const { files } = await leaseOf(provider, input)
  const answer = await files.write({
    ...base(file.path, { token: 'stale:object' }, 'stale'),
    bytes: new TextEncoder().encode('never'),
    mode: 'replace',
  })
  expect(answer.kind).toBe('rejected')
  expect(await provider.settleAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
  expect(await readFile(file.path, 'utf8')).toBe('before')
})

it('refuses to create a provider without a domain from this package', () => {
  expect(() => createHostFilesProvider(JSON.parse('{"domain":{"quotaDomain":"forged"}}'))).toThrow(
    TypeError,
  )
  expect(() => createHostFilesDomain({ quotaDomain: '' })).toThrow(RangeError)
})

const withScopes = process.platform === 'linux' && process.env['OMNE_HOST_COMMAND_LINUX'] === '1'

async function activeState(unit: string): Promise<string> {
  const { stdout } = await promisify(execFile)('systemctl', [
    '--user',
    'show',
    '-p',
    'ActiveState',
    '--value',
    unit,
  ])
  return stdout.trim()
}

it(
  'stops the processes of the drained acquisition only, and settles it once their stop is confirmed',
  { tags: ['slow'], skip: !withScopes },
  async () => {
    const domain = createHostFilesDomain()
    const provider = createHostFilesProvider({ domain })
    const scope = scopeOf(`scope-domain-${String(Date.now())}-${String(process.pid)}`)
    const firstInput = { ...inputFor(provider, 'first'), scope }
    const first = await leaseOf(provider, firstInput)
    const second = await leaseOf(provider, { ...inputFor(provider, 'second'), scope })
    const start = async (lease: typeof first.lease, requestId: string) => {
      const command = lease.facility('command')
      if (command === undefined) throw new Error('expected the command facility')
      const answer = await command.start({
        requestId,
        access: { principal: 'subject', tenant: tenantA },
        origin: originRef('call-1'),
        binding: host,
        executable: '/bin/sleep',
        args: ['300'],
        cwd: '/',
        env: {},
        outputMode: 'separate',
      })
      if (answer.kind !== 'done') throw new Error(`expected a start: ${JSON.stringify(answer)}`)
      return answer.value
    }
    const stopped = await start(first.lease, 'first-sleep')
    const kept = await start(second.lease, 'second-sleep')
    try {
      expect(await first.lease.release()).toEqual({ kind: 'released' })
      expect(await stopped.result).toMatchObject({ kind: 'failed', reason: 'effectUnknown' })
      expect(await activeState(stopped.process.id)).toBe('inactive')
      expect(await activeState(kept.process.id)).toBe('active')
      expect(await provider.inspectAcquisition(originalOf(firstInput))).toEqual({
        kind: 'settled',
      })
    } finally {
      await kept.stop('forced')
      await provider.retire()
    }
  },
)

const engineOfOpen = (record: SourceRecord) => {
  if (record.work === null) throw new Error('the acquisition is settled')
  return record.work.engine
}

const engineSealed = (record: SourceRecord, engine: ReturnType<typeof engineOfOpen>) => {
  const files = engine.facilityFor(record.owner)
  return files.commitBatch({
    requestId: 'after-drain',
    access: { principal: 'subject', tenant: tenantA },
    origin: originRef('call-1'),
    binding: host,
    entries: [],
  })
}

function recordOf(domain: SourceDomain, input: ProviderAcquireInput): SourceRecord {
  const record = domainInternals(domain)?.find(originalOf(input))
  if (record === undefined) throw new Error('expected the record of the acquisition')
  return record
}

it('seals the engine of an acquisition when its drain begins, as it seals the facade', async () => {
  const domain = createSourceDomain()
  const provider = createSourceProvider({ domain })
  const input = inputFor(provider, 'sealed')
  const { lease } = await leaseOf(provider, input)
  const record = recordOf(domain, input)
  const engine = engineOfOpen(record)
  expect(await engineSealed(record, engine)).not.toMatchObject({ reason: 'closed' })
  expect(await lease.release()).toEqual({ kind: 'released' })
  expect(await engineSealed(record, engine)).toEqual({
    kind: 'rejected',
    requestId: 'after-drain',
    reason: 'closed',
  })
})

it('keeps of a settled acquisition only what its slot answers from', async () => {
  const domain = createSourceDomain()
  const provider = createSourceProvider({ domain })
  const [input, other] = [inputFor(provider, 'kept-light'), inputFor(provider, 'kept-light-too')]
  for (const each of [input, other])
    expect(await (await leaseOf(provider, each)).lease.release()).toEqual({ kind: 'released' })
  const record = recordOf(domain, input)
  expect([record.state, record.work, record.lease]).toEqual(['settled', null, null])
  expect(record.invalidate).toBe(recordOf(domain, other).invalidate)
  expect(await provider.inspectAcquisition(originalOf(input))).toEqual({ kind: 'settled' })
  expect(await provider.acquire(input)).toMatchObject({ kind: 'unknown' })
})

it('seals the engine of an acquisition when its provider retires', async () => {
  const domain = createSourceDomain()
  const provider = createSourceProvider({ domain })
  const input = inputFor(provider, 'retired')
  await leaseOf(provider, input)
  const record = recordOf(domain, input)
  const engine = engineOfOpen(record)
  expect(await provider.retire()).toEqual({ kind: 'drained' })
  expect(await engineSealed(record, engine)).toMatchObject({ kind: 'rejected', reason: 'closed' })
})

it('gives providers of one files configuration one engine, and another configuration its own', async () => {
  const domain = createSourceDomain()
  const state = await realpath(await mkdtemp(join(tmpdir(), 'omne-host-engine-')))
  roots.push(state)
  const engineOf = async (
    { filesScope, ...options }: Readonly<{ filesScope?: FilesScope; limits?: object }>,
    key: string,
  ) => {
    const provider = createSourceProvider({ domain, ...options })
    const bare = inputFor(provider, key)
    const input =
      filesScope === undefined ? bare : { ...bare, placement: { ...bare.placement, filesScope } }
    await leaseOf(provider, input)
    return engineOfOpen(recordOf(domain, input))
  }
  const plain = await engineOf({}, 'plain-1')
  expect(await engineOf({}, 'plain-2')).toBe(plain)
  const both = { read: state, write: state }
  const rooted = await engineOf({ filesScope: both }, 'rooted-1')
  expect(rooted).not.toBe(plain)
  expect(await engineOf({ filesScope: { ...both } }, 'rooted-2')).toBe(rooted)
  expect(rooted.scope).toEqual(both)
  expect(plain.scope).toEqual({})
  // Another side of the scope under the same root is another configuration.
  const writeOnly = await engineOf({ filesScope: { write: state } }, 'write-only')
  expect(writeOnly).not.toBe(rooted)
  expect(writeOnly.scope).toEqual({ write: state })
  expect(await engineOf({ filesScope: both, limits: { listPageLimit: 5 } }, 'rooted-3')).not.toBe(
    rooted,
  )
  // One provider serves placements under different scopes, each from the engine of its scope.
  const provider = createSourceProvider({ domain })
  const under = async (filesScope: FilesScope | undefined, key: string) => {
    const bare = inputFor(provider, key)
    const input =
      filesScope === undefined ? bare : { ...bare, placement: { ...bare.placement, filesScope } }
    await leaseOf(provider, input)
    return engineOfOpen(recordOf(domain, input))
  }
  expect(await under(both, 'one-rooted')).toBe(rooted)
  expect(await under(undefined, 'one-plain')).toBe(plain)
  expect(await under(both, 'one-rooted-again')).toBe(rooted)
})

it('holds a lease to the directory its root was, and gives the next one the directory that is there by then', async () => {
  const provider = createSourceProvider({ domain: createSourceDomain() })
  const state = await realpath(await mkdtemp(join(tmpdir(), 'omne-host-laid-anew-')))
  roots.push(state)
  const root = join(state, 'copy')
  await mkdir(root)
  const lookingIn = async (key: string) => {
    const bare = inputFor(provider, key)
    const filesScope = { read: root, write: root }
    const placement = { ...bare.placement, filesScope }
    const { files } = await leaseOf(provider, { ...bare, placement })
    return async () => {
      const named = await hostObjectToken(root)
      const asked = { requestId: key, origin: bare.origin, path: root, named }
      const answer = await files.list({ ...asked, binding: placement.binding } as never)
      return answer.kind === 'rejected' ? answer.reason : answer.kind
    }
  }
  const first = await lookingIn('first')
  expect(await first()).toBe('done')
  await rename(root, join(state, 'gone'))
  await mkdir(root)
  expect(await first()).toBe('notAuthorized')
  expect(await (await lookingIn('second'))()).toBe('done')
  expect(await first()).toBe('notAuthorized')
})

it('joins the engine of a files scope once, hears its diagnostics, and leaves every engine when it retires', async () => {
  const domain = createSourceDomain()
  const state = await realpath(await mkdtemp(join(tmpdir(), 'omne-host-joins-')))
  roots.push(state)
  const internals = domainInternals(domain)
  if (internals === undefined) throw new Error('no internals')
  const joins: { scope: FilesScope | undefined; left: number; tell: (fact: never) => void }[] = []
  const joinEngine = internals.joinEngine.bind(internals)
  Object.assign(internals, {
    joinEngine: (...input: Parameters<typeof joinEngine>) => {
      const membership = joinEngine(...input)
      const joined = { scope: input[0].scope, left: 0, tell: input[1] as (fact: never) => void }
      joins.push(joined)
      return { engine: membership.engine, leave: () => ((joined.left += 1), membership.leave()) }
    },
  })
  const heard: unknown[] = []
  const provider = createSourceProvider({ domain, diagnose: fact => heard.push(fact) })
  const under = async (filesScope: FilesScope | undefined, key: string) => {
    const bare = inputFor(provider, key)
    const input =
      filesScope === undefined ? bare : { ...bare, placement: { ...bare.placement, filesScope } }
    await leaseOf(provider, input)
  }
  const both = { read: state, write: state }
  await under(both, 'rooted-1')
  await under({ ...both }, 'rooted-2')
  await under(undefined, 'bare')
  // The engine without a scope is joined when the provider is made, each scope when it is first named.
  expect(joins.map(joined => joined.scope)).toEqual([{}, both])
  joins[1]?.tell({
    kind: 'temporaryFileRemains',
    batch: 'b',
    path: '/p',
    temporary: '/t',
  } as never)
  expect(heard).toEqual([
    {
      kind: 'temporaryFileRemains',
      provider: provider.name,
      generation: provider.generation,
      batch: 'b',
      path: '/p',
      temporary: '/t',
    },
  ])
  expect(joins.map(joined => joined.left)).toEqual([0, 0])
  expect(await provider.retire()).toEqual({ kind: 'drained' })
  expect(joins.map(joined => joined.left)).toEqual([1, 1])
})

function countingIndex(pending: number, maintained: string[], name: string): RetainedProcessIndex {
  const unused = async (): Promise<never> => {
    throw new Error('not used by this test')
  }
  return {
    ready: async () => true,
    reserve: () => 'unavailable',
    commit: unused,
    commitStopping: unused,
    list: async () => [],
    resources: () => [],
    stop: async () => 'confirmed',
    stopRef: unused,
    output: unused,
    closeScope: async () => [],
    watchClosure: () => undefined,
    recover: async () => undefined,
    mayHold: async () => false,
    maintain: async () => {
      maintained.push(name)
      return pending
    },
    join: () => undefined,
    retire: () => undefined,
  }
}

function internalsOf(domain: SourceDomain) {
  const internals = domainInternals(domain)
  if (internals === undefined) throw new Error('missing domain internals')
  return internals
}

it('gives every provider of one state directory the same retained-process index, and another directory its own', () => {
  const internals = internalsOf(createSourceDomain())
  const made: string[] = []
  const make = (name: string) => () => {
    made.push(name)
    return countingIndex(0, [], name)
  }
  const first = internals.retainedProcesses('/state/a', make('first'))
  expect(internals.retainedProcesses('/state/a', make('again'))).toBe(first)
  expect(made).toEqual(['first'])
  const other = internals.retainedProcesses('/state/b', make('other'))
  expect(other).not.toBe(first)
  expect(made).toEqual(['first', 'other'])
})

it('adds up what every retained-process index still holds at a maintenance', async () => {
  const domain = createSourceDomain()
  const internals = internalsOf(domain)
  const maintained: string[] = []
  internals.retainedProcesses('/state/a', () => countingIndex(2, maintained, 'a'))
  internals.retainedProcesses('/state/b', () => countingIndex(3, maintained, 'b'))
  expect(await domain.maintain()).toEqual({ pending: 5 })
  expect(maintained.sort()).toEqual(['a', 'b'])
})

it('answers no pending work at a maintenance when no retained-process index holds any', async () => {
  const domain = createSourceDomain()
  internalsOf(domain).retainedProcesses('/state/a', () => countingIndex(0, [], 'a'))
  expect(await domain.maintain()).toEqual({ pending: 0 })
})
