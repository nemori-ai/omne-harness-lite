import type { posix, win32 } from 'node:path'
import type { ServerLocations } from './locations.ts'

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
