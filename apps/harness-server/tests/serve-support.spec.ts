// What a serving process assembles from its tree: the row specs, the placeholder names, the configuration errors.
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { afterAll, describe, expect, it } from 'vitest'
import { ConfigError } from '../src/config-schema.ts'
import { releasePlugins } from './support/release-plugins.ts'
import { createHostFilesRuntime } from '../src/host-files.ts'
import type { RowSpec } from '../src/loader.ts'
import { PLACEHOLDER_SWAP, serveProfile, type Profile } from '../src/profile.ts'
import { rowsOfRole } from '../src/roles.ts'
import { createExecutionHostBinding, systemSources } from '../src/rows/execution-host/index.ts'
import { createTelemetryBinding } from '../src/rows/telemetry/index.ts'
import { SUSPENSION_COMMAND_BYTES } from '../src/rows/tool-runtime/suspension-bound.ts'
import type { RunServeOptions } from '../src/run.ts'
import {
  assembledTree,
  declaredRowPlugin,
  NO_MANIFEST,
  parseFactoryConfigs,
  placeholderNames,
  rowSpecOf,
  type Probes,
} from '../src/serve-support.ts'
import { pluginRows } from '../src/types.ts'
import type { PluginRow, RowId, RowManifest, ServiceName } from '../src/types.ts'
import { operatorLayer } from './r9/support.ts'

const row = (id: string, plugin: string, config: unknown = {}): PluginRow =>
  ({ id, plugin, config, source: 'distribution' }) as unknown as PluginRow
const manifest = (provides: string[], injects: string[]): RowManifest =>
  ({ provides, injects, phase: null, sameProviderGroup: null }) as unknown as RowManifest
const probes = (): Probes => ({ started: [], applied: [] })

describe('the plugin a declared row is applied as', () => {
  it('notes the row as applied, then applies the row plugin with the same context and config', () => {
    const seen: unknown[][] = []
    const wrapper = {
      name: 'declared',
      inject: ['a'],
      apply: (ctx: unknown, config: unknown) => {
        seen.push([ctx, config])
        return 'applied'
      },
    } as unknown as Plugin.Object
    const noted = probes()
    const plugin = declaredRowPlugin('row-a' as RowId, wrapper, noted)
    expect(plugin).toMatchObject({ name: 'declared', inject: ['a'] })
    expect(noted.applied).toEqual([])
    const ctx = {} as Context
    expect(plugin.apply(ctx, { n: 1 })).toBe('applied')
    expect(noted.applied).toEqual(['row-a'])
    expect(seen).toEqual([[ctx, { n: 1 }]])
  })
})

describe('the spec of one row of the tree', () => {
  const declaration = {
    row: 'row-a',
    implementation: 'real',
    manifest: manifest(['a'], []),
    lifecycle: { kind: 'none' },
  }
  const shipped = { name: 'shipped', apply: () => undefined } as unknown as Plugin.Object
  const profile = {
    declarations: new Map([['declaredRow', { plugin: shipped, declaration }]]),
  } as unknown as Profile

  it('is a placeholder for the stub export: the manifest the release names for it, or none', () => {
    const named = manifest(['a'], ['b'])
    const manifests = new Map([['row-a' as RowId, named]])
    const spec = rowSpecOf(row('row-a', 'stubPlugin'), profile, manifests, probes())
    expect(spec).toMatchObject({
      row: row('row-a', 'stubPlugin'),
      manifest: named,
      implementation: 's0-double',
      swap: PLACEHOLDER_SWAP,
    })
    expect((spec.plugin as Plugin.Object).name).toBe('row-a')
    expect(rowSpecOf(row('row-b', 'stubPlugin'), profile, manifests, probes()).manifest).toBe(
      NO_MANIFEST,
    )
    expect(NO_MANIFEST).toEqual({ provides: [], injects: [], phase: null, sameProviderGroup: null })
  })

  it('is the declaration of a declared export, with the plugin the release ships', () => {
    const noted = probes()
    const spec = rowSpecOf(row('row-a', 'declaredRow'), profile, new Map(), noted)
    expect(spec).toMatchObject({
      row: row('row-a', 'declaredRow'),
      manifest: declaration.manifest,
      implementation: 'real',
      declared: { row: 'row-a', via: null },
      shipped,
    })
    void (spec.plugin as Plugin.Object).apply({} as Context, {})
    expect(noted.applied).toEqual(['row-a'])
  })

  it('refuses an export nothing declares, by its name', () => {
    const refused = () => rowSpecOf(row('row-a', 'bare'), profile, new Map(), probes())
    expect(refused).toThrowError(ConfigError)
    expect(refused).toThrowError('plugin "bare" carries no row declaration')
    try {
      refused()
    } catch (error) {
      expect((error as ConfigError).code).toBe('unknown-plugin')
    }
  })
})

describe('the configs the two factory rows parse before anything starts', () => {
  it('hands each factory row its own config, and no other row to either', () => {
    const parsed: string[] = []
    const factories = {
      executionHost: { parseConfig: (config: unknown) => parsed.push(`host:${String(config)}`) },
      telemetry: { parseConfig: (config: unknown) => parsed.push(`telemetry:${String(config)}`) },
    } as unknown as Parameters<typeof parseFactoryConfigs>[1]
    parseFactoryConfigs(
      [row('a', 'other', 'x'), row('t', 'telemetry', 'tc'), row('e', 'executionHost', 'ec')],
      factories,
    )
    expect(parsed).toEqual(['telemetry:tc', 'host:ec'])
  })
})

