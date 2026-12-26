import { randomBytes } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UNPROTECTED } from '@omne-harness/settings-local/secrets'
import { afterEach, describe, expect, it } from 'vitest'
import type { LocalLayer, ReplaceOperation } from '../../src/local/operator-defaults.ts'
import { localServeInputs, type LocalServeInput } from '../../src/local/serve-local.ts'
import { runSetup } from '../../src/local/setup.ts'
import { loadTree } from '../../src/plugin-tree.ts'

const memberDir = fileURLToPath(new URL('../..', import.meta.url))
const distribution: unknown = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
)

const configOf = (operator: LocalLayer | undefined, id: string) =>
  operator?.ops.find((op): op is ReplaceOperation => op.kind === 'replace' && op.id === id)?.config

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function serverHome() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'serve-local-')))
  roots.push(root)
  const home = join(root, 'omne')
  const env = { OMNE_SERVER_HOME: home, SystemRoot: process.env['SystemRoot'] }
  const input = (over: Partial<LocalServeInput> = {}): LocalServeInput => ({
    platform: process.platform,
    env,
    home: root,
    needOperator: true,
    needStateRoot: true,
    distribution,
    shutdownDeadlineMs: 10_000,
    vaultKeys: UNPROTECTED,
    ...over,
  })
  const setup = async (argv: string[] = []) => {
    const key = ['sk', 'sentinel', randomBytes(6).toString('hex')].join('-')
    const code = await runSetup(
      ['setup', ...argv],
      { stdout: () => undefined, stderr: () => undefined },
      {
        platform: process.platform,
        env,
        home: root,
        cwd: root,
        readSecret: async () => key,
        isFile: () => true,
        vaultKeys: UNPROTECTED,
      },
    )
    if (code !== 0) throw new Error(`setup exited ${String(code)}`)
    return key
  }
  return { root, home, input, setup }
}

