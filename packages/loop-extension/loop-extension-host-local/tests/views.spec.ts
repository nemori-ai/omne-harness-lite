import { describe, expect, it } from 'vitest'
import { capabilityId, readBodyText, type AssetLayerSource } from '@omne-harness/assets'
import {
  LOOP_EXTENSION_CATEGORY,
  type BuiltinExtensions,
  type TenantExtensionSources,
} from '@omne-harness/loop-extension-contract'
import { createEnabledExtensionsViews } from '@omne-harness/loop-extension-host-local'
import { NO_BUILTINS, probe, reader, tenantA } from './world.ts'

/** Sources that hold nothing, with a switch for each way they can fail and a count of the reads of the basis. */
function sources(
  options: Partial<{
    list: 'unavailable'
    basis(): Promise<{ assets: string; settings: string } | undefined>
  }> = {},
) {
  const listeners = new Set<() => void>()
  const counted = { basis: 0 }
  const layer: AssetLayerSource = {
    layer: 'tenant',
    async list() {
      if (options.list === 'unavailable') return { layer: 'tenant', state: 'unavailable' }
      return {
        layer: 'tenant',
        state: 'read',
        page: { items: [], next: null, completeness: 'complete' },
      }
    },
    candidates: async () => ({ layer: 'tenant', state: 'read', candidates: [] }),
  }
  const given: TenantExtensionSources = {
    layers: [layer],
    body: async () => undefined,
    run: async () => ({ kind: 'absent' }),
    locate: async () => ({ kind: 'absent' }),
    async basis() {
      counted.basis += 1
      return options.basis === undefined ? { assets: '1', settings: '1' } : options.basis()
    },
    changes: {
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  const change = () => {
    for (const listener of listeners) listener()
  }
  return { given, counted, change }
}

const turn = () => new Promise<void>(resolve => setImmediate(resolve))
const viewsOf = (
  given: TenantExtensionSources | undefined,
  builtins: Pick<BuiltinExtensions, 'lookup'> = NO_BUILTINS,
) => createEnabledExtensionsViews<string>({ sources: { of: async () => given }, builtins })
const empty = { kind: 'view', view: { members: [], basis: { assets: '1', settings: '1' } } }

function documentOf(value: unknown) {
  const read = readBodyText(JSON.stringify(value), {
    maxBytes: 10_000,
    maxDepth: 10,
    maxItems: 20,
    maxMembers: 20,
    maxStringLength: 200,
    maxNumberLength: 20,
  })
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}

/** One enabled extension, as the layers of the tenant give it. */
function oneExtension(
  declared: object,
  change: Partial<TenantExtensionSources> = {},
): TenantExtensionSources {
  const made = capabilityId(LOOP_EXTENSION_CATEGORY, 'probe')
  if (!made.ok) throw new Error('not a capability identity')
  const of = { capability: made.id, asset: 'asset/probe', version: 'v1' }
  const layer: AssetLayerSource = {
    layer: 'tenant',
    list: async () => ({
      layer: 'tenant',
      state: 'read',
      page: { items: [{ ...of, enabled: true }], next: null, completeness: 'complete' },
    }),
    candidates: async () => ({ layer: 'tenant', state: 'read', candidates: [of] }),
  } as never
  return {
    ...sources().given,
    layers: [layer],
    body: async () => documentOf({ declaration: { ...probe('probe'), ...declared } }),
    ...change,
  }
}

describe('an extension by its name', () => {
  const registered = (placedBy?: string): Pick<BuiltinExtensions, 'lookup'> => ({
    lookup: () => ({
      kind: 'registered',
      invoke: async () => ({ kind: 'output', value: { kind: 'observed' } }),
      ...(placedBy === undefined ? {} : { placedBy }),
    }),
  })
  const named = (given: TenantExtensionSources | undefined, builtins = registered()) =>
    viewsOf(given, builtins).named(reader(tenantA), 'probe')

  it('is usable with its builtin there, though its setting is off', async () => {
    expect(await named(oneExtension({}))).toMatchObject({ kind: 'usable', runs: 'builtin' })
  })

  it.each([
    ['it is not registered', { kind: 'absent' }, { kind: 'unusable', why: 'no-builtin' }],
    ['two claim the name', { kind: 'conflict' }, { kind: 'unusable', why: 'no-builtin' }],
    ['the registrations cannot be read', { kind: 'unavailable' }, { kind: 'unavailable' }],
  ] as const)('with a builtin of which %s is not usable', async (_, found, standing) => {
    expect(await named(oneExtension({}), { lookup: () => found })).toMatchObject(standing)
  })

  it('that runs a command asks for no builtin; one of another name is not held', async () => {
    const command = { kind: 'command', interpreter: 'node', entry: 'x.mjs', timeout: 'PT5S' }
    const given = oneExtension({ implementation: command })
    expect(await named(given, { lookup: () => ({ kind: 'absent' }) })).toMatchObject({
      kind: 'usable',
      runs: 'command',
    })
    expect(await viewsOf(given, registered()).named(reader(tenantA), 'other')).toEqual({
      kind: 'unusable',
      why: 'not-held',
    })
  })

  it('of the code of a plugin is usable only with the leave of the person to see a session', async () => {
    const leave = (given: boolean) =>
      oneExtension({}, { mayTakeContent: async by => given && by === 'plugin:packer' })
    expect((await named(leave(true), registered('plugin:packer'))).kind).toBe('usable')
    expect(await named(leave(false), registered('plugin:packer'))).toEqual({
      kind: 'unusable',
      why: 'plugin-not-let',
    })
    expect((await named(leave(false))).kind, 'code of the system').toBe('usable')
  })

  it('is unavailable, and not missing, while the tenant cannot be read', async () => {
    expect((await named(undefined)).kind).toBe('unavailable')
    expect((await named(sources({ list: 'unavailable' }).given)).kind).toBe('unavailable')
    expect(await named(sources().given)).toMatchObject({ kind: 'unusable' })
  })

  it('is read with the view: many names of one moment cost one computation', async () => {
    const s = sources()
    const views = viewsOf(s.given)
    await Promise.all(['a', 'b', 'c'].map(name => views.named(reader(tenantA), name)))
    await views.read(reader(tenantA))
    expect(s.counted.basis).toBe(1)
  })
})

describe('the view of a tenant', () => {
  it.each([
    ['the sources of the tenant are away', undefined],
    ['the holdings cannot be read', sources({ list: 'unavailable' }).given],
    [
      'the revisions of the sources cannot be read',
      sources({ basis: async () => undefined }).given,
    ],
    [
      'the revisions of the sources cannot be read',
      sources({ basis: () => Promise.reject(new Error('away')) }).given,
    ],
  ] as const)('is unavailable and says why: %s', async (diagnostic, given) => {
    expect(await viewsOf(given).read(reader(tenantA))).toEqual({ kind: 'unavailable', diagnostic })
  })

  it('gives up after three computations when a change arrives during each one', async () => {
    const s = sources({
      async basis() {
        s.change()
        return { assets: '1', settings: '1' }
      },
    })
    expect(await viewsOf(s.given).read(reader(tenantA))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the sources kept changing',
    })
    expect(s.counted.basis).toBe(3)
  })

  it('computes once for the readers of one moment, and again only after a change', async () => {
    const s = sources()
    const views = viewsOf(s.given)
    expect(await Promise.all([views.read(reader(tenantA)), views.read(reader(tenantA))])).toEqual([
      empty,
      empty,
    ])
    expect(s.counted.basis).toBe(1)
    s.change()
    expect(await views.read(reader(tenantA))).toEqual(empty)
    expect(s.counted.basis).toBe(2)
  })

  it('an unreadable computation that a change overtook does not drop the computation that came after it', async () => {
    const first = Promise.withResolvers<undefined>()
    const second = Promise.withResolvers<{ assets: string; settings: string }>()
    const answers = [first.promise, second.promise]
    const s = sources({ basis: () => answers.shift() ?? Promise.resolve(undefined) })
    const views = viewsOf(s.given)
    const overtaken = views.read(reader(tenantA))
    await turn()
    s.change()
    const current = views.read(reader(tenantA))
    await turn()
    expect(s.counted.basis).toBe(2)
    first.resolve(undefined)
    expect(await overtaken).toMatchObject({ kind: 'unavailable' })
    const joined = views.read(reader(tenantA))
    second.resolve({ assets: '1', settings: '1' })
    expect(await Promise.all([current, joined])).toEqual([empty, empty])
    expect(s.counted.basis).toBe(2)
  })

  it('answers that it is closed once it is closed, to a read that began before as well', async () => {
    const asked = Promise.withResolvers<TenantExtensionSources | undefined>()
    const views = createEnabledExtensionsViews<string>({
      sources: { of: () => asked.promise },
      builtins: NO_BUILTINS,
    })
    const early = views.read(reader(tenantA))
    views.close()
    asked.resolve(sources().given)
    const closed = { kind: 'unavailable', diagnostic: 'the views are closed' }
    expect(await early).toEqual(closed)
    expect(await views.read(reader(tenantA))).toEqual(closed)
  })
})
