import { describe, expect, it } from 'vitest'
import type { AssetLayerSource, Candidate } from '@omne-harness/assets'
import {
  DECLARATION_PATH,
  loopExtensionBodyContract,
  type BuiltinExtension,
  type TenantExtensionSources,
} from '@omne-harness/loop-extension-contract'
import {
  createBuiltinExtensions,
  createExtensionImplementations,
} from '@omne-harness/loop-extension-host-local'
import { succeed } from '@omne-harness/operation-result'
import { passageOf, probe, reader, tenantA } from './world.ts'

const member = { capability: 'probe', assetRef: 'asset/probe', version: 'v1' }
const candidate = (asset: string, disabled = false): Candidate => ({
  asset,
  version: 'v1',
  disabled,
  immutable: false,
  replaceLocked: false,
})

async function bodyOf(declaration: unknown): Promise<unknown> {
  const bytes = new TextEncoder().encode(JSON.stringify(declaration))
  const inspected = await loopExtensionBodyContract().layout!.inspect({
    manifest: async () =>
      succeed({ entries: [{ path: DECLARATION_PATH, bytes: bytes.length, digest: 'sha256:d' }] }),
    open: async () => succeed(bytes),
  })
  if ('failure' in inspected) throw new Error(JSON.stringify(inspected.failure))
  return inspected.ok
}

const layerOf = (
  name: AssetLayerSource['layer'],
  candidates: readonly Candidate[] | 'unavailable',
): AssetLayerSource => ({
  layer: name,
  list: async () => ({ layer: name, state: 'unavailable' }),
  candidates: async () =>
    candidates === 'unavailable'
      ? { layer: name, state: 'unavailable' }
      : { layer: name, state: 'read', candidates: [...candidates] },
})

type Given = Partial<{
  layers: readonly AssetLayerSource[]
  body(): Promise<unknown>
  away: 'absent' | 'throws'
  mayTakeContent(placedBy: string): Promise<boolean>
  placedBy: string
}>

function arranged(given: Given = {}) {
  const sources: TenantExtensionSources = {
    layers: given.layers ?? [layerOf('tenant', [candidate('asset/probe')])],
    body: given.body ?? (() => bodyOf(probe('probe'))),
    run: async () => ({ kind: 'absent' }),
    locate: async () => ({ kind: 'absent' }),
    basis: async () => undefined,
    changes: { subscribe: () => () => undefined },
    ...(given.mayTakeContent !== undefined && { mayTakeContent: given.mayTakeContent }),
  }
  const builtins = createBuiltinExtensions()
  const implementations = createExtensionImplementations<string>({
    sources: {
      async of() {
        if (given.away === 'throws') throw new Error('the assembly is away')
        return given.away === 'absent' ? undefined : sources
      },
    },
    builtins: {
      lookup(name, tenant) {
        const found = builtins.lookup(name, tenant)
        const { placedBy } = given
        return found.kind === 'registered' && placedBy !== undefined
          ? { ...found, placedBy }
          : found
      },
    },
  })
  const resolve = (asked = member) =>
    implementations.resolve({ ...reader(tenantA), passage: passageOf(asked) })
  return { builtins, implementations, resolve }
}

const unavailable = (diagnostic: string) => ({
  failure: { kind: 'unavailable', owner: 'loop-extension', diagnostic },
})
const HOLDING = 'the holding is disabled, removed or cannot be read'
const DECLARATION = 'the declaration of the recorded version cannot be read'

