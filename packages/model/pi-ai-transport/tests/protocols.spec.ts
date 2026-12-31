import { isProviderEndpoint, PROTOCOLS } from '@omne-harness/pi-ai-transport'
import { expect, it } from 'vitest'

it('an interface is of one model kind and frames its reply one way', () => {
  expect(PROTOCOLS).toEqual({
    'chat-completions': { kind: 'llm', framing: 'events' },
    messages: { kind: 'llm', framing: 'events' },
    responses: { kind: 'llm', framing: 'events' },
    decisions: { kind: 'decisions', framing: 'whole' },
    'decisions-v1': { kind: 'decisions', framing: 'whole' },
    'live-sessions': { kind: 'live', framing: 'socket' },
    'live-sessions-direct': { kind: 'live', framing: 'peer' },
    images: { kind: 'generation', framing: 'events' },
    queue: { kind: 'generation', framing: 'job' },
    videos: { kind: 'generation', framing: 'job' },
    speech: { kind: 'generation', framing: 'media' },
    transcriptions: { kind: 'generation', framing: 'whole' },
    'completions-media': { kind: 'generation', framing: 'events' },
    embeddings: { kind: 'embedding', framing: 'whole' },
    'embeddings-jina': { kind: 'embedding', framing: 'whole' },
    rerank: { kind: 'rerank', framing: 'whole' },
    'rerank-jina': { kind: 'rerank', framing: 'whole' },
  })
})

it('a name is an interface exactly when the table has a row of its own for it', () => {
  for (const name of Object.keys(PROTOCOLS)) expect(isProviderEndpoint(name)).toBe(true)
  for (const name of ['', 'toString', 'constructor', '__proto__', 'Decisions', 'realtime'])
    expect(isProviderEndpoint(name)).toBe(false)
})
