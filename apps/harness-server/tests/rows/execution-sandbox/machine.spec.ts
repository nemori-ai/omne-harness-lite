import { userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { sandboxConfig } from '../../../src/rows/execution-sandbox/config.ts'
import { machineOf } from '../../../src/rows/execution-sandbox/machine.ts'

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
