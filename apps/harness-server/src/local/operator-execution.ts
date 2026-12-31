import type { posix, win32 } from 'node:path'
import type { ServerLocations } from './locations.ts'
import type { ServerSettings } from './settings.ts'

type Places = Pick<ServerLocations, 'storageRoot' | 'assetsRoot'> &
  Partial<Pick<ServerLocations, 'stateDir' | 'settingsFile'>>

/** Everything this system keeps is out of sight of a command but the tools and skills it installed; `worked` are where sessions work. */
function executionSandbox(
  { stateDir, settingsFile, assetsRoot, storageRoot }: Places,
  worked: readonly string[],
  path: Pick<typeof posix | typeof win32, 'join' | 'dirname'>,
) {
  const state = stateDir ?? path.dirname(storageRoot)
  return {
    own: {
      roots: [state, ...(settingsFile === undefined ? [] : [path.dirname(settingsFile)])],
      shown: [assetsRoot],
      worked: [path.join(state, 'workspace'), ...worked],
    },
    stateDirectory: path.join(state, 'sandbox-host'),
    cacheDirectory: path.join(state, 'sandbox-cache'),
    connectionsDirectory: path.join(state, 'connections'),
  }
}

export const sandboxRowsOf = (
  rows: Readonly<{ has(id: string): boolean }>,
  ...given: Parameters<typeof executionSandbox>
): readonly (readonly [string, ReturnType<typeof executionSandbox>])[] =>
  rows.has('execution-sandbox') ? [['execution-sandbox', executionSandbox(...given)]] : []

/** With a browser of its own the agent has no business in the browsers of the person. */
const WEB_ELSEWHERE = {
  what: { opens: 'web-addresses' },
  words: 'Web pages are read with the Browser tool here.',
} as const

const LOCAL_OVERWRITTEN = { retainedBytes: 256 * 1024 * 1024, keepMs: 14 * 24 * 60 * 60 * 1000 }

export const executionHost = (
  stateDirectory: string,
  path: Pick<typeof posix | typeof win32, 'join'>,
  {
    browserHost,
    browserProxy,
    computerHelper,
    computerTenant,
  }: Pick<ServerSettings, 'browserHost' | 'browserProxy' | 'computerHelper' | 'computerTenant'>,
) => ({
  stateDirectory,
  overwritten: LOCAL_OVERWRITTEN,
  ...(browserHost === undefined
    ? {}
    : {
        browser: {
          executable: browserHost,
          ...(browserProxy === undefined ? {} : { proxy: browserProxy }),
        },
      }),
  ...(computerHelper === undefined
    ? {}
    : {
        computer: {
          helper: computerHelper,
          stopped: path.join(stateDirectory, 'computer-stopped.json'),
          ...(computerTenant === undefined ? {} : { tenant: computerTenant }),
          exclusions: browserHost === undefined ? [] : [WEB_ELSEWHERE],
        },
      }),
})
