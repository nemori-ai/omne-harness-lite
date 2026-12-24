import type { CompactionInput, CompactionRequest } from '@omne-harness/agent-contract'

/** A task as a provider of these tests met it: the request, with the input it names read. */
export type SeenCompaction = Omit<CompactionRequest, 'input'> & Readonly<{ input: CompactionInput }>
