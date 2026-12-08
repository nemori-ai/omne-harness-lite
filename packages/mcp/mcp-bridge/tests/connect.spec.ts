import { describe, expect, it } from 'vitest'
import { toContentBlocks, type InvokeResult } from '@omne-harness/mcp-contract'
import { createMemoryContinuationRecords, jsonOf } from '@omne-harness/mcp-contract/testing'
import type { ToolDecision } from '@omne-harness/tool-contract'
import {
  defineToolWaitContract,
  describedAdoption,
  isToolSourceSuspension,
  type ToolSourceCall,
  type ToolSourceSuspension,
  type ToolValueSchema,
} from '@omne-harness/tool-contract/provider'
import { decodeKept } from '../src/continuation.ts'
import type { McpPersonAsk, PersonQuestion } from '../src/index.ts'
import { action } from './support.ts'
import { alice, home, world, type Principal } from './world.ts'

function schema(id: string): ToolValueSchema<unknown> {
  return {
    identity: { id, revision: '1', digest: `sha256:${id}` },
    ref: { id: id as never, load: () => Promise.reject(new Error('no schema is loaded')) },
    maxBytes: 4096,
  }
}

const defined = defineToolWaitContract({
  kind: 'ask',
  adoption: describedAdoption({ owner: 'test', name: 'person', revision: '1' }),
  request: schema('person-request'),
  response: schema('person-response'),
  expiry: 'forbidden',
})
if ('failure' in defined) throw new Error('the wait contract of the test is not lawful')
const contract = defined.ok

const asked: PersonQuestion[][] = []
// A person whose answer is a choice by id, the way the human intervention card gives one back.
const person: McpPersonAsk = {
  contract,
  request(questions) {
    asked.push([...questions])
    return jsonOf({ questions: questions.map(question => question.id) })
  },
  reply(decision) {
    if (decision.kind !== 'answer')
      return { kind: decision.kind === 'declined' ? 'declined' : 'no-answer' }
    const value = decision.value as Record<string, string>
    return {
      kind: 'answered',
      answers: new Map(
        Object.entries(value).map(([id, choice]) => [id, { kind: 'choice', id: choice }]),
      ),
    }
  },
}

const notConnected: InvokeResult = {
  kind: 'not-sent',
  reason: { kind: 'authorization-required', discovery: { challenge: 'Bearer' } as never },
}
const sentDone: InvokeResult = {
  kind: 'sent',
  outcome: {
    kind: 'complete',
    content: toContentBlocks([jsonOf({ type: 'text', text: 'Sent.' })]),
    output: { kind: 'no-schema' },
  },
}

function arranged(asking = true) {
  asked.length = 0
  const records = createMemoryContinuationRecords()
  const w = world(
    50,
    asking
      ? { person, continuations: () => records, maxInputRounds: 3, followTasks: false }
      : undefined,
  )
  w.adopt(home, 'gmail')
  w.offers('gmail', [action('send_message', { inputSchema: { type: 'object' } })])
  return w
}

async function callIn(w: ReturnType<typeof world>): Promise<ToolSourceCall<Principal>> {
  await w.source.list(alice)
  const definition = w.source.select(alice, 'mcp__gmail')?.definition
  const declared = definition?.kind === 'commands' ? definition.commands[0] : undefined
  if (declared === undefined) throw new Error('send_message is not selected')
  return {
    ...alice,
    name: 'mcp__gmail',
    command: declared.name,
    declared,
    arguments: jsonOf({ to: 'supplier@example.com' }),
    invocation: 'call-1',
    program: false,
    signal: new AbortController().signal,
  }
}

const resumeOf = (
  call: ToolSourceCall<Principal>,
  suspension: ToolSourceSuspension,
  response: ToolDecision<unknown>,
) => {
  const { arguments: _arguments, ...facts } = call
  return { ...facts, checkpoint: suspension.state, response }
}

async function suspended(w: ReturnType<typeof world>) {
  w.answers(() => notConnected)
  const call = await callIn(w)
  const answer = await w.source.execute(call)
  if (!isToolSourceSuspension(answer))
    throw new Error(`the call did not suspend: ${JSON.stringify(answer)}`)
  return { call, suspension: answer }
}

