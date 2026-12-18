import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { projectReplay, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import {
  bindingOf,
  declarationOf,
  fixedRequest,
  message,
  stateBlock,
  textBlock,
  thinkingBlock,
  encodeInput,
  tree,
} from './support/openai.ts'
import { LAB_CHAT as LAB, LAB_SCOPE } from './support/lab.ts'

const OPENAI_PAYLOAD =
  '{"data":"openai-cipher","format":"openai-responses-v1","id":"rs_1","type":"reasoning.encrypted"}'
const ANTHROPIC_SCOPE = 'openrouter/anthropic/claude-sonnet-5'

const HISTORY = [
  message('u1', 'user', [textBlock('b1', 'first question')]),
  message(
    'a1',
    'assistant',
    [textBlock('t1', 'openai answer'), stateBlock('s1', tree(OPENAI_PAYLOAD))],
    {
      replay: { scope: LAB_SCOPE, format: 'openai-responses-v1', at: [1] },
    },
  ),
  message('u2', 'user', [textBlock('b2', 'second question')]),
  message(
    'a2',
    'assistant',
    [
      thinkingBlock('k1', 'claude private thinking'),
      textBlock('t2', 'claude answer'),
      stateBlock('s2', { kind: 'string', value: 'claude-signed-group' }, ['k1']),
    ],
    { replay: { scope: ANTHROPIC_SCOPE, format: 'anthropic-claude-v1', at: [2] } },
  ),
  message('u3', 'user', [textBlock('b3', 'third question')]),
]

describe('an Anthropic message in an OpenAI request', () => {
  it('leaves the foreign state and thinking out and carries the OpenAI state', async () => {
    const binding = await bindingOf(LAB)
    const request = fixedRequest(LAB, { messages: HISTORY })
    const encoded = binding.encode(encodeInput(request))
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
    const body: unknown = JSON.parse(writeJsonText(encoded.ok.body))
    expect(body).toMatchObject({
      messages: [
        { role: 'user', content: 'first question' },
        {
          role: 'assistant',
          content: 'openai answer',
          reasoning_details: [JSON.parse(OPENAI_PAYLOAD)],
        },
        { role: 'user', content: 'second question' },
        { role: 'assistant', content: 'claude answer' },
        { role: 'user', content: 'third question' },
      ],
    })
    const anthropic = request.messages.filter(item => item.role === 'assistant')[1]
    expect(encoded.ok.diagnostics).toEqual([
      {
        kind: 'replay-omitted',
        message: anthropic?.id,
        scope: ANTHROPIC_SCOPE,
        format: 'anthropic-claude-v1',
        omittedParts: 1,
        reason: 'scope',
      },
    ])
    const text = writeJsonText(encoded.ok.body)
    expect(text).not.toContain('claude-signed-group')
    expect(text).not.toContain('claude private thinking')
    await binding.release()
  })

  it('foreign thinking under the rule text goes out as text and the token input counts it', async () => {
    const binding = await bindingOf(LAB)
    const request = fixedRequest(LAB, {
      messages: HISTORY,
      declaration: { ...declarationOf(LAB), foreignThinking: 'text' },
    })
    const encoded = binding.encode(encodeInput(request))
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
    const body: unknown = JSON.parse(writeJsonText(encoded.ok.body))
    expect(body).toMatchObject({
      messages: [
        {},
        {},
        {},
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'claude private thinking' },
            { type: 'text', text: 'claude answer' },
          ],
        },
        {},
      ],
    })
    expect(writeJsonText(encoded.ok.representation.tokenInput)).toContain('claude private thinking')
    await binding.release()
  })

  it('the replay projection of the record names the foreign message in its diagnostics', () => {
    const request = fixedRequest(LAB, { messages: HISTORY })
    const declared = judgeReplayDeclaration(
      { provider: LAB.route.provider, model: LAB.route.model, replay: LAB.replay.declaration },
      0,
    )
    if (!('ok' in declared)) throw new Error('declaration')
    const projection = projectReplay({
      messages: request.messages,
      declaration: declared.ok,
      formats: new Set(LAB.replay.formats.accepts),
      off: false,
      unaccepted: new Set(),
      system: request.system,
      tools: request.tools,
      binding: 'none',
    })
    const [openai, anthropic] = request.messages.filter(item => item.role === 'assistant')
    expect(projection.diagnostics).toEqual([
      {
        message: anthropic?.id,
        scope: ANTHROPIC_SCOPE,
        format: 'anthropic-claude-v1',
        omittedParts: 1,
        reason: 'scope',
      },
    ])
    expect(projection.treatments).toEqual([
      { index: 1, message: openai?.id, continuable: true, carry: [1], thinking: 'native' },
      { index: 3, message: anthropic?.id, continuable: false, omit: [2], thinking: 'omit' },
    ])
  })
})
