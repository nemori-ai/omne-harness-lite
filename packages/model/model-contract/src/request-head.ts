import { DECISION_REPRESENTATION } from './decision-call.ts'
import { EMBEDDING_REPRESENTATION } from './embedding-call.ts'
import { RERANK_REPRESENTATION } from './rerank-call.ts'
import { GENERATION_REPRESENTATION } from './generation-call.ts'
import { LIVE_REPRESENTATION } from './live-call.ts'
import { messagesWitness } from './messages-witness.ts'
import type { Adoption, FixedModelRequest, FixedRequestHead } from './root.ts'

export function requestHead(request: FixedModelRequest): FixedRequestHead {
  switch (request.kind) {
    case 'llm': {
      const { system: _system, messages, tools: _tools, ...head } = request
      return { ...head, witness: messagesWitness(messages.map(message => message.id)) }
    }
    case 'decisions':
    case 'embedding':
    case 'rerank': {
      const { ask: _ask, ...head } = request
      return head
    }
    case 'live': {
      const { instructions: _instructions, history, ...head } = request
      return { ...head, witness: messagesWitness(history.map(message => message.id)) }
    }
    case 'generation': {
      const { parameters: _parameters, ...head } = request
      return head
    }
    default: {
      const _exhaustive: never = request
      return _exhaustive
    }
  }
}

/** The representation a request is written in: the one a chat request names, or the one of every call of another kind. */
export function requestRepresentation(request: FixedModelRequest | FixedRequestHead): Adoption {
  switch (request.kind) {
    case 'llm':
      return request.representation
    case 'decisions':
      return DECISION_REPRESENTATION
    case 'live':
      return LIVE_REPRESENTATION
    case 'generation':
      return GENERATION_REPRESENTATION
    case 'embedding':
      return EMBEDDING_REPRESENTATION
    case 'rerank':
      return RERANK_REPRESENTATION
    default: {
      const _exhaustive: never = request
      return _exhaustive
    }
  }
}
