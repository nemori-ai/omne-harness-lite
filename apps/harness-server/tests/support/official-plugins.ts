import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { commandPlacesSettings } from '../../src/rows/execution-sandbox/command-places.ts'
import { sandboxStandingOf } from '../../src/rows/execution-sandbox/standing.ts'
import type { ReleaseTree } from './release-tree.ts'
import { pollUntil } from './poll.ts'

/** The members the manifest of an official Plugin lists, as the official layer holds that manifest. */
export async function listedBy(tree: ReleaseTree, name: string) {
  const layer = tree.scope.get('assetCategories')?.official() ?? 'unavailable'
  if (layer === 'unavailable') throw new Error('the official layer cannot be read')
  const files = layer.find(
    ({ capability }) => capability.category === 'plugin' && capability.name === name,
  )?.files
  const listing = await files?.manifest()
  const entry =
    listing !== undefined && 'ok' in listing
      ? listing.ok.entries.find(({ path }) => path === 'plugin.json')
      : undefined
  const read = entry === undefined ? undefined : await files?.open(entry.path, entry.digest)
  if (read === undefined || !('ok' in read)) throw new Error(`no manifest of ${name}`)
  const { server } = JSON.parse(new TextDecoder().decode(read.ok)) as {
    server: { members: readonly { point: string; key: string; id?: string }[] }
  }
  return server.members
}

const placedForAll = (tree: ReleaseTree) =>
  (tree.scope.get(dynamisKey) as DynamisService)
    .registry()
    .placed.filter(({ scope }) => scope.length === 0)

/** What is put for the whole deployment, as point, key and id. A provider of an execution environment is named anew at each start. */
export const heldForAll = (tree: ReleaseTree): readonly string[] =>
  placedForAll(tree).map(({ point, key, id }) =>
    [point, key.replace(/@[0-9a-f-]{36}$/u, ''), id].join('/'),
  )

/** The same once the start is over with the sandbox, which it tries while it already serves: the provider is put where the sandbox holds, and the settings of where commands run are put anew to say so. */
export async function settledForAll(tree: ReleaseTree): Promise<readonly string[]> {
  const said = JSON.stringify(commandPlacesSettings(await sandboxStandingOf(tree.scope)))
  await pollUntil(
    'the settings to say whether there is a sandbox',
    () => placedForAll(tree).some(({ item }) => JSON.stringify(item) === said),
    isSaid => isSaid,
  )
  return heldForAll(tree)
}
