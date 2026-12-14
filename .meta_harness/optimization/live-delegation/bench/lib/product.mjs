// The product code the bench builds every message with. Nothing here is a copy: each piece is imported from the
// built product checkout (and the screen plugin checkout), so a change there changes what the bench sends.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = (dir, rel) => import(pathToFileURL(join(dir, rel)).href)
const commitOf = dir => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

/**
 * @typedef {{
 *   commit: string,
 *   plugin: { commit: string, rewrite: (instructions: string) => Promise<string> } | null,
 *   startMessage: (start: object) => { ok: object } | { failure: string },
 *   commandMessage: (command: object, id: string) => object | null,
 *   front: string,
 *   definition: (name: string) => string,
 *   opening: (prepared: string, own: string) => string,
 * }} Product
 */

/** @returns {Promise<Product>} */
export async function loadProduct(productDir, pluginDir = null) {
  const wire = await load(productDir, 'packages/model/pi-ai-transport/dist/live/wire.js')
  const prompts = await load(productDir, 'packages/agent/agent/dist/official-loop/prompts.js')
  const contract = await load(productDir, 'packages/agent/agent-contract/dist/request.js')
  const dist = JSON.parse(readFileSync(join(productDir, 'apps/harness-server/config/serve.distribution.json'), 'utf8'))
  const definitions = new Map(
    dist.rows
      .flatMap(row => row.config?.mappings ?? [])
      .filter(mapping => typeof mapping?.definition?.name === 'string' && Array.isArray(mapping.definition.instructions))
      .map(mapping => [mapping.definition.name, mapping.definition.instructions.map(part => part.text).join('\n\n')]),
  )
  return {
    commit: commitOf(productDir),
    plugin: pluginDir === null ? null : await screenPlugin(pluginDir),
    startMessage: wire.startMessage,
    commandMessage: wire.commandMessage,
    front: prompts.FRONT_INSTRUCTIONS,
    definition(name) {
      const text = definitions.get(name)
      if (text === undefined) throw new Error(`no definition named ${name} in the distribution config`)
      return text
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
      if (out?.kind !== 'output' || out.value?.kind !== 'rewrite') throw new Error('the plugin did not rewrite the opening')
      return out.value.subject.instructions
    },
  }
}
