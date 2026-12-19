import type { ToolDefinition } from '@omne-harness/tool-contract'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { loadProductionRelease } from '../../src/entry/tool-release.ts'
import { governanceOf, type ReleaseToolExport } from '../../src/entry/tool-release-manifest.ts'
import { TEST_CONSTRUCTION, tree } from '../rows/tool-host/support.ts'

export async function releaseWebDefinition(): Promise<ToolDefinition> {
  const snapshot = await loadProductionRelease()
  if (snapshot.kind !== 'trusted') throw new Error(`release ${snapshot.diagnostic}`)
  const entry = snapshot.manifest.entries.find(candidate => candidate.asset.name === 'Web')
  if (entry === undefined) throw new Error('the release has no Web entry')
  const author = snapshot.modules.webToolModule.createAuthor(tree(TEST_CONSTRUCTION.Web))
  if ('failure' in author) throw new Error('fixture: Web author')
  const definition = judgeToolDefinition(deriveDefinition(governanceOf(entry), author.ok.facts))
  if ('failure' in definition) throw new Error('fixture: Web definition')
  return definition.ok
}

/** The definition of every release tool, each made by its module with the test construction. */
export async function releaseDefinitions(): Promise<readonly ToolDefinition[]> {
  const snapshot = await loadProductionRelease()
  if (snapshot.kind !== 'trusted') throw new Error(`release ${snapshot.diagnostic}`)
  return snapshot.manifest.entries.map(entry => {
    const module = snapshot.modules[entry.module.export as ReleaseToolExport]
    const construction = (TEST_CONSTRUCTION as Readonly<Record<string, unknown>>)[entry.asset.name]
    const author = module.createAuthor(tree(construction ?? {}))
    if ('failure' in author) throw new Error(`fixture: ${entry.asset.name} author`)
    const definition = judgeToolDefinition(deriveDefinition(governanceOf(entry), author.ok.facts))
    if ('failure' in definition) throw new Error(`fixture: ${entry.asset.name} definition`)
    return definition.ok
  })
}
