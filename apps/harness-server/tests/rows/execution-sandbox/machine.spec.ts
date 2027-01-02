import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { sandboxConfig } from '../../../src/rows/execution-sandbox/config.ts'
import { machineOf } from '../../../src/rows/execution-sandbox/machine.ts'
import { setScriptSetting } from '../../../src/rows/tool-host/script-host.ts'

const configOf = (cacheDirectory: string) =>
  sandboxConfig.parse({
    own: { roots: [], shown: [], worked: [] },
    stateDirectory: '/s',
    cacheDirectory,
    connectionsDirectory: '/n',
  })

afterEach(() => vi.unstubAllEnvs())

it('hides the keys of the person who runs the server, whatever HOME it was started with', () => {
  vi.stubEnv('HOME', '/private/tmp/another-home')
  const config = configOf('/c')
  const hidden = machineOf(new Context(), config).hidden.map(place => place.root)
  for (const home of ['/private/tmp/another-home', userInfo().homedir])
    expect(hidden).toContain(join(home, '.ssh'))
})

it('makes the cache of a tenant, for no program in a sandbox can, and goes without one it cannot make', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sandbox-cache-')))
  try {
    const read = tenantCodec.parse(
      JSON.stringify({
        organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
        account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
      }),
    )
    if (!read.ok) throw new Error(JSON.stringify(read.error))
    const tenant = read.value
    const at = await machineOf(new Context(), configOf(join(root, 'made', 'cache'))).cacheOf(tenant)
    expect((await stat(at!)).isDirectory()).toBe(true)
    await writeFile(join(root, 'taken'), '')
    expect(await machineOf(new Context(), configOf(join(root, 'taken'))).cacheOf(tenant)).toBeNull()
  } finally {
    await rm(root, { recursive: true })
  }
})

it('lets a command see the copies of the tools workspaces bring, and nothing else of where they are kept', () => {
  const config = sandboxConfig.parse({
    own: { roots: ['/state'], shown: ['/state/assets'], worked: [] },
    stateDirectory: '/s',
    cacheDirectory: '/c',
    connectionsDirectory: '/n',
  })
  const ctx = new Context()
  const machine = machineOf(ctx, config)
  setScriptSetting(ctx, { env: { TMPDIR: '/state/host-files' }, resultMaxBytes: 1 })
  expect(machine.hidden.find(({ root }) => root === '/state')).toMatchObject({
    as: 'absent',
    shown: ['/state/assets', '/state/host-files/omne-workspace-tools'],
  })
})
