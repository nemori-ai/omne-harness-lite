import { userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { sandboxConfig } from '../../../src/rows/execution-sandbox/config.ts'
import { machineOf } from '../../../src/rows/execution-sandbox/machine.ts'
import { setScriptSetting } from '../../../src/rows/tool-host/script-host.ts'

afterEach(() => vi.unstubAllEnvs())

it('hides the keys of the person who runs the server, whatever HOME it was started with', () => {
  vi.stubEnv('HOME', '/private/tmp/another-home')
  const config = sandboxConfig.parse({
    own: { roots: [], shown: [], worked: [] },
    stateDirectory: '/s',
    cacheDirectory: '/c',
    connectionsDirectory: '/n',
  })
  const hidden = machineOf(new Context(), config).hidden.map(place => place.root)
  for (const home of ['/private/tmp/another-home', userInfo().homedir])
    expect(hidden).toContain(join(home, '.ssh'))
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
