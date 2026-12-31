import { expect, it } from 'vitest'
import { resultParts } from '../src/commands/judge.ts'
import type { CallDocument } from '../src/commands/index.ts'

type Kind = 'request' | 'batch' | 'keep-alive'

/** A call whose dispatches each hold one sealed block, named after the dispatch. */
function call(...kinds: readonly Kind[]): CallDocument {
  const dispatches = kinds.map((kind, at) => ({
    record: {
      ...(kind === 'batch' ? { batch: true } : {}),
      ...(kind === 'keep-alive' ? { keepAlive: true } : {}),
    },
    blocks: [{ kind: 'sealed', index: '0', block: `${kind} ${String(at)}` }],
    trims: new Map(),
    hadContent: new Set(['0']),
  }))
  return { dispatches } as unknown as CallDocument
}

it.each([
  [
    ['request', 'request'],
    ['request 0', 'request 1'],
  ],
  [['request', 'keep-alive', 'keep-alive'], ['request 0']],
  [['batch'], ['batch 0']],
  [['batch', 'request', 'keep-alive'], ['request 1']],
  // A keep-alive after a batch that answered does not make it a batch given up.
  [['batch', 'keep-alive'], ['batch 0']],
] as const)('the result of the dispatches %j is what %j said', (kinds, said) => {
  const parts = resultParts(call(...kinds))
  expect(parts.map(part => (part.kind === 'sealed' ? part.block : part.kind))).toEqual(said)
})