describe('the names a placeholder asks for that nothing provides', () => {
  const spec = (implementation: 'real' | 's0-double', injects: string[]): RowSpec =>
    ({ implementation, manifest: manifest([], injects) }) as unknown as RowSpec
  const profile = {
    declarations: new Map([['d', { declaration: { manifest: manifest(['declared'], []) } }]]),
  } as unknown as Profile

  it('are what the doubles inject, once each, less what a row, a declaration, the registry or a real row covers', () => {
    const names = placeholderNames(
      [
        spec('s0-double', ['free', 'byManifest', 'declared', 'registered', 'wantedByReal']),
        spec('s0-double', ['free', 'other']),
        spec('real', ['wantedByReal', 'onlyReal']),
      ],
      profile,
      new Map([['row-a' as RowId, manifest(['byManifest'], [])]]),
      new Set(['registered' as ServiceName]),
    )
    expect(names).toEqual(['free', 'other'])
  })
})

describe('the tree a serving process assembles', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'serve-support-')))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const memberDir = fileURLToPath(new URL('..', import.meta.url))
  const distribution: unknown = JSON.parse(
    readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
  )
  const layer = operatorLayer({ storageRoot: join(dir, 'storage'), port: 0 }) as {
    ops: Array<{ kind: string; id: string; config: Record<string, unknown> }>
  }
  const profile = serveProfile({
    ...releasePlugins,
    executionHost: createExecutionHostBinding(
      createHostFilesRuntime({ diagnose: () => undefined }),
      systemSources(process.pid),
    ).plugin,
    telemetry: createTelemetryBinding({ write: () => undefined, stderr: () => undefined }).plugin,
  })
  const optionsOf = (operator: unknown, more: Partial<RunServeOptions> = {}): RunServeOptions =>
    ({ distribution, operator, stateRoot: dir, ...more }) as RunServeOptions
  const recording = () => {
    const parsed: string[] = []
    const bindings = {
      executionHost: { parseConfig: () => parsed.push('host') },
      telemetry: { parseConfig: () => parsed.push('telemetry') },
    } as unknown as Parameters<typeof assembledTree>[4]
    return { parsed, bindings }
  }
  const assemble = (options: RunServeOptions, bindings = recording().bindings) =>
    assembledTree(options, profile, profile.stubManifests, probes(), bindings)
  const replaced = (id: string, change: (config: Record<string, unknown>) => unknown) => ({
    ops: [
      ...layer.ops.filter(op => op.id !== id),
      { kind: 'replace', id, config: change(layer.ops.find(op => op.id === id)?.config ?? {}) },
    ],
  })

  it('is every plugin row of the tree, each as its spec, after the factory rows parsed their configs', async () => {
    const { parsed, bindings } = recording()
    const assembled = await assemble(optionsOf(layer), bindings)
    if ('code' in assembled) throw new Error(assembled.message)
    const official = pluginRows(assembled.tree.rows)
    expect(assembled.rows.map(spec => spec.row)).toEqual(official)
    expect(parsed.toSorted()).toEqual(['host', 'telemetry'])
    const root = new Context()
    assembled.prepareRoot(root)
    expect(() => assembled.prepareRoot(root)).toThrow('already installed')
  })

  it('is only the rows of the role when the process has one', async () => {
    const all = await assemble(optionsOf(layer))
    const storage = await assemble(optionsOf(layer, { role: 'storage' }))
    if ('code' in all || 'code' in storage) throw new Error('not assembled')
    const expected = rowsOfRole('storage', pluginRows(all.tree.rows), dir, undefined)
    expect(storage.rows.map(spec => spec.row.id)).toEqual(expected.map(spec => spec.id))
    expect(storage.rows.length).toBeLessThan(all.rows.length)
    expect(storage.rows.length).toBeGreaterThan(0)
  })

  it('answers a configuration error by its code and message instead of rows', async () => {
    const small = replaced('storage', config => ({
      ...config,
      maxCommandBytes: SUSPENSION_COMMAND_BYTES - 1,
    }))
    const refused = await assemble(optionsOf(small))
    expect(refused).toMatchObject({ code: 'invalid-config' })
    expect((refused as { message: string }).message).toContain('storage.maxCommandBytes')
    // What the domains ask of each other is asked where their rows run, not by the storage process.
    expect(await assemble(optionsOf(small, { role: 'worker', slot: 0 }))).toMatchObject({
      code: 'invalid-config',
    })
    expect(await assemble(optionsOf(small, { role: 'storage' }))).toHaveProperty('rows')
  })

  it('lets any other error through', async () => {
    const bindings = {
      executionHost: {
        parseConfig: () => {
          throw new Error('boom')
        },
      },
      telemetry: { parseConfig: () => undefined },
    } as unknown as Parameters<typeof assembledTree>[4]
    await expect(assemble(optionsOf(layer), bindings)).rejects.toThrowError('boom')
  })
})
