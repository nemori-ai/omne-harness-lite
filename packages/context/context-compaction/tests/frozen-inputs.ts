import { createHash } from 'node:crypto'
import type {
  CompactionInput,
  CompactionInputRef,
  CompactionRequest,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { canonical } from '../src/evidence.ts'

const held = new Map<string, CompactionInput>()
const schema = { owner: 'test', name: 'frozen-input', revision: '1', digest: 'b'.repeat(64) }

/** Freezes an input with the holder of these tests; a request names it by what comes back. */
export function frozen(input: CompactionInput): CompactionInputRef {
  const digest = `sha256:${createHash('sha256').update(canonical(input)).digest('hex')}`
  held.set(digest, input)
  return { source: { owner: 'test', record: digest, revision: '1', digest }, schema, digest }
}

export function inputOf(request: Pick<CompactionRequest, 'input'>): CompactionInput {
  const input = held.get(request.input.digest)
  if (input === undefined) throw new Error('the request names an input nobody froze')
  return input
}

export const readFrozen = async (request: Pick<CompactionRequest, 'input'>) =>
  succeed(inputOf(request))
