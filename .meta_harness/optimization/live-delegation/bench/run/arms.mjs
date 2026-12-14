// The configurations Π compared on the same scripts. Each one only names how the opening and the writes are made;
// every byte of the opening comes from the product (lib/product.mjs).
import { createHash } from 'node:crypto'

/** @typedef {'immediate' | 'none' | 'defer-until-commit' | 'transport-gate'} Writes */
/** @typedef {{ name: string, disclosure: 'plugin' | 'none', boundTools?: boolean, openingSections?: boolean, compactSystem?: boolean, writes: Writes }} Arm */

/** @type {Readonly<Record<string, Arm>>} */
export const ARMS = Object.freeze({
  current: { name: 'current', disclosure: 'plugin', writes: 'immediate' },
  upper: { name: 'upper', disclosure: 'plugin', writes: 'none' },
  defer: { name: 'defer', disclosure: 'plugin', writes: 'defer-until-commit' },
  no_disclosure: { name: 'no_disclosure', disclosure: 'none', writes: 'none' },
  r01: { name: 'r01', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r02: { name: 'r02', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r03: { name: 'r03', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r04: { name: 'r04', disclosure: 'plugin', boundTools: true, openingSections: true, writes: 'transport-gate' },
  r05: { name: 'r05', disclosure: 'plugin', boundTools: true, openingSections: true, writes: 'transport-gate' },
})

/** The history a fresh coding session's call opens on. Replace with a captured product opening when one is taken. */
export const FRESH_HISTORY = Object.freeze([{ role: 'user', blocks: [{ kind: 'text', text: 'Started a call' }] }])

/**
 * The session.start message for one script under one arm.
 * @param {object} product
 * @param {Arm} arm
 * @param {{ definition: string, k: 'coding' | 'screen' }} world
 */
export async function startFor(product, arm, world) {
  let prepared = arm.compactSystem
    ? product.definitionSummary(world.definition)
    : arm.openingSections
      ? product.openingDefinition(world.definition)
      : product.definition(world.definition)
  if (arm.boundTools) {
    const projected = await product.boundToolsText(world.definition)
    if (projected !== '') prepared = product.opening(prepared, projected)
  }
  let own = product.front
  if (world.k === 'screen' && arm.disclosure === 'plugin') {
    if (product.plugin === null) throw new Error('a screen world needs the plugin checkout (--plugin)')
    own = await product.plugin.rewrite(own)
  }
  const instructions = product.opening(prepared, own)
  const made = product.startMessage({
    model: 'gpt-live-1.1',
    instructions,
    history: FRESH_HISTORY,
    voice: 'marin',
    audio: 'pcm16',
  })
  if (!('ok' in made)) throw new Error(`the product refused the opening: ${made.failure}`)
  return { message: made.ok, digest: createHash('sha256').update(JSON.stringify(made.ok)).digest('hex') }
}

/** One write said into the call, built by the product. */
export function writeMessage(product, { use, about, content }, id) {
  const made = product.commandMessage({ type: 'say', use, about, content: [{ kind: 'text', text: content }] }, id)
  if (made === null) throw new Error('the product would not say this write')
  return made
}

/**
 * --check <product> [--plugin <dir>]: the built product the bench imports says the same bytes as the product's
 * source. The same openings and writes are built twice, once from `dist` and once from `src`, and compared.
 */
async function check() {
  const { execFileSync } = await import('node:child_process')
  const { parseArgs } = await import('node:util')
  const { loadProduct } = await import('../lib/product.mjs')
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { check: { type: 'boolean' }, plugin: { type: 'string' } } })
  const productDir = positionals[0]
  if (!productDir) throw new Error('usage: arms.mjs --check <product checkout> [--plugin <plugin checkout>]')
  const product = await loadProduct(productDir, values.plugin ?? null)
  const worlds = [{ definition: 'coding', k: 'coding' }, ...(product.plugin ? [{ definition: 'coding', k: 'screen' }] : [])]
  const built = {}
  for (const arm of Object.values(ARMS))
    for (const world of worlds) built[`start/${arm.name}/${world.k}`] = (await startFor(product, arm, world)).digest
  for (const use of ['context', 'directive', 'speak'])
    built[`write/${use}`] = createHash('sha256').update(JSON.stringify(writeMessage(product, { use, about: use === 'speak' ? 'item_x' : null, content: 'check ✓ 检查' }, 'id-1'))).digest('hex')
  const fromSource = `
    import { createHash } from 'node:crypto'
    const wire = await import(process.argv[1] + '/packages/model/pi-ai-transport/src/live/wire.ts')
    const prompts = await import(process.argv[1] + '/packages/agent/agent/src/official-loop/prompts.ts')
    const contract = await import(process.argv[1] + '/packages/agent/agent-contract/src/request.ts')
    const inputs = JSON.parse(process.argv[2])
    const out = { front: prompts.FRONT_INSTRUCTIONS, joint: contract.openingInstructions('a', 'b'), writes: {} }
    for (const [key, command] of Object.entries(inputs.writes))
      out.writes[key] = createHash('sha256').update(JSON.stringify(wire.commandMessage(command, 'id-1'))).digest('hex')
    out.start = createHash('sha256').update(JSON.stringify(wire.startMessage(inputs.start).ok)).digest('hex')
    console.log(JSON.stringify(out))`
  const writes = Object.fromEntries(['context', 'directive', 'speak'].map(use => [use, { type: 'say', use, about: use === 'speak' ? 'item_x' : null, content: [{ kind: 'text', text: 'check ✓ 检查' }] }]))
  const probe = { model: 'gpt-live-1.1', instructions: 'probe', history: FRESH_HISTORY, voice: 'marin', audio: 'pcm16' }
  const source = JSON.parse(execFileSync(process.execPath, ['--conditions=source', '--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', fromSource, productDir, JSON.stringify({ writes, start: probe })], { encoding: 'utf8' }))
  const distStart = createHash('sha256').update(JSON.stringify(product.startMessage(probe).ok)).digest('hex')
  const differences = []
  if (source.front !== product.front) differences.push('FRONT_INSTRUCTIONS: dist differs from src')
  if (source.joint !== product.opening('a', 'b')) differences.push('openingInstructions: dist differs from src')
  if (source.start !== distStart) differences.push('startMessage: dist differs from src')
  for (const use of Object.keys(writes)) if (source.writes[use] !== built[`write/${use}`]) differences.push(`commandMessage(${use}): dist differs from src`)
  console.log(JSON.stringify({ product: product.commit, plugin: product.plugin?.commit ?? null, built }, null, 1))
  if (differences.length > 0) {
    for (const difference of differences) console.error(difference)
    process.exit(1)
  }
  console.log('the bench says the same bytes as the product source')
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--check')) await check()
