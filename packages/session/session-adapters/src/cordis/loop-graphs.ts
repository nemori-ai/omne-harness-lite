import type { LoopData, LoopGraphs } from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { readKeptBlob, type KeptBlobsOptions, type KeptReader } from './kept-blobs.ts'

const GRAPHS: KeptReader = {
  owner: '@omne-harness/session-adapters/loop-graphs',
  action: 'read-loop-graph',
  what: 'graph',
}

export type SessionLoopGraphsOptions = KeptBlobsOptions

/** Agent's graphs by digest: each one a session was created with, kept once for its tenant. */
export function sessionLoopGraphs(options: SessionLoopGraphsOptions): LoopGraphs<unknown> {
  return {
    async read(input) {
      const kept = await readKeptBlob(options, GRAPHS, input)
      return 'failure' in kept ? kept : succeed(JSON.parse(kept.ok) as LoopData)
    },
  }
}