describe('the implementation of a recorded member', () => {
  it('is the registered builtin when one readable layer holds the asset enabled, whatever the other layers and candidates are', async () => {
    const a = arranged({
      layers: [
        layerOf('organization', 'unavailable'),
        layerOf('tenant', [candidate('asset/other'), candidate('asset/probe')]),
      ],
    })
    a.builtins.register('probe', async () => ({ kind: 'output', value: { kind: 'observed' } }))
    const resolved = await a.resolve()
    if (!('ok' in resolved)) throw new Error(JSON.stringify(resolved))
    expect(resolved.ok.implementation).toEqual(passageOf(member).implementation)
    expect(
      await resolved.ok.invoke({} as never, new AbortController().signal, { kind: 'fresh' }),
    ).toEqual({
      kind: 'output',
      value: { kind: 'observed' },
    })
  })

  it.each([
    [
      'the sources of the tenant are absent',
      { away: 'absent' },
      member,
      'the sources of the tenant are away',
    ],
    [
      'the sources of the tenant fail',
      { away: 'throws' },
      member,
      'the sources of the tenant are away',
    ],
    ['the name is empty', {}, { ...member, capability: '' }, HOLDING],
    [
      'the tenant holds another asset of that name',
      { layers: [layerOf('tenant', [candidate('asset/other')])] },
      member,
      HOLDING,
    ],
    [
      'the holding is disabled',
      { layers: [layerOf('tenant', [candidate('asset/probe', true)])] },
      member,
      HOLDING,
    ],
    ['no layer can be read', { layers: [layerOf('tenant', 'unavailable')] }, member, HOLDING],
    [
      'the body cannot be read',
      { body: () => Promise.reject(new Error('away')) },
      member,
      DECLARATION,
    ],
    [
      'the body is not a declaration',
      { body: async () => ({ kind: 'null' }) },
      member,
      DECLARATION,
    ],
    ['the body declares another name', { body: () => bodyOf(probe('other')) }, member, DECLARATION],
    ['the builtin is not registered', {}, member, 'the builtin implementation is not registered'],
  ] as const)('is unavailable when %s', async (_name, given, asked, diagnostic) => {
    expect(await arranged(given as Given).resolve(asked)).toEqual(unavailable(diagnostic))
  })

  it('hands what is said and found in a session to code of a plugin only while the person lets it, asked at each call', async () => {
    const asked: string[] = []
    const got: unknown[] = []
    let may = false
    const at = (position: string, placedBy: string | undefined) => {
      const a = arranged({
        body: () => bodyOf(probe('probe', { position } as never)),
        ...(placedBy !== undefined && { placedBy }),
        async mayTakeContent(by) {
          asked.push(by)
          return may
        },
      })
      a.builtins.register('probe', async given => {
        got.push(given)
        return { kind: 'output', value: { kind: 'veto', reason: 'seen' } }
      })
      return a.resolve()
    }
    const call = async (resolved: Awaited<ReturnType<typeof at>>) => {
      if (!('ok' in resolved)) throw new Error(JSON.stringify(resolved))
      const input = { subject: 'what was found' } as never
      return resolved.ok.invoke(input, new AbortController().signal, { kind: 'fresh' })
    }
    const nothing = { kind: 'output', value: { kind: 'observed' } }
    const inOne = await at('execution_started', 'plugin:views')
    expect(await call(inOne)).toEqual(nothing)
    may = true
    expect(await call(inOne)).toMatchObject({ value: { kind: 'veto' } })
    may = false
    expect(await call(inOne)).toEqual(nothing)
    expect(got).toEqual([{ subject: 'what was found', principal: expect.anything() }])
    expect(asked).toEqual(Array(3).fill('plugin:views'))
    await call(await at('live.before_open', 'plugin:views'))
    await call(await at('execution_started', undefined))
    expect([got.length, asked.length]).toEqual([3, 3])
  })

  it('is the builtin a definition names, for an extension the definition wrote itself: no holding is asked for', async () => {
    const { builtins, implementations } = arranged({ layers: [layerOf('tenant', 'unavailable')] })
    const passage = passageOf(member)
    const adopted = { owner: 'definitions', name: 'researcher', revision: '1', digest: 'd' }
    const written = { ...passage, implementation: adopted }
    const resolve = () => implementations.resolve({ ...reader(tenantA), passage: written })
    expect(await resolve()).toMatchObject({
      failure: { diagnostic: 'the builtin implementation is not registered' },
    })
    builtins.register('probe', async () => ({ kind: 'notStartedUnavailable' }))
    expect(await resolve()).toMatchObject({ ok: { implementation: adopted } })
  })

  it('is refused for an identity that is not of this group and names no builtin', async () => {
    const passage = passageOf(member)
    const command = {
      kind: 'command',
      interpreter: 'node',
      entry: 'a.js',
      timeout: 'PT1S',
    } as const
    const foreign = {
      ...passage,
      implementation: { ...passage.implementation, owner: 'tool' },
      declaration: { ...passage.declaration, implementation: command },
    }
    const implementations = createExtensionImplementations<string>({
      sources: { of: async () => undefined },
      builtins: createBuiltinExtensions(),
    })
    expect(await implementations.resolve({ ...reader(tenantA), passage: foreign })).toEqual({
      failure: {
        kind: 'invalid',
        field: 'implementation',
        reason: 'not an implementation of a loop extension',
      },
    })
  })
})

describe('the builtin implementations', () => {
  const notStarted = (): BuiltinExtension => async () => ({ kind: 'notStartedUnavailable' })

  it('a registration that left does not withdraw the one that took the name after it', () => {
    const builtins = createBuiltinExtensions()
    const first = builtins.register('probe', notStarted())
    first()
    expect(builtins.lookup('probe', tenantA)).toEqual({ kind: 'absent' })
    const invoke = notStarted()
    builtins.register('probe', invoke)
    first()
    expect(builtins.lookup('probe', tenantA)).toEqual({ kind: 'registered', invoke })
  })

  it('two different implementations of one name conflict, whoever came first; withdrawing one, the other stands', () => {
    const builtins = createBuiltinExtensions()
    const first = builtins.register('probe', notStarted())
    const invoke = notStarted()
    builtins.register('probe', invoke)
    expect(builtins.lookup('probe', tenantA)).toEqual({ kind: 'conflict' })
    first()
    expect(builtins.lookup('probe', tenantA)).toEqual({ kind: 'registered', invoke })
  })

  it('a call of an extension whose builtin name has two implementations is unavailable, saying they conflict', async () => {
    const a = arranged()
    a.builtins.register('probe', notStarted())
    a.builtins.register('probe', notStarted())
    expect(await a.resolve()).toEqual(
      unavailable(
        'the builtin implementation is not registered: two implementations of this name conflict',
      ),
    )
  })
})