describe('a call to an endpoint that is not connected asks a person to connect it (M2)', () => {
  it('suspends on the person with one card that says where to connect, and keeps the call to send it later', async () => {
    const w = arranged()
    const { suspension } = await suspended(w)
    expect(suspension.wait).toMatchObject({ kind: 'ask', key: 'input', contract })
    expect(asked).toEqual([
      [
        {
          id: 'connect',
          title: '要先连上 gmail',
          description:
            'agent 要用 gmail 的 send_message，这个接入点还没有连上。到「资产 → MCP → gmail」点「连接」（连过又失效的是「重新连接」），在浏览器里登录并同意；用密钥的接入点就在那里填凭据。连好之后选「已连好」，这次调用会接着发出。不连就跳过，这次调用不发出。',
          choices: [{ id: 'connected', label: '已连好' }],
        },
      ],
    ])
    expect(decodeKept(suspension.state)).toMatchObject({
      on: 'connect',
      ref: { name: 'gmail' },
      action: 'send_message',
      round: 1,
    })
    expect(w.invoked).toHaveLength(1)
  })

  it('the card carries no authorization address', async () => {
    const w = arranged()
    await suspended(w)
    const text = JSON.stringify(asked)
    expect(text).not.toMatch(/https?:\/\//u)
  })

  it('once the person says it is connected, the same call goes out again with the same key and ends with what the peer answers', async () => {
    const w = arranged()
    const { call, suspension } = await suspended(w)
    w.answers(() => sentDone)
    const answer = await w.source.resume?.(
      resumeOf(call, suspension, { kind: 'answer', value: { connect: 'connected' } }),
    )
    expect(answer).toMatchObject({ content: [{ kind: 'text' }] })
    expect(w.invoked.map(each => each.request.correlationKey)).toEqual(['call-1', 'call-1'])
    expect(w.invoked[1]?.request).toMatchObject({
      action: 'send_message',
      args: jsonOf({ to: 'supplier@example.com' }),
    })
  })

  it('a person who skips the card ends the call as not started, and nothing more is sent', async () => {
    const w = arranged()
    const { call, suspension } = await suspended(w)
    await expect(
      w.source.resume?.(resumeOf(call, suspension, { kind: 'declined' })),
    ).rejects.toThrow(
      'mcp__gmail send_message did not start: the person did not connect the MCP endpoint; do not call it again until they say it is connected. Nothing was sent to the endpoint.',
    )
    expect(w.invoked).toHaveLength(1)
  })

  it('a person who says it is connected while it is not is asked again, and after three rounds the call ends', async () => {
    const w = arranged()
    const { call, suspension: first } = await suspended(w)
    let suspension = first
    for (const round of [2, 3]) {
      const next = await w.source.resume?.(
        resumeOf(call, suspension, { kind: 'answer', value: { connect: 'connected' } }),
      )
      if (next === undefined || !isToolSourceSuspension(next))
        throw new Error(`round ${String(round)} did not ask again`)
      expect(decodeKept(next.state)).toMatchObject({ on: 'connect', round })
      expect(asked.at(-1)?.[0]?.description.startsWith('gmail 还没有连上。')).toBe(true)
      suspension = next
    }
    await expect(
      w.source.resume?.(
        resumeOf(call, suspension, { kind: 'answer', value: { connect: 'connected' } }),
      ),
    ).rejects.toThrow('the MCP endpoint is still not connected after the person was asked 3 times')
    expect(w.invoked).toHaveLength(4)
  })

  it('a resume run twice sends the call once; the second answers that the effect is not known', async () => {
    const w = arranged()
    const { call, suspension } = await suspended(w)
    w.answers(() => sentDone)
    const resume = resumeOf(call, suspension, { kind: 'answer', value: { connect: 'connected' } })
    await w.source.resume?.(resume)
    await expect(w.source.resume?.(resume)).rejects.toThrow(
      'the answer of the person was already sent once before the service stopped',
    )
    expect(w.invoked).toHaveLength(2)
  })

  it('where no person can be asked, the call ends as not started and says where a person connects it', async () => {
    const w = arranged(false)
    w.answers(() => notConnected)
    await expect(w.source.execute(await callIn(w))).rejects.toThrow(
      'mcp__gmail send_message did not start: the endpoint is not connected: a person connects it on the 资产 page, tab MCP, with 连接. Nothing was sent to the endpoint.',
    )
  })
})