describe('localServeInputs', () => {
  it('reads nothing when both --operator and --state-root are given', () => {
    const result = localServeInputs({
      platform: 'linux',
      env: { OMNE_SERVER_HOME: 'relative' },
      home: '/nowhere',
      needOperator: false,
      needStateRoot: false,
      distribution,
      shutdownDeadlineMs: 1,
    })
    expect(result).toEqual({ kind: 'ready' })
  })

  it('a host without setup is "not set up", not a failed row', () => {
    const h = serverHome()
    expect(localServeInputs(h.input())).toEqual({
      kind: 'not-set-up',
      detail: `no state directory at ${join(h.home, 'state')}`,
    })
    expect(localServeInputs(h.input({ needStateRoot: false }))).toEqual({
      kind: 'not-set-up',
      detail: `no settings at ${join(h.home, 'config', 'server.json')}`,
    })
  })

  it('after setup it builds the profile layer with the vault path and the state directory', async () => {
    const h = serverHome()
    const key = await h.setup(['--port', '8965'])
    const result = localServeInputs(h.input())
    if (result.kind !== 'ready') throw new Error(JSON.stringify(result))
    expect(result.stateRoot).toBe(join(h.home, 'state'))
    expect(result.settings?.port).toBe(8965)
    expect(configOf(result.operator, 'model-credential')).toBeUndefined()
    expect(configOf(result.operator, 'secret-custody')).toEqual({
      path: join(h.home, 'state', 'model-vault.json'),
      keys: 'platform',
    })
    expect(configOf(result.operator, 'telemetry')).toMatchObject({
      implementation: 'node',
      outlet: { kind: 'stdout' },
      budgets: { maxQueueItems: expect.any(Number) },
    })
    expect(JSON.stringify(result)).not.toContain(key)
  })

  it('a workspace named through a link is served at its real path; the settings file keeps the link', async () => {
    const h = serverHome()
    const real = join(h.root, 'real-ws')
    mkdirSync(real)
    const link = join(h.root, 'ws-link')
    symlinkSync(real, link, 'junction')
    await h.setup(['--workspace', link])
    const result = localServeInputs(h.input())
    if (result.kind !== 'ready') throw new Error(JSON.stringify(result))
    const root = realpathSync.native(real)
    const config = (id: string) => configOf(result.operator, id)
    // The real path is the default directory of sessions, and it is given in that one place.
    expect(config('session-ad03')).toMatchObject({ defaultDirectory: root })
    expect(JSON.stringify([config('execution-host'), config('tool-records')])).not.toContain(root)
    const construction = (config('tool-host') as { construction: Record<string, object> })
      .construction
    expect(Object.keys(construction['Shell']!)).not.toContain('cwd')
    expect(Object.keys(construction['Files']!)).toEqual([
      'resultMaxBytes',
      'openMaxBytes',
      'openVideoMaxBytes',
      'imageMaxWidth',
      'imageMaxHeight',
      'imageMaxDecodedBytes',
      'imageConcurrency',
      'publishMaxBytes',
    ])
    expect(result.settings?.workspace).toBe(link)
    const written = JSON.parse(readFileSync(join(h.home, 'config', 'server.json'), 'utf8')) as {
      workspace: string
    }
    expect(written.workspace).toBe(link)
  })

  it('a vault that is not JSON is refused with the fix, not served', async () => {
    const h = serverHome()
    await h.setup()
    const vault = join(h.home, 'state', 'model-vault.json')
    writeFileSync(vault, '{not json')
    expect(localServeInputs(h.input())).toEqual({
      kind: 'refused',
      message:
        `the model credential vault ${vault} cannot be read (corrupt)\n` +
        'Run `harness-server setup --replace-credential` to build a new vault with a new credential.',
    })
  })

  it('a directory on the vault path is refused', async () => {
    const h = serverHome()
    await h.setup()
    const vault = join(h.home, 'state', 'model-vault.json')
    rmSync(vault)
    mkdirSync(vault)
    const result = localServeInputs(h.input())
    expect(result).toMatchObject({ kind: 'refused' })
    expect(result.kind === 'refused' && result.message).toContain('It is not a file. Remove it')
  })

  it('a missing vault is "not set up", even with settings', async () => {
    const h = serverHome()
    await h.setup()
    rmSync(join(h.home, 'state', 'model-vault.json'))
    expect(localServeInputs(h.input())).toEqual({
      kind: 'not-set-up',
      detail: `no model credential vault at ${join(h.home, 'state', 'model-vault.json')}`,
    })
  })

  it('refuses settings whose shell environment names a secret-like variable', async () => {
    const h = serverHome()
    await h.setup()
    const file = join(h.home, 'config', 'server.json')
    const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    writeFileSync(
      file,
      JSON.stringify({ ...settings, shellEnvironment: { PATH: '/bin', OPENROUTER_API_KEY: 'x' } }),
    )
    const result = localServeInputs(h.input())
    expect(result).toMatchObject({ kind: 'refused' })
    expect(result.kind === 'refused' && result.message).toContain('looks like a secret')
  })

  it('refuses settings that are not valid and a workspace that is gone', async () => {
    const h = serverHome()
    await h.setup(['--workspace', join(h.root, 'ws')])
    rmSync(join(h.root, 'ws'), { recursive: true })
    const gone = localServeInputs(h.input())
    expect(gone.kind).toBe('refused')
    writeFileSync(join(h.home, 'config', 'server.json'), '{"version":2}')
    const invalid = localServeInputs(h.input())
    expect(invalid).toMatchObject({ kind: 'refused' })
    expect(invalid.kind === 'refused' && invalid.message).toContain('Edit the file')
    expect(invalid.kind === 'refused' && invalid.message).not.toContain('--reconfigure')
  })

  it('lists the external rows of the settings after every release row; --operator would replace them with the rest', async () => {
    const h = serverHome()
    await h.setup()
    const file = join(h.home, 'config', 'server.json')
    const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const ext = { id: 'ext', directory: join(h.root, 'versions', 'ext'), config: { k: 1 } }
    writeFileSync(file, JSON.stringify({ ...settings, externalRows: [ext] }))
    const result = localServeInputs(h.input())
    if (result.kind !== 'ready' || result.operator === undefined) throw new Error(result.kind)
    const plugins = (distribution as { rows: { plugin: string }[] }).rows.map(row => row.plugin)
    const last = loadTree(distribution, { ops: [] }, plugins).rows.at(-1)?.id
    expect(result.operator.ops.at(-1)).toEqual({ kind: 'insert', after: last, row: ext })
    expect(result.operator.ops.filter(op => op.kind === 'insert')).toHaveLength(1)
  })

  describe('the browser host the server reads', () => {
    const shipped =
      '/versions/v1/agent-browser/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser'
    const hostOf = (result: ReturnType<typeof localServeInputs>) => {
      if (result.kind !== 'ready' || result.operator === undefined)
        throw new Error(`not ready: ${result.kind}`)
      return configOf(result.operator, 'execution-host')?.['browser']
    }
    const named = async (browserHost: string) => {
      const h = serverHome()
      await h.setup()
      const file = join(h.home, 'config', 'server.json')
      const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      writeFileSync(file, JSON.stringify({ ...settings, browserHost }))
      return h
    }

    it('is the one the release carries when the settings name none', async () => {
      const h = serverHome()
      await h.setup()
      expect(hostOf(localServeInputs(h.input({ shipped: { browserHost: shipped } })))).toEqual({
        executable: shipped,
      })
      expect(hostOf(localServeInputs(h.input()))).toBeUndefined()
    })

    it('is the one the settings name, over the one the release carries', async () => {
      const h = await named('/Applications/Mine.app/Contents/MacOS/Mine')
      expect(hostOf(localServeInputs(h.input({ shipped: { browserHost: shipped } })))).toEqual({
        executable: '/Applications/Mine.app/Contents/MacOS/Mine',
      })
    })
  })

  describe('the storage object of the settings', () => {
    const settingsWith = async (storage: unknown) => {
      const h = serverHome()
      await h.setup()
      const file = join(h.home, 'config', 'server.json')
      const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      writeFileSync(file, JSON.stringify({ ...settings, storage }))
      return localServeInputs(h.input())
    }
    const limitsOf = (result: ReturnType<typeof localServeInputs>) => {
      if (result.kind !== 'ready' || result.operator === undefined)
        throw new Error(`not ready: ${result.kind}`)
      const config = configOf(result.operator, 'storage')
      return [
        config?.['maxWorkers'],
        config?.['reservedWriterSlots'],
        config?.['maxReadWorkersPerDomain'],
      ]
    }

    it('gives its keys to the storage row', async () => {
      expect(limitsOf(await settingsWith({ maxWorkers: 24, maxReadWorkersPerDomain: 3 }))).toEqual([
        24, 4, 3,
      ])
    })

    it('keeps the default numbers when a host has no storage object', async () => {
      const h = serverHome()
      await h.setup()
      expect(limitsOf(localServeInputs(h.input()))).toEqual([32, 4, 2])
    })

    it.each([
      ['a key that is not known', { maxThreads: 4 }, 'maxThreads'],
      ['a value that is not an integer', { maxWorkers: 2.5 }, 'storage.maxWorkers'],
      ['a value that is not a number', { reservedWriterSlots: '4' }, 'storage.reservedWriterSlots'],
      ['a zero maxWorkers', { maxWorkers: 0 }, 'storage.maxWorkers'],
      [
        'a negative reservedWriterSlots',
        { reservedWriterSlots: -1 },
        'storage.reservedWriterSlots',
      ],
      ['a storage that is not an object', 4, 'storage'],
    ])('refuses %s', async (_name, storage, mention) => {
      const result = await settingsWith(storage)
      expect(result.kind).toBe('refused')
      expect(result.kind === 'refused' && result.message).toContain(mention)
    })
  })
})
