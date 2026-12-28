import { describe, expect, it } from 'vitest'
import type { LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import {
  capabilityId,
  type AssetEntry,
  type AssetLayerSource,
  type Candidate,
} from '@omne-harness/assets'
import { gatherFacts } from '@omne-harness/loop-extension'
import type { RunSetting, TenantExtensionSources } from '@omne-harness/loop-extension-contract'

const declaration = (name: string): LoopExtensionDeclaration => ({
  name,
  position: 'execution_started',
  power: 'observe',
  implementation: { kind: 'builtin', builtinName: name },
})

function capability(name: string) {
  const made = capabilityId('loop-extension', name)
  if (!made.ok) throw new Error('not a capability')
  return made.id
}

type Held = Readonly<{ name: string; version: string; enabled: boolean }>

/** A tenant layer over a list of holdings, and what a test wants to break. */
function sources(
  held: readonly Held[],
  broken: Partial<{
    list: 'unavailable' | 'partial' | 'throws'
    candidates: string
    body: string
    run: Readonly<Record<string, RunSetting>>
  }> = {},
) {
  const reads: string[] = []
  const entry = (item: Held): AssetEntry => ({
    capability: capability(item.name),
    layer: 'tenant',
    asset: `asset/${item.name}`,
    version: item.version,
    selection: 'follow',
    enabled: item.enabled,
  })
  const layer: AssetLayerSource = {
    layer: 'tenant',
    async list(request) {
      reads.push(`list:${request.after ?? ''}`)
      if (broken.list === 'throws') throw new Error('the layer is away')
      if (broken.list === 'unavailable') return { layer: 'tenant', state: 'unavailable' }
      const start = request.after === null ? 0 : Number(request.after)
      const items = held.slice(start, start + 2).map(entry)
      const next = start + 2 < held.length ? String(start + 2) : null
      const completeness = broken.list === 'partial' ? 'partial' : 'complete'
      return { layer: 'tenant', state: 'read', page: { items, next, completeness } }
    },
    async candidates(asked) {
      reads.push(`candidates:${asked.name}`)
      if (broken.candidates === asked.name) return { layer: 'tenant', state: 'unavailable' }
      const candidates: Candidate[] = held
        .filter(item => item.name === asked.name)
        .map(item => ({
          asset: `asset/${item.name}`,
          version: item.version,
          disabled: !item.enabled,
          immutable: false,
          replaceLocked: false,
        }))
      return { layer: 'tenant', state: 'read', candidates }
    },
  }
  const given: Pick<TenantExtensionSources, 'layers' | 'body' | 'run'> = {
    layers: [layer],
    async body(version) {
      reads.push(`body:${version.asset}@${version.version}`)
      const name = version.asset.slice('asset/'.length)
      return broken.body === name ? undefined : { declaration: declaration(name) }
    },
    async run(asked) {
      reads.push(`run:${asked.capability.name}`)
      return broken.run?.[asked.capability.name] ?? { kind: 'value', value: true }
    },
  }
  return { given, reads }
}

const plain = (body: unknown) =>
  (body as { declaration: LoopExtensionDeclaration } | undefined)?.declaration ?? null

describe('the facts of the extensions a tenant holds', () => {
  it('reads every page of the holdings, and for each one the winning version, its declaration and the run setting', async () => {
    const { given } = sources([
      { name: 'a', version: 'v1', enabled: true },
      { name: 'b', version: 'v2', enabled: true },
      { name: 'c', version: 'v3', enabled: true },
    ])
    expect(await gatherFacts(given, plain)).toEqual(
      ['a', 'b', 'c'].map((name, index) => ({
        capability: name,
        assetRef: `asset/${name}`,
        holding: 'enabled',
        winner: { kind: 'version', version: `v${index + 1}`, declaration: declaration(name) },
        run: { kind: 'value', value: true },
      })),
    )
  })

  it('reads nothing more of a holding that is disabled', async () => {
    const { given, reads } = sources([{ name: 'off', version: 'v1', enabled: false }])
    expect(await gatherFacts(given, plain)).toEqual([
      {
        capability: 'off',
        assetRef: 'asset/off',
        holding: 'disabled',
        winner: { kind: 'none' },
        run: { kind: 'absent' },
      },
    ])
    expect(reads).toEqual(['list:'])
  })

  it('reads on when one of the holdings of a name is enabled', async () => {
    const { given } = sources([
      { name: 'both', version: 'v1', enabled: false },
      { name: 'both', version: 'v2', enabled: true },
    ])
    expect(await gatherFacts(given, plain)).toEqual([
      {
        capability: 'both',
        assetRef: 'asset/both',
        holding: 'enabled',
        winner: { kind: 'version', version: 'v2', declaration: declaration('both') },
        run: { kind: 'value', value: true },
      },
    ])
  })

  it('keeps a failing read of the body or of the run setting as a fact, not as a failure of the whole', async () => {
    const { given } = sources([{ name: 'a', version: 'v1', enabled: true }])
    const failing = {
      ...given,
      body: async () => Promise.reject(new Error('the store is away')),
      run: async () => Promise.reject(new Error('the settings are away')),
    }
    expect(await gatherFacts(failing, plain)).toEqual([
      {
        capability: 'a',
        assetRef: 'asset/a',
        holding: 'enabled',
        winner: { kind: 'version', version: 'v1', declaration: null },
        run: { kind: 'unavailable' },
      },
    ])
  })

  it.each(['unavailable', 'partial', 'throws'] as const)(
    'answers unavailable when the list of the holdings is %s',
    async list => {
      const { given } = sources([{ name: 'a', version: 'v1', enabled: true }], { list })
      expect(await gatherFacts(given, plain)).toBe('unavailable')
    },
  )

  it('keeps an unreadable layer, an unreadable declaration and an unreadable run setting as facts of that extension', async () => {
    const held = ['layer', 'body', 'run', 'fine'].map(name => ({
      name,
      version: 'v1',
      enabled: true,
    }))
    const { given } = sources(held, {
      candidates: 'layer',
      body: 'body',
      run: { run: { kind: 'unavailable' }, fine: { kind: 'absent' } },
    })
    const facts = await gatherFacts(given, plain)
    if (facts === 'unavailable') throw new Error('the list was readable')
    expect(facts.map(item => item.holding)).toEqual(['enabled', 'enabled', 'enabled', 'enabled'])
    expect(facts.map(item => [item.capability, item.winner, item.run])).toEqual([
      ['layer', { kind: 'unavailable' }, { kind: 'absent' }],
      [
        'body',
        { kind: 'version', version: 'v1', declaration: null },
        { kind: 'value', value: true },
      ],
      [
        'run',
        { kind: 'version', version: 'v1', declaration: declaration('run') },
        { kind: 'unavailable' },
      ],
      [
        'fine',
        { kind: 'version', version: 'v1', declaration: declaration('fine') },
        { kind: 'absent' },
      ],
    ])
  })

  it('passes a plugin-placed extension directory and origin to body and run for builtins, asks for one at a point of Agent alone, and refuses auto-run for commands', async () => {
    const bodyCalls: unknown[] = []
    const runCalls: unknown[] = []
    const commandDecl: LoopExtensionDeclaration = {
      name: 'shell-ext',
      position: 'execution_started',
      power: 'observe',
      implementation: { kind: 'command', interpreter: 'node', entry: 'run.mjs', timeout: 'PT5S' },
    }
    const loopDecl = {
      ...declaration('at-loop-point'),
      position: 'live.before_open',
    } as unknown as LoopExtensionDeclaration
    const entries: AssetEntry[] = [
      {
        capability: capability('plug-builtin'),
        layer: 'tenant',
        asset: 'asset/plugin-1',
        version: 'v1',
        selection: 'pinned',
        enabled: true,
        from: 'plugin:screen-share',
      },
      {
        capability: capability('at-loop-point'),
        layer: 'tenant',
        asset: 'asset/plugin-1',
        version: 'v1',
        selection: 'pinned',
        enabled: true,
        from: 'plugin:screen-share',
      },
      {
        capability: capability('shell-ext'),
        layer: 'tenant',
        asset: 'asset/plugin-1',
        version: 'v1',
        selection: 'pinned',
        enabled: true,
        from: 'plugin:screen-share',
      },
    ]
    const layer: AssetLayerSource = {
      layer: 'tenant',
      async list() {
        return {
          layer: 'tenant',
          state: 'read',
          page: { items: entries, next: null, completeness: 'complete' },
        }
      },
      async candidates(asked) {
        return {
          layer: 'tenant',
          state: 'read',
          candidates: [
            {
              asset: 'asset/plugin-1',
              version: 'v1',
              disabled: false,
              immutable: true,
              replaceLocked: false,
              within: `extensions/${asked.name}`,
            },
          ],
        }
      },
    }
    const given: Pick<TenantExtensionSources, 'layers' | 'body' | 'run'> = {
      layers: [layer],
      async body(version) {
        bodyCalls.push(version)
        return version.within === 'extensions/shell-ext'
          ? { declaration: commandDecl }
          : {
              declaration:
                version.within === 'extensions/at-loop-point'
                  ? loopDecl
                  : declaration('plug-builtin'),
            }
      },
      async run(asked) {
        runCalls.push(asked)
        return { kind: 'value', value: true }
      },
    }
    const facts = await gatherFacts(given, plain)
    expect(bodyCalls).toEqual([
      { asset: 'asset/plugin-1', version: 'v1', within: 'extensions/plug-builtin' },
      { asset: 'asset/plugin-1', version: 'v1', within: 'extensions/at-loop-point' },
      { asset: 'asset/plugin-1', version: 'v1', within: 'extensions/shell-ext' },
    ])
    expect(runCalls).toEqual([
      {
        capability: capability('plug-builtin'),
        asset: 'asset/plugin-1',
        from: 'plugin:screen-share',
      },
    ])
    expect(facts).toEqual([
      {
        capability: 'plug-builtin',
        assetRef: 'asset/plugin-1',
        holding: 'enabled',
        winner: { kind: 'version', version: 'v1', declaration: declaration('plug-builtin') },
        run: { kind: 'value', value: true },
      },
      {
        capability: 'at-loop-point',
        assetRef: 'asset/plugin-1',
        holding: 'enabled',
        winner: { kind: 'version', version: 'v1', declaration: loopDecl },
        run: { kind: 'value', value: true },
      },
      {
        capability: 'shell-ext',
        assetRef: 'asset/plugin-1',
        holding: 'enabled',
        winner: { kind: 'version', version: 'v1', declaration: commandDecl },
        run: { kind: 'absent' },
      },
    ])
  })
})
