import {
  toContentBlocks,
  type CallOutcome,
  type InvokeResult,
  type NotSentReason,
} from '@omne-harness/mcp-contract'
import { generationOf, jsonOf, taskIdOf } from '@omne-harness/mcp-contract/testing'
import { describe, expect, it } from 'vitest'
import { callFailureText, describedAdoption } from '@omne-harness/tool-contract/provider'
import { PEER_TEXT_BEGIN, PEER_TEXT_END, settle, type Settlement } from '../src/index.ts'

const sent = (outcome: CallOutcome): InvokeResult => ({ kind: 'sent', outcome })
const came = (result: InvokeResult, maxBytes = 65_536) =>
  settle('mcp__docs', 'search', result, maxBytes)

const toldOf = (settlement: Settlement): string => {
  if (settlement.effect === 'happened') throw new Error('the action happened')
  return callFailureText('mcp__docs search', settlement.failure)
}
function textOf(settlement: Settlement): string {
  if (settlement.effect !== 'happened') throw new Error(`no result: ${toldOf(settlement)}`)
  expect(settlement.result).toMatchObject({
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: [],
  })
  return saidIn(settlement, 'toModel')
}

/** What a result says to one of its two readers, as its blocks follow each other. */
function saidIn(settlement: Settlement, side: 'toHuman' | 'toModel'): string {
  if (settlement.effect !== 'happened') throw new Error('no result')
  return settlement.result.content
    .filter(block => block.visibility[side])
    .map(block => (block.kind === 'text' ? block.text : `a block of ${block.kind}`))
    .join('')
}

const NOT_SENT: readonly (readonly [NotSentReason, string])[] = [
  [
    { kind: 'not-available-to-you' },
    'mcp__docs search did not run: the endpoint is not available to this caller. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    { kind: 'blocked', reason: 'disabled' },
    'mcp__docs search did not run: the endpoint is disabled. Only the person can enable it, in its settings.',
  ],
  [
    { kind: 'unknown' },
    'mcp__docs search broke inside: whether the endpoint may be used could not be read; nothing was sent. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    { kind: 'config-missing', item: 'target' },
    'mcp__docs search did not run: the address of the endpoint is not set. First ask the person to correct its settings. Then send the same call again.',
  ],
  [
    { kind: 'config-missing', item: 'credential' },
    'mcp__docs search did not run: the endpoint is not connected and has no credential: a person connects it on the 资产 page, tab MCP, with 连接, or sets its credential in its settings. First ask the person to correct its settings. Then send the same call again.',
  ],
  [
    { kind: 'config-invalid', item: 'connect-timeout' },
    'mcp__docs search did not run: the connection timeout of the endpoint is not valid. First ask the person to correct its settings. Then send the same call again.',
  ],
  [
    { kind: 'correlation-key-in-use' },
    'mcp__docs search: whether the call that is under way already took effect is not known. Nothing here can tell, and sending it again may do it twice.',
  ],
  [{ kind: 'cancelled' }, 'Stopped: the call was cancelled before it was sent.'],
  [
    { kind: 'definition-changed' },
    'mcp__docs search changed nothing: the definition of the action changed after the call was accepted. Read it again with Tools inspect, then decide.',
  ],
  [
    { kind: 'action-unavailable' },
    'mcp__docs search did not run: the endpoint does not offer this action now. Sending it again will not help. Instead: Tools inspect shows the actions it offers.',
  ],
  [
    { kind: 'credential-unavailable', cause: 'missing' },
    'mcp__docs search did not run: the endpoint is not connected and has no credential: a person connects it on the 资产 page, tab MCP, with 连接, or sets its credential in its settings. First ask the person to do that. Then send the same call again.',
  ],
  [
    { kind: 'credential-unavailable', cause: 'rejected' },
    'mcp__docs search did not run: the credential of the endpoint was rejected by the endpoint; the person needs to set the right one, or connect again if the endpoint signs in with OAuth. First ask the person to do that. Then send the same call again.',
  ],
  [
    { kind: 'credential-unavailable', cause: 'unknown' },
    'mcp__docs search broke inside: the credential of the endpoint could not be read. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    {
      kind: 'authorization-required',
      discovery: {
        resourceMetadataUrl: 'https://x',
        metadata: 'unavailable',
        issuers: [],
        scopes: [],
      },
    },
    'mcp__docs search did not run: the endpoint is not connected: a person connects it on the 资产 page, tab MCP, with 连接. First ask the person to do that. Then send the same call again.',
  ],
  [
    { kind: 'connection-unavailable' },
    'mcp__docs search broke inside: the endpoint could not be reached; nothing was sent. This is a fault of the tool, not of your call. Nothing was done.',
  ],
]

