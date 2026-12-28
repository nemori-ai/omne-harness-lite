import { createHash } from 'node:crypto'
import {
  LIVE_LOOP_NAME,
  OFFICIAL_LOOP_NAME,
  type Access,
  type LoopDefinitions,
  type LoopPointDeclaration,
  type Reply,
  type ResolvedLoop,
} from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonical } from '../canonical.ts'
import { OFFICIAL_GRAPH } from './graph.ts'
import { LIVE_GRAPH } from './live-graph.ts'

const OBJECT = { type: 'object' } as const
/** The scope of a batch, in the order of its ids: what each action came to, not what its tool said. */
const BATCH_SCOPE = {
  type: 'object',
  properties: {
    outcomes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          kind: { enum: ['result', 'background', 'denied'] },
        },
        required: ['id', 'kind'],
      },
    },
  },
  required: ['outcomes'],
} as const

const POINTS: readonly LoopPointDeclaration[] = [
  {
    name: 'before_compaction',
    side: 'before',
    shape: OBJECT,
    allows: ['veto', 'inject', 'ask'],
    rewritable: [],
  },
  {
    name: 'after_compaction',
    side: 'after',
    shape: OBJECT,
    allows: ['inject', 'ask'],
    rewritable: [],
  },
  {
    name: 'batch_ready',
    side: 'after',
    shape: BATCH_SCOPE,
    allows: ['inject', 'ask'],
    rewritable: [],
  },
]

const LIVE_POINTS: readonly LoopPointDeclaration[] = [
  {
    name: 'before_open',
    side: 'before',
    shape: {
      type: 'object',
      properties: { voice: { type: ['string', 'null'] }, instructions: { type: 'string' } },
      required: ['voice', 'instructions'],
    },
    allows: ['rewrite', 'veto'],
    rewritable: [['instructions']],
  },
  {
    name: 'after_hangup',
    side: 'after',
    shape: { type: 'object', properties: { call: { type: 'string' }, outcome: {} } },
    allows: ['inject', 'ask'],
    rewritable: [],
  },
]

const definition = {
  name: OFFICIAL_LOOP_NAME,
  summary:
    'Takes the input, asks the model and acts what it proposes, step by step until the round ends.',
  description:
    'The loop a session runs when it chooses none: the order of the current loop, with points before and after a compaction and after a batch is ready.',
  graph: OFFICIAL_GRAPH,
  points: POINTS,
}

const shipped = (loop: ResolvedLoop['definition']): ResolvedLoop => ({
  name: loop.name,
  version: `sha256:${createHash('sha256')
    .update(canonical({ graph: loop.graph, points: loop.points }))
    .digest('hex')}`,
  definition: loop,
})

/** The loop Agent ships under the name `default`; its version is the digest of its graph and its points. */
export const OFFICIAL_LOOP: ResolvedLoop = shipped(definition)

/** The loop Agent ships under the name `live`: the front of a call, which only passes on; versioned the same way. */
export const LIVE_LOOP: ResolvedLoop = shipped({
  name: LIVE_LOOP_NAME,
  summary:
    'The front of a call: listens and talks, and passes what is said and asked to the session the call is with.',
  description:
    'The loop of the front of a call, which the system makes when a person calls a session; nobody selects it. It opens the call on the conversation of that session, gives the session each thing said and each thing asked, says its answers into the call, and ends with the call. It calls no tool. Points before the call opens and after it ends.',
  graph: LIVE_GRAPH,
  points: LIVE_POINTS,
})

/** The loops Agent ships, by name: no tenant's loop takes one of these names. */
export const OFFICIAL_LOOPS: readonly ResolvedLoop[] = [OFFICIAL_LOOP, LIVE_LOOP]

export const officialLoop = (name: string): ResolvedLoop | undefined =>
  OFFICIAL_LOOPS.find(loop => loop.name === name)

/** A loop by name: an official loop answers its own name and the port is not asked; any other name is the port's. With a pinned version, only that version answers. */
export async function resolveLoop<P>(
  definitions: LoopDefinitions<P>,
  input: Access<P> & Readonly<{ name: string; version?: string }>,
): Reply<ResolvedLoop> {
  const { name, version } = input
  const official = officialLoop(name)
  const found = official === undefined ? await definitions.resolve(input) : succeed(official)
  if ('failure' in found || version === undefined || found.ok.version === version) return found
  const diagnostic = `the adopted loop ${name} version ${version} cannot be fetched (held now: ${found.ok.version})`
  return fail({ kind: 'unavailable', owner: 'loop-definitions', diagnostic })
}
