import { type LiveModelRequest } from '@omne-harness/model-contract'
import { judgeModelRequest } from '@omne-harness/model-contract/provider'
import { message, textBlock } from './chat-record.ts'
import { REQUEST } from './test-family.ts'

/** A live request judged as the contract judges one, with the history given as plain values. */
export function judgedLive(overrides: Readonly<Record<string, unknown>>): LiveModelRequest {
  const judged = judgeModelRequest('live', {
    kind: 'live',
    profile: REQUEST.profile,
    suppliers: REQUEST.suppliers,
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    source: REQUEST.source,
    input: ['voice', 'text'],
    instructions: 'Be concise.',
    history: [],
    voice: 'marin',
    media: { via: 'link', audio: 'pcm16' },
    ...overrides,
  })
  if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
  return judged.ok
}

/** One message of each role a live session opens with: the developer is a system reminder here. */
export const OPENING = [
  message('h0', 'system_reminder', [textBlock('t0', 'The caller is Priya Raman.')]),
  message('h1', 'user', [textBlock('t1', 'Hi, I am calling about my order.')]),
  message('h2', 'assistant', [textBlock('t2', 'Sure, I can help with your order.')]),
]

/** The input of session.start for the opening: one text part each, input_text but for the assistant. */
export const OPENING_INPUT = [
  {
    type: 'message',
    role: 'developer',
    content: [{ type: 'input_text', text: 'The caller is Priya Raman.' }],
  },
  {
    type: 'message',
    role: 'user',
    content: [{ type: 'input_text', text: 'Hi, I am calling about my order.' }],
  },
  {
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: 'Sure, I can help with your order.' }],
  },
]
