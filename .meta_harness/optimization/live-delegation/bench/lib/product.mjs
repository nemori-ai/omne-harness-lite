// The product code the bench builds every message with. Nothing here is a copy: each piece is imported from the
// built product checkout (and the screen plugin checkout), so a change there changes what the bench sends.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = (dir, rel) => import(pathToFileURL(join(dir, rel)).href)
const commitOf = dir =>
  execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

async function loadReleaseToolCatalog(productDir) {
  const serverDir = resolve(productDir, 'apps/harness-server')
  const release = await load(productDir, 'apps/harness-server/dist/entry/tool-release-manifest.js')
  const { PROBES } = await load(productDir, 'apps/harness-server/scripts/tool-probes.mjs')
  const probe = PROBES.at(-1)
  const roots = await release.locateReleasePackages(serverDir)
  const mods = await release.importReleaseModules(roots)
  const catalog = new Map()
  for (const tool of release.RELEASE_TOOLS) {
    const created = mods[tool.export].createAuthor(release.constructionTree(probe[tool.name]))
    if ('failure' in created) throw new Error(`tool-release probe failed for ${tool.name}`)
    catalog.set(tool.name, { name: tool.name, ...created.ok.facts })
  }
  return catalog
}

/** @returns {Promise<object>} */
export async function loadProduct(productDir, pluginDir = null) {
  const wire = await load(productDir, 'packages/model/pi-ai-transport/dist/live/wire.js')
  const turnGate = await load(productDir, 'packages/model/pi-ai-transport/dist/live/turn-gate.js')
  const prompts = await load(productDir, 'packages/agent/agent/dist/official-loop/prompts.js')
  const contract = await load(productDir, 'packages/agent/agent-contract/dist/request.js')
  const contextOpening = await load(productDir, 'packages/context/agent-context/dist/opening.js')
  const dist = JSON.parse(
    readFileSync(join(productDir, 'apps/harness-server/config/serve.distribution.json'), 'utf8'),
  )
  const mappings = dist.rows
    .flatMap(row => row.config?.mappings ?? [])
    .filter(
      mapping =>
        typeof mapping?.definition?.name === 'string' &&
        Array.isArray(mapping.definition.instructions),
    )
  const definitions = new Map(
    mappings.map(mapping => [
      mapping.definition.name,
      mapping.definition.instructions.map(part => part.text).join('\n\n'),
    ]),
  )
  const rawSections = new Map(
    mappings.map(mapping => [mapping.definition.name, mapping.definition.instructions]),
  )
  const summaries = new Map(
    mappings.map(mapping => [mapping.definition.name, String(mapping.definition.summary ?? '')]),
  )
  const references = new Map(
    mappings.map(mapping => [mapping.definition.name, mapping.definition.references ?? []]),
  )
  let catalogPromise = null
  const getCatalog = () => (catalogPromise ??= loadReleaseToolCatalog(productDir))

  return {
    commit: commitOf(productDir),
    plugin: pluginDir === null ? null : await screenPlugin(pluginDir),
    startMessage: wire.startMessage,
    commandMessage: wire.commandMessage,
    createTurnWriteGate: turnGate.createTurnWriteGate,
    describeBoundTools: contextOpening.describeBoundTools,
    openingDefinitionSections: contextOpening.openingDefinitionSections,
    front: prompts.FRONT_INSTRUCTIONS,
    definition(name) {
      const text = definitions.get(name)
      if (text === undefined)
        throw new Error(`no definition named ${name} in the distribution config`)
      return text
    },
    openingDefinition(name) {
      const sections = rawSections.get(name)
      if (sections === undefined)
        throw new Error(`no definition named ${name} in the distribution config`)
      return contextOpening
        .openingDefinitionSections(sections)
        .map(part => part.text)
        .join('\n\n')
    },
    definitionSummary(name) {
      const text = summaries.get(name)
      if (text === undefined)
        throw new Error(`no definition named ${name} in the distribution config`)
      return text
    },
    async boundToolsText(name) {
      const refs = references.get(name)
      if (refs === undefined)
        throw new Error(`no definition named ${name} in the distribution config`)
      const catalog = await getCatalog()
      const bound = refs
        .filter(r => r.capability?.category === 'tool' && r.resident === true)
        .map(r => {
          const def = catalog.get(r.capability.name)
          if (!def) throw new Error(`unknown tool ${r.capability.name} referenced by ${name}`)
          return { resident: true, availability: { definition: def } }
        })
      return contextOpening.describeBoundTools(bound)
    },
    opening: contract.openingInstructions,
  }
}

/** The screen plugin's own `live.before_open` builtin, run the way the host runs it. */
async function screenPlugin(pluginDir) {
  const { opener } = await load(pluginDir, 'plugin/server/opener.js')
  const builtin = opener()
  return {
    commit: commitOf(pluginDir),
    async rewrite(instructions) {
      const out = await builtin.invoke({ subject: { voice: null, instructions } })
      if (out?.kind !== 'output' || out.value?.kind !== 'rewrite')
        throw new Error('the plugin did not rewrite the opening')
      return out.value.subject.instructions
    },
  }
}

// Run by itself, it says whether the product of L_TREE still gives every piece an opening is made of.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const product = await loadProduct(
    resolve(process.env.L_TREE ?? join(import.meta.dirname, '../../../../..')),
  )
  const [tools, opening] = [
    await product.boundToolsText('coding'),
    product.openingDefinition('coding'),
  ]
  if (tools === '' || opening === '' || product.front === '')
    throw new Error('a piece of the opening is empty')
  console.log(
    `opening ${opening.length} characters, tools ${tools.length}, front ${product.front.length}`,
  )
}