describe('what a call came to', () => {
  it.each(NOT_SENT)(
    'not sent, %j: says why, that nothing was sent and what to do',
    (reason, text) => {
      const settlement = came({ kind: 'not-sent', reason })
      expect(settlement.effect).toBe('not-started')
      expect(toldOf(settlement)).toBe(text)
    },
  )

  it('gives a person, and a card drawn for them, the words of the endpoint alone', () => {
    const only = (text: string) =>
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([jsonOf({ type: 'text', text })]),
          output: { kind: 'no-schema' },
        }),
      )
    expect(saidIn(only('{"order":7}'), 'toHuman')).toBe('{"order":7}')
    expect(saidIn(only(''), 'toHuman')).toBe('')
  })

  it('complete: the content of the endpoint, as one text between the marks', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([
            jsonOf({ type: 'text', text: 'first' }),
            jsonOf({ type: 'text', text: 'second' }),
          ]),
          output: { kind: 'no-schema' },
        }),
      ),
    )
    expect(text).toBe(`done mcp__docs search\n${PEER_TEXT_BEGIN}\nfirst\nsecond\n${PEER_TEXT_END}`)
  })

  it('structured content a text item already carries is not written twice', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([jsonOf({ type: 'text', text: '{ "b": 1, "answer": 42 }' })]),
          structured: jsonOf({ answer: 42, b: 1 }),
          output: { kind: 'conforms' },
        }),
      ),
    )
    expect(text).toBe(
      `done mcp__docs search\n${PEER_TEXT_BEGIN}\n{ "b": 1, "answer": 42 }\n${PEER_TEXT_END}`,
    )
  })

  it('structured content no text item carries is written after the text, not dropped', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([jsonOf({ type: 'text', text: 'Found one.' })]),
          structured: jsonOf({ answer: 42 }),
          output: { kind: 'conforms' },
        }),
      ),
    )
    expect(text).toBe(
      `done mcp__docs search\n${PEER_TEXT_BEGIN}\nFound one.\nstructured content: {"answer":42}\n${PEER_TEXT_END}`,
    )
  })

  it('complete with structured content and no text: the structured content is the text', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: [],
          structured: jsonOf({ answer: 42 }),
          output: { kind: 'no-schema' },
        }),
      ),
    )
    expect(text).toContain(
      `${PEER_TEXT_BEGIN}\nstructured content: {"answer":42}\n${PEER_TEXT_END}`,
    )
  })

  it('complete with nothing: says so, outside the marks', () => {
    const text = textOf(
      came(sent({ kind: 'complete', content: [], output: { kind: 'no-schema' } })),
    )
    expect(text).toBe('done mcp__docs search\nThe endpoint returned no content.')
  })

  it('complete, the structured content breaks the declared output schema: the result says so', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([jsonOf({ type: 'text', text: 'x' })]),
          structured: jsonOf({ answer: 'no' }),
          output: { kind: 'violates', reason: 'answer must be a number' },
        }),
      ),
    )
    expect(text).toContain(
      `${PEER_TEXT_END}\nThe structured content does not match the output schema the endpoint declared: answer must be a number`,
    )
  })

  it('an answer larger than one result carries is cut, says so, and still fits as JSON', () => {
    const long = `${'字"\n'.repeat(4000)}tail`
    const settlement = came(
      sent({
        kind: 'complete',
        content: toContentBlocks([jsonOf({ type: 'text', text: long })]),
        output: { kind: 'no-schema' },
      }),
      8192,
    )
    const text = textOf(settlement)
    expect(Buffer.byteLength(JSON.stringify(text))).toBeLessThanOrEqual(8192)
    expect(Buffer.byteLength(JSON.stringify(text))).toBeGreaterThan(8192 - 2048 - 16)
    expect(text).not.toContain('tail')
    expect(text).toMatch(
      /\[external data ends\]\nThe result is cut here: the endpoint returned about \d+ bytes/u,
    )
    expect(text.startsWith(`done mcp__docs search\n${PEER_TEXT_BEGIN}\n字"\n`)).toBe(true)
  })

  it('content that is not text is named, not dropped silently', () => {
    const text = textOf(
      came(
        sent({
          kind: 'complete',
          content: toContentBlocks([
            jsonOf({ type: 'image', data: 'AAAA', mimeType: 'image/png' }),
            jsonOf({ type: 'resource_link', uri: 'https://x/y', name: 'y' }),
            jsonOf({ type: 'resource', resource: { uri: 'file:///a', text: 'inside' } }),
            jsonOf({ type: 'resource', resource: { uri: 'file:///b', blob: 'AAAA' } }),
            jsonOf({ type: 'hologram' }),
          ]),
          output: { kind: 'no-schema' },
        }),
      ),
    )
    expect(text).toContain('[the endpoint returned image content of type image/png;')
    expect(text).toContain('[resource link] https://x/y y')
    expect(text).toContain('[resource file:///a]\ninside')
    expect(text).toContain('[the endpoint returned a binary resource file:///b;')
    expect(text).toContain('was not delivered: type-unknown')
  })

  it('the action reported its own error: the call failed, in the words of the endpoint', () => {
    const text = toldOf(
      came(
        sent({
          kind: 'toolError',
          content: toContentBlocks([jsonOf({ type: 'text', text: 'no such library' })]),
        }),
      ),
    )
    expect(text).toBe(
      'mcp__docs search: the endpoint reported that the action failed. Its report follows.\n' +
        `${PEER_TEXT_BEGIN}\nno such library\n${PEER_TEXT_END}`,
    )
  })

  it.each([
    [
      'a protocol error',
      { kind: 'protocolError', fault: { kind: 'peer-error', code: -32603, message: 'boom\nline' } },
      'the endpoint answered with a protocol error (code -32603): "boom line"',
    ],
    [
      'an unknown result type',
      { kind: 'protocolError', fault: { kind: 'result-type-unknown', resultType: 'future' } },
      'the endpoint answered with a result of a type this version does not know ("future")',
    ],
    [
      'a malformed result',
      { kind: 'protocolError', fault: { kind: 'result-malformed' } },
      'the endpoint answered with a result that could not be read',
    ],
    [
      'a malformed error',
      { kind: 'protocolError', fault: { kind: 'error-malformed' } },
      'the endpoint answered with an error that could not be read',
    ],
    [
      'a broken stream',
      { kind: 'unknown', cause: 'stream-broken' },
      'the connection broke before an answer arrived',
    ],
    [
      'an abandoned wait',
      { kind: 'unknown', cause: 'abandoned' },
      'the wait for an answer was given up',
    ],
    [
      'a request for input',
      { kind: 'inputRequired', issuedAt: generationOf(1) },
      'the endpoint asked a person for more input, which this version does not support',
    ],
  ] as const)('%s: sent, effect not known, not sent again', (_, outcome, text) => {
    const settlement = came(sent(outcome))
    expect(settlement.effect).toBe('unknown')
    expect(toldOf(settlement)).toBe(
      `mcp__docs search: whether the action took effect (it was sent, and ${text}) is not known. Nothing here can tell, and sending it again may do it twice.`,
    )
  })

  it('tells the caller a cut programmable action can be called in Code within the program byte limit', () => {
    const long = `${'字"\n'.repeat(4000)}tail`
    const cutInput = sent({
      kind: 'complete',
      content: toContentBlocks([jsonOf({ type: 'text', text: long })]),
      output: { kind: 'no-schema' },
    })
    const settlement = settle('mcp__docs', 'search', cutInput, 8192, undefined, true)
    expect(textOf(settlement)).toContain(
      'call this programmable action in Code (see Tools inspect) to process its return within the program byte limit',
    )
    const plain = settle('mcp__docs', 'search', cutInput, 8192)
    expect(textOf(plain)).toMatch(/Ask the action for less at a time\.$/u)
    const programDecl = {
      kind: 'json',
      contract: describedAdoption({ owner: 'bridge-tests', name: 'program-data', revision: '1' }),
      schema: { id: 'bridge-tests/out', revision: '1', digest: 'sha256:out' },
      definition: {
        schema: jsonOf({ type: 'object' }),
        vocabulary: describedAdoption({ owner: 'bridge-tests', name: 'schema', revision: '1' }),
        descriptions: [],
      },
      maxBytes: 1024,
      external: true,
    } as const
    const withProg = settle('mcp__docs', 'search', cutInput, 8192, programDecl)
    expect(saidIn(withProg, 'toModel')).toContain('call this programmable action in Code')
    expect(saidIn(withProg, 'toHuman')).toContain('The result is cut here')
  })

  it('a task: sent, effect not known, and the task is to be cancelled', () => {
    const settlement = came(
      sent({ kind: 'task', taskId: taskIdOf('task-9'), issuedAt: generationOf(3) }),
    )
    expect(settlement).toMatchObject({
      effect: 'unknown',
      cancelTask: { taskId: 'task-9', issuedAt: 3 },
    })
    expect(toldOf(settlement)).toMatch(/long-running task.*not known/u)
  })
})

