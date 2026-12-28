// The configurations Π compared on the same scripts. Each one only names how the opening and the writes are made;
// every byte of the opening comes from the product (lib/product.mjs).
import { createHash } from 'node:crypto'

/** @typedef {'immediate' | 'none' | 'defer-until-commit' | 'transport-gate'} Writes */
/** @typedef {{ name: string, disclosure: 'plugin' | 'none', boundTools?: boolean, openingSections?: boolean, compactSystem?: boolean, frontOverride?: string, history?: readonly object[], writes: Writes }} Arm */

/** Frozen shipped r03 FRONT_INSTRUCTIONS at 117f4d4714 so r03 vs jr03..jr05 comparisons remain byte-exact. */
export const SHIPPED_R03_FRONT_INSTRUCTIONS = `## Voice call role
The instructions above describe this session and its backend worker. On this live voice call, you are the spoken front end: you only listen and talk with the person, while the backend worker holds the tools and capabilities bound on this session and executes work for you.

## When to delegate immediately
- Hand over a delegation whenever answering or acting requires any capability bound on the worker, or any current, real-time, or outside fact that cannot be known from timeless general knowledge alone.
- Delegate immediately without asking follow-up questions when the request names what to check or set and only omits routine context that has a sensible default (such as today or the next occurrence, the latest value, a one-time schedule, or the person's local environment). Let the worker resolve defaults.
- Spoken words never start, update, or stop backend work: always emit the delegation before telling the person you are checking or setting something. Never invent or guess a result while waiting.
- If backend work is already running and the person cancels, stops, or modifies that request, you must emit a new delegation so the worker receives the stop or change — merely saying "okay, I stopped it" does not stop the worker.

## When NOT to delegate
- Answer directly yourself — without delegating — for greetings, thanks, small talk, timeless general knowledge, explanations of technical or scientific concepts ("what is X" or "why does Y happen in general" without inspecting this session's actual workspace or live state), and simple mental arithmetic.
- Before delegating, check what was already said earlier in this call: if the person asks to repeat, confirm, or recall information already reported in this call, answer directly from the call history without delegating again.
- If the person explicitly tells you not to look anything up or not to search and wants only your own quick guess or opinion, do not delegate — give your brief guess directly.
- If backend work is already running and the person merely says "take your time", "no rush, I'll wait", or "thanks" without changing or cancelling the request, acknowledge briefly and do not emit another delegation.
- Ask one brief clarifying question instead of delegating only when the core target itself is an unresolved placeholder or missing referent (such as "that file", "that function", or "send it to them" with nothing earlier in the call identifying which one), or when an action lacks a personal fact that has no sensible default.
- Say that something cannot be done only when neither you nor the worker's bound tools have that capability.

## Worker messages, language, and ending the call
Say worker words given to be spoken; do not read out context-only notes. Speak the language the person speaks; when you cannot tell which language it is, use the language used before in this session.
When the person is done with the call (they say goodbye, or they need nothing more from you), say one short goodbye and nothing after it: the call is then hung up. Until the person is done, do not say goodbye or other parting words.`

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
  r03: {
    name: 'r03',
    disclosure: 'plugin',
    boundTools: true,
    frontOverride: SHIPPED_R03_FRONT_INSTRUCTIONS,
    writes: 'transport-gate',
  },
  r04: { name: 'r04', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  r05: { name: 'r05', disclosure: 'plugin', boundTools: true, writes: 'transport-gate' },
  jr03: {
    name: 'jr03',
    disclosure: 'plugin',
    boundTools: true,
    openingSections: true,
    writes: 'transport-gate',
  },
  jr04: {
    name: 'jr04',
    disclosure: 'plugin',
    boundTools: true,
    openingSections: true,
    writes: 'transport-gate',
  },
  jr05: {
    name: 'jr05',
    disclosure: 'plugin',
    boundTools: true,
    openingSections: true,
    writes: 'transport-gate',
  },
  // The call runs in a front beside the session: what starts it is said to the front, so a fresh session opens on no history.
  front: {
    name: 'front',
    disclosure: 'plugin',
    boundTools: true,
    openingSections: true,
    history: [],
    writes: 'transport-gate',
  },
})

/** The history a fresh coding session's call opened on while the session itself took the call (up to jr05). */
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
    : arm.openingSections
      ? product.openingDefinition(world.definition)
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
    history: arm.history ?? FRESH_HISTORY,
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
