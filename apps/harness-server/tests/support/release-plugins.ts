import * as rows from '../../src/cordis.ts'
import { officialPluginRows } from '../../src/official-plugins.ts'
import { loadReleasePlugins } from '../../src/release-plugins.ts'

/** Every row plugin the release ships, its official Plugins among them, for a tree that is given its plugins. */
export const releasePlugins = {
  ...rows,
  ...(await loadReleasePlugins(officialPluginRows.map(row => row.plugin))),
}