// MC-26: a program is given content that passed the output check, or the items in order; never an unchecked structure.
describe('what a call gives a program', () => {
  const program = {
    kind: 'json',
    contract: describedAdoption({ owner: 'bridge-tests', name: 'program-data', revision: '1' }),
    schema: { id: 'bridge-tests/out', revision: '1', digest: 'sha256:out' },
    definition: {
      schema: jsonOf({ type: 'object' }),
      vocabulary: describedAdoption({ owner: 'bridge-tests', name: 'schema', revision: '1' }),
      descriptions: [],
    },
    maxBytes: 1024,
    external: true,
  } as const
  const given = (outcome: CallOutcome) => {
    const settlement = settle('mcp__docs', 'search', sent(outcome), 65_536, program)
    if (settlement.effect !== 'happened') throw new Error(`no result: ${toldOf(settlement)}`)
    return settlement.result.data
  }
  const text = toContentBlocks([jsonOf({ type: 'text', text: 'x' })])
  const valued = (value: unknown) => ({
    kind: 'json',
    contract: program.contract,
    schema: program.schema,
    value: jsonOf(value),
  })

  it('the structured content, when it conforms to the declared output schema', () => {
    const structured = jsonOf({ answer: 42 })
    expect(
      given({ kind: 'complete', content: text, structured, output: { kind: 'conforms' } }),
    ).toEqual(valued({ answer: 42 }))
  })

  it('nothing, when the structured content breaks the declared output schema or is missing', () => {
    const output = { kind: 'violates', reason: 'answer must be a number' } as const
    const structured = jsonOf({ answer: 'no' })
    expect(given({ kind: 'complete', content: text, structured, output })).toEqual({ kind: 'none' })
    expect(given({ kind: 'complete', content: text, output })).toEqual({ kind: 'none' })
    expect(given({ kind: 'complete', content: text, output: { kind: 'conforms' } })).toEqual({
      kind: 'none',
    })
  })

  it('the content items in order, when the action declares no output schema', () => {
    const content = toContentBlocks([
      jsonOf({ type: 'text', text: 'first' }),
      jsonOf({ type: 'image', data: 'aGk=', mimeType: 'image/png' }),
      jsonOf({ type: 'resource_link', uri: 'file:///a.txt', name: 'a.txt' }),
      jsonOf({ type: 'resource', resource: { uri: 'file:///b.txt', text: 'held' } }),
      jsonOf({ type: 'resource', resource: { uri: 'file:///c.bin', blob: 'aGk=' } }),
      jsonOf({ type: 'hologram' }),
      jsonOf({ type: 'text', text: 'last' }),
    ])
    expect(given({ kind: 'complete', content, output: { kind: 'no-schema' } })).toEqual(
      valued([
        { type: 'text', text: 'first' },
        { type: 'image', mediaType: 'image/png' },
        { type: 'resource_link', uri: 'file:///a.txt', name: 'a.txt' },
        { type: 'resource', uri: 'file:///b.txt', text: 'held' },
        { type: 'resource', uri: 'file:///c.bin' },
        { type: 'undelivered', reason: 'type-unknown' },
        { type: 'text', text: 'last' },
      ]),
    )
  })

  it('nothing, when the action reported its own error', () => {
    expect(() =>
      given({ kind: 'toolError', content: text, structured: jsonOf({ answer: 1 }) }),
    ).toThrow('the endpoint reported that the action failed')
  })

  it('nothing, when no program made the call', () => {
    const settlement = came(
      sent({
        kind: 'complete',
        content: text,
        structured: jsonOf({ answer: 42 }),
        output: { kind: 'conforms' },
      }),
    )
    expect(settlement).toMatchObject({ effect: 'happened', result: { data: { kind: 'none' } } })
  })
})
