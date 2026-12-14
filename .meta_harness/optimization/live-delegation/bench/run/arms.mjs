// The configurations Π compared on the same scripts. Each one only names how the opening and the writes are made;
// every byte of the opening comes from the product (lib/product.mjs).
import { createHash } from 'node:crypto'

/** @typedef {'immediate' | 'none' | 'defer-until-commit' | 'transport-gate'} Writes */
/** @typedef {{ name: string, disclosure: 'plugin' | 'none', boundTools?: boolean, compactSystem?: boolean, frontOverride?: string, writes: Writes }} Arm */

/**Frozen anchor FRONT_INSTRUCTIONS at 97e9a24b6a so holdout anchor vs shipped comparisons stay exact after prompts.ts advances. */
export const ANCHOR_FRONT_INSTRUCTIONS = `You are the assistant of this session, the same one as above. The instructions and the conversation above are this session's. Now you talk with the person on a call.
You cannot look things up, change files, run commands or do other work yourself. For such work, hand over a delegation. After you hand one over, tell the person in a few words that the work is in progress. Do not make up its result.
A worker does the work. Its words come back to you while the call is open. When they are given to you to say, say them. When they are given only for you to know, do not read them out.
When the person changes their mind or says to stop, hand that over too, as a delegation.
When you do not know something, say that you do not know.
Speak the language the person speaks. When you cannot tell which language it is, use the language used before in this session.
When the person is done with the call (they say goodbye, or they need nothing more from you), say one short goodbye and nothing after it: the call is then hung up. Until the person is done, do not say goodbye or other parting words.`

/** @type {Readonly<Record<string, Arm>>} */
export const ARMS = Object.freeze({
  current: {
    name: 'current',
    disclosure: 'plugin',
    frontOverride: ANCHOR_FRONT_INSTRUCTIONS,
    writes: 'immediate',
  },
  upper: {
    name: 'upper',
    disclosure: 'plugin',
    frontOverride: ANCHOR_FRONT_INSTRUCTIONS,
    writes: 'none',
  },
  defer: {
    name: 'defer',
    disclosure: 'plugin',
    frontOverride: ANCHOR_FRONT_INSTRUCTIONS,
    writes: 'defer-until-commit',
  },
  no_disclosure: {
    name: 'no_disclosure',
    disclosure: 'none',
    frontOverride: ANCHOR_FRONT_INSTRUCTIONS,
    writes: 'none',
  },
  r01: { name: 'r01', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r02: { name: 'r02', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r03: { name: 'r03', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r04: { name: 'r04', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r05: { name: 'r05', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
})

/** The history a fresh coding session's call opens on. Replace with a captured product opening when one is taken. */
export const FRESH_HISTORY = Object.freeze([
  { role: 'user', blocks: [{ kind: 'text', text: 'Started a call' }] },
])

/**
 * The session.start message for one script under one arm.
 * @param {object} product
 * @param {Arm} arm
 * @param {{ definition: string, k: 'coding' | 'screen' }} world
 */
export async function startFor(product, arm, world) {
  let prepared = arm.compactSystem
    ? product.definitionSummary(world.definition)
    : product.definition(world.definition)
  if (arm.boundTools) {
    const projected = await product.boundToolsText(world.definition)
    if (projected !== '') prepared = product.opening(prepared, projected)
  }
  let own = arm.frontOverride ?? product.front
  if (world.k === 'screen' && arm.disclosure === 'plugin') {
    if (product.plugin === null)
      throw new Error('a screen world needs the plugin checkout (--plugin)')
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
  return {
    message: made.ok,
    digest: createHash('sha256').update(JSON.stringify(made.ok)).digest('hex'),
  }
}

/** One write said into the call, built by the product. */
export function writeMessage(product, { use, about, content }, id) {
  const made = product.commandMessage(
    { type: 'say', use, about, content: [{ kind: 'text', text: content }] },
    id,
  )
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
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { check: { type: 'boolean' }, plugin: { type: 'string' } },
  })
  const productDir = positionals[0]
  if (!productDir)
    throw new Error('usage: arms.mjs --check <product checkout> [--plugin <plugin checkout>]')
  const product = await loadProduct(productDir, values.plugin ?? null)
  const worlds = [
    { definition: 'coding', k: 'coding' },
    ...(product.plugin ? [{ definition: 'coding', k: 'screen' }] : []),
  ]
  const built = {}
  for (const arm of Object.values(ARMS))
    for (const world of worlds)
      built[`start/${arm.name}/${world.k}`] = (await startFor(product, arm, world)).digest
  for (const use of ['context', 'directive', 'speak'])
    built[`write/${use}`] = createHash('sha256')
      .update(
        JSON.stringify(
          writeMessage(
            product,
            { use, about: use === 'speak' ? 'item_x' : null, content: 'check ✓ 检查' },
            'id-1',
          ),
        ),
      )
      .digest('hex')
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
  const writes = Object.fromEntries(
    ['context', 'directive', 'speak'].map(use => [
      use,
      {
        type: 'say',
        use,
        about: use === 'speak' ? 'item_x' : null,
        content: [{ kind: 'text', text: 'check ✓ 检查' }],
      },
    ]),
  )
  const probe = {
    model: 'gpt-live-1.1',
    instructions: 'probe',
    history: FRESH_HISTORY,
    voice: 'marin',
    audio: 'pcm16',
  }
  const source = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--conditions=source',
        '--experimental-strip-types',
        '--no-warnings',
        '--input-type=module',
        '-e',
        fromSource,
        productDir,
        JSON.stringify({ writes, start: probe }),
      ],
      { encoding: 'utf8' },
    ),
  )
  const distStart = createHash('sha256')
    .update(JSON.stringify(product.startMessage(probe).ok))
    .digest('hex')
  const differences = []
  if (source.front !== product.front) differences.push('FRONT_INSTRUCTIONS: dist differs from src')
  if (source.joint !== product.opening('a', 'b'))
    differences.push('openingInstructions: dist differs from src')
  if (source.start !== distStart) differences.push('startMessage: dist differs from src')
  for (const use of Object.keys(writes))
    if (source.writes[use] !== built[`write/${use}`])
      differences.push(`commandMessage(${use}): dist differs from src`)
  console.log(
    JSON.stringify(
      { product: product.commit, plugin: product.plugin?.commit ?? null, built },
      null,
      1,
    ),
  )
  if (differences.length > 0) {
    for (const difference of differences) console.error(difference)
    process.exit(1)
  }
  console.log('the bench says the same bytes as the product source')
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--check'))
  await check()
