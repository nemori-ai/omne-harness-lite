// The product code the bench builds every message with. Nothing here is a copy: each piece is imported from the
// built product checkout (and the screen plugin checkout), so a change there changes what the bench sends.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = (dir, rel) => import(pathToFileURL(join(dir, rel)).href)
const commitOf = dir =>
  execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

async function loadReleaseToolCatalog(productDir) {
  const serverDir = resolve(productDir, 'apps/harness-server')
  const release = await load(productDir, 'apps/harness-server/dist/entry/tool-release-manifest.js')
  const { PROBES } = await load(productDir, 'apps/harness-server/scripts/tool-probes.mjs')
  const { officialTools } = await load(productDir, 'apps/harness-server/dist/official-declared.js')
  // A tool of an official Plugin declares its own construction; the others are probed.
  const declared = officialTools().map(({ name, construction }) => [name, construction])
  const probe = { ...Object.fromEntries(declared), ...PROBES.at(-1) }
  const roots = await release.locateReleasePackages(serverDir)
  const mods = await release.importReleaseModules(roots)
  const catalog = new Map()
  for (const tool of release.RELEASE_TOOLS) {
    const created = mods[tool.export].createAuthor(release.constructionTree(probe[tool.name]))
    if ('failure' in created) throw new Error(`tool-release probe failed for ${tool.name}`)
    const { implements: commands, ...facts } = created.ok.facts
    catalog.set(tool.name, { name: tool.name, ...facts, ...commands })
  }
  return catalog
}

/** The definitions a person can start with, by name, read from their AGENT.md as the server reads them. */
async function loadDefinitions(productDir, { agentBodyContract }) {
  const { officialPackages } = await load(
    productDir,
    'apps/harness-server/dist/assets/official-packages.js',
  )
  const { writtenDefinitionOf } = await load(
    productDir,
    'apps/harness-server/dist/rows/agent-adoptions/entry.js',
  )
  const agents = join(productDir, 'packages/official-agents/official-agents/agents')
  const read = await officialPackages(
    agentBodyContract(),
    readdirSync(agents).map(name => ({ name, directory: join(agents, name) })),
  )
  const definitions = new Map()
  for (const { name, body } of read) {
    const definition = await writtenDefinitionOf(body)
    if (typeof definition === 'string') throw new Error(`the definition ${name}: ${definition}`)
    definitions.set(name, definition)
  }
  return definitions
}

/** @returns {Promise<object>} */
export async function loadProduct(productDir, pluginDir = null) {
  const wire = await load(productDir, 'packages/model/pi-ai-transport/dist/live/wire.js')
  const turnGate = await load(productDir, 'packages/model/pi-ai-transport/dist/live/turn-gate.js')
  const prompts = await load(productDir, 'packages/agent/agent/dist/official-loop/prompts.js')
  const contract = await load(productDir, 'packages/agent/agent-contract/dist/request.js')
  const contextOpening = await load(productDir, 'packages/context/agent-context/dist/opening.js')
  const agentContract = await load(productDir, 'packages/agent/agent-contract/dist/index.js')
  const definitions = await loadDefinitions(productDir, agentContract)
  const definitionOf = name => {
    const definition = definitions.get(name)
    if (definition === undefined) throw new Error(`the release brings no definition named ${name}`)
    return definition
  }
  let catalogPromise = null
  const getCatalog = () => (catalogPromise ??= loadReleaseToolCatalog(productDir))

  return {
    commit: commitOf(productDir),
    plugin: pluginDir === null ? null : await screenPlugin(pluginDir),
    startMessage: wire.startMessage,
    commandMessage: wire.commandMessage,
    createTurnWriteGate: turnGate.createTurnWriteGate,
    describeBoundTools: contextOpening.describeBoundTools,
    front: prompts.FRONT_INSTRUCTIONS,
    definition: name =>
      definitionOf(name)
        .instructions.map(part => part.text)
        .join('\n\n'),
    openingDefinition: name =>
      agentContract
        .instructionsInCalls(definitionOf(name).instructions)
        .map(part => part.text)
        .join('\n\n'),
    definitionSummary: name => definitionOf(name).summary,
    async boundToolsText(name) {
      const catalog = await getCatalog()
      const official = [...catalog.keys()].map(tool => ({ category: 'tool', name: tool }))
      const bound = agentContract
        .adoptedReferences(definitionOf(name), official)
        .filter(({ capability, resident }) => capability.category === 'tool' && resident === true)
        .map(({ capability }) => {
          const def = catalog.get(capability.name)
          if (!def) throw new Error(`unknown tool ${capability.name} referenced by ${name}`)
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
