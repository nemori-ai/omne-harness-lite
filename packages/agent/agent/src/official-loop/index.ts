import { createHash } from 'node:crypto'
import {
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

const definition = {
  name: OFFICIAL_LOOP_NAME,
  summary:
    'Takes the input, asks the model and acts what it proposes, step by step until the round ends.',
  description:
    'The loop a session runs when it chooses none: the order of the current loop, with points before and after a compaction and after a batch is ready.',
  graph: OFFICIAL_GRAPH,
  points: POINTS,
}

/** The loop Agent ships under the name `default`; its version is the digest of its graph and its points. */
export const OFFICIAL_LOOP: ResolvedLoop = {
  name: definition.name,
  version: `sha256:${createHash('sha256')
    .update(canonical({ graph: definition.graph, points: definition.points }))
    .digest('hex')}`,
  definition,
}

/** A loop by name: `default` is the official loop and the port is not asked; any other name is the port's. With a pinned version, only that version answers. */
export async function resolveLoop<P>(
  definitions: LoopDefinitions<P>,
  input: Access<P> & Readonly<{ name: string; version?: string }>,
): Reply<ResolvedLoop> {
  const { name, version } = input
  const found =
    name === OFFICIAL_LOOP.name ? succeed(OFFICIAL_LOOP) : await definitions.resolve(input)
  if ('failure' in found || version === undefined || found.ok.version === version) return found
  const diagnostic = `the adopted loop ${name} version ${version} cannot be fetched (held now: ${found.ok.version})`
  return fail({ kind: 'unavailable', owner: 'loop-definitions', diagnostic })
}
