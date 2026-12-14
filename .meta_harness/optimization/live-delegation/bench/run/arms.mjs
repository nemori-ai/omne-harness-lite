// The configurations Π compared on the same scripts. Each one only names how the opening and the writes are made;
// every byte of the opening comes from the product (lib/product.mjs).
import { createHash } from 'node:crypto'

/** @typedef {'immediate' | 'none' | 'defer-until-commit'} Writes */
/** @typedef {{ name: string, disclosure: 'plugin' | 'none', writes: Writes }} Arm */

/** @type {Readonly<Record<string, Arm>>} */
export const ARMS = Object.freeze({
  current: { name: 'current', disclosure: 'plugin', writes: 'immediate' },
  upper: { name: 'upper', disclosure: 'plugin', writes: 'none' },
  defer: { name: 'defer', disclosure: 'plugin', writes: 'defer-until-commit' },
})

/** The history a fresh coding session's call opens on. Replace with a captured product opening when one is taken. */
export const FRESH_HISTORY = Object.freeze([{ role: 'user', blocks: [{ kind: 'text', text: 'Started a call' }] }])

/**
 * The session.start message for one script under one arm.
 * @param {import('../lib/product.mjs').Product} product
 * @param {Arm} arm
 * @param {{ definition: string, k: 'coding' | 'screen' }} world
 */
export async function startFor(product, arm, world) {
  let own = product.front
  if (world.k === 'screen' && arm.disclosure === 'plugin') {
    if (product.plugin === null) throw new Error('a screen world needs the plugin checkout (--plugin)')
    own = await product.plugin.rewrite(own)
  }
  const instructions = product.opening(product.definition(world.definition), own)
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
