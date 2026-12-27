import { Context } from '@deepseek-ai/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  SESSION_RECENT_TOOL_CALLS_BLOCK,
  recentToolCallsBindings,
  recentToolCallsDescriptor,
  recentToolCallsIn,
  recentToolCallsModelBinding,
  recentToolCallsOf,
  recentToolCallsSchema,
  recentToolCallsSessionBlock,
} from '../../../src/rows/session-ad03/recent-tool-calls-block.ts'

const access = memoryAccess('recent-calls')
const JSON_LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 16_384,
  maxNumberLength: 32,
}

function jsonOf(value: unknown) {
  const parsed = readJsonText(JSON.stringify(value), JSON_LIMITS)
  if (parsed.kind !== 'ok') throw new Error('jsonOf')
  return parsed.value
}

function assistantCall(id: string, name: string, args: unknown) {
  return {
    kind: 'message.assistant',
    payload: {
      message: {
        role: 'assistant',
        blocks: [{ kind: 'tool_call', callId: id, name, arguments: args }],
      },
    },
  }
}

function toolResult(id: string, text = 'done') {
  return {
    kind: 'message.tool',
    payload: {
      message: {
        role: 'tool',
        blocks: [
          { kind: 'tool_result', callId: id },
          { kind: 'text', text },
        ],
      },
    },
  }
}

describe('recentToolCallsIn and recentToolCallsOf', () => {
  it('declares the model-only supplied block descriptor, schema, and adoption', () => {
    expect(recentToolCallsDescriptor).toMatchObject({
      key: 'session.recent-tool-calls',
      kind: 'supplied',
      consumers: ['model'],
      required: true,
      disclosure: 'plain',
      carriesPrevious: false,
      volatility: 'stable',
      recovery: 'persisted',
    })
    expect(recentToolCallsBindings).toEqual([recentToolCallsModelBinding])
    expect(recentToolCallsModelBinding.need).toMatchObject({
      name: 'session.recent-tool-calls-for-model',
      consumer: 'model',
      necessity: 'required',
    })
    expect(SESSION_RECENT_TOOL_CALLS_BLOCK).toMatchObject({
      owner: '@omne-harness/harness-server',
      name: 'session.recent-tool-calls-block',
      revision: '1',
    })
    expect(SESSION_RECENT_TOOL_CALLS_BLOCK.digest.length).toBeGreaterThan(16)
    expect(
      recentToolCallsSchema.safeParse({ calls: [{ id: 'call_12', tool: 'Shell', target: null }] })
        .success,
    ).toBe(true)
    expect(
      recentToolCallsSchema.safeParse({ calls: [{ id: '', tool: 'Shell', target: null }] }).success,
    ).toBe(false)
    expect(recentToolCallsSchema.safeParse({ extra: 1 }).success).toBe(false)
  })

  it('pairs answered tool calls in order, caps at 12, handles tagged args and edits paths, and trims targets to 60 characters', () => {
    const taggedArgs = jsonOf({
      command: 'patch',
      params: { edits: [{ path: 'src/app.ts', new_text: 'ok' }] },
    })
    const entries = [
      assistantCall('call_patch', 'Files', taggedArgs),
      toolResult('call_patch'),
      assistantCall('call_url', 'Web', {
        command: 'fetch',
        params: { url: '  https://example.com/a   b  ' },
      }),
      toolResult('call_url'),
      assistantCall('call_query', 'Web', {
        command: 'search',
        params: { query: '   ' },
      }),
      toolResult('call_query'),
      assistantCall('call_bare', 'Goal', 'not-an-object'),
      toolResult('call_bare'),
      toolResult('call_orphan'),
      { kind: 'message.assistant', payload: {} },
      ...Array.from({ length: 12 }, (_, index) => [
        assistantCall(`call_${String(index)}`, 'Shell', {
          command: 'execute',
          params: { script: `echo   run-${String(index)}   ${'x'.repeat(60)}` },
        }),
        toolResult(`call_${String(index)}`),
      ]).flat(),
      assistantCall('call_unanswered', 'Files', {
        command: 'write',
        params: { path: 'draft.txt' },
      }),
    ]
    const calls = recentToolCallsIn(entries)
    expect(calls).toHaveLength(12)
    expect(calls[0]?.id).toBe('call_0')
    expect(calls[11]?.id).toBe('call_11')
    expect(calls[11]?.tool).toBe('Shell execute')
    expect(calls[11]?.target?.endsWith('…')).toBe(true)
    expect(Array.from(calls[11]?.target ?? '').length).toBe(61)

    const four = recentToolCallsIn(entries.slice(0, 8))
    expect(four).toEqual([
      { id: 'call_patch', tool: 'Files patch', target: 'src/app.ts' },
      { id: 'call_url', tool: 'Web fetch', target: 'https://example.com/a b' },
      { id: 'call_query', tool: 'Web search', target: null },
      { id: 'call_bare', tool: 'Goal', target: null },
    ])

    const exact60 = 'a'.repeat(60)
    expect(
      recentToolCallsIn([assistantCall('c60', 'Files', { path: exact60 }), toolResult('c60')]),
    ).toEqual([{ id: 'c60', tool: 'Files', target: exact60 }])
  })

  it('goes no further back than where the current session began, and asks no page beyond it', async () => {
    const page = (...entries: readonly { kind: string; payload: unknown }[]) => ({
      ok: {
        entries: entries.map(({ kind, payload }) => ({ kind, payload: jsonOf(payload) })),
        exhausted: false,
        next: 'cur',
      },
    })
    const call = (id: string) => assistantCall(id, 'Files', { path: `${id}.ts` })
    const opened = { kind: 'session.opened', payload: { ordinal: 2 } }
    const asked: (readonly string[])[] = []
    const ctx = new Context()
    ctx.provide(sessionKey)
    ctx[sessionKey] = {
      history: {
        begin: async ({ kinds }: { kinds: readonly string[] }) => (
          asked.push(kinds),
          page(toolResult('late'), toolResult('new'), call('new'))
        ),
        next: async () => (
          asked.push([]),
          page(opened, toolResult('old'), call('old'), call('late'))
        ),
      },
    } as never
    expect(await recentToolCallsOf(ctx, access)).toEqual({
      calls: [{ id: 'new', tool: 'Files', target: 'new.ts' }],
    })
    expect(asked).toEqual([['message.assistant', 'message.tool', 'session.opened'], []])
  })

  it('reads two backward pages in chronological order, further while a result read has its call further back, stops at 12 on page 1, and answers undefined on failure', async () => {
    const emptyCtx = new Context()
    expect(await recentToolCallsOf(emptyCtx, access)).toBeUndefined()

    const failingCtx = new Context()
    failingCtx.provide(sessionKey)
    failingCtx[sessionKey] = {
      history: {
        begin: async () => ({
          failure: { kind: 'unavailable', owner: 'session', diagnostic: 'down' },
        }),
      },
    } as never
    expect(await recentToolCallsOf(failingCtx, access)).toBeUndefined()

    const wrap = (entry: { kind: string; payload: unknown }) => ({
      kind: entry.kind,
      payload: jsonOf(entry.payload),
    })
    const pagedCtx = new Context()
    pagedCtx.provide(sessionKey)
    pagedCtx[sessionKey] = {
      history: {
        begin: async () => ({
          ok: {
            entries: [
              wrap(toolResult('c2')),
              wrap(assistantCall('c2', 'Files', { command: 'read', params: { path: 'b.ts' } })),
            ],
            exhausted: false,
            next: 'cur-1',
          },
        }),
        next: async () => ({
          ok: {
            entries: [
              wrap(toolResult('c1')),
              wrap(assistantCall('c1', 'Files', { command: 'read', params: { path: 'a.ts' } })),
            ],
            exhausted: true,
            next: null,
          },
        }),
      },
    } as never
    expect(await recentToolCallsOf(pagedCtx, access)).toEqual({
      calls: [
        { id: 'c1', tool: 'Files read', target: 'a.ts' },
        { id: 'c2', tool: 'Files read', target: 'b.ts' },
      ],
    })

    let nextCalled = 0
    const fullFirstCtx = new Context()
    fullFirstCtx.provide(sessionKey)
    fullFirstCtx[sessionKey] = {
      history: {
        begin: async () => ({
          ok: {
            entries: Array.from({ length: 12 }, (_, i) => [
              wrap(toolResult(`f${String(11 - i)}`)),
              wrap(assistantCall(`f${String(11 - i)}`, 'Files', { path: `p${String(11 - i)}` })),
            ]).flat(),
            exhausted: false,
            next: 'cur-unused',
          },
        }),
        next: async () => {
          nextCalled += 1
          return { ok: { entries: [], exhausted: true, next: null } }
        },
      },
    } as never
    const fullFirst = await recentToolCallsOf(fullFirstCtx, access)
    expect(fullFirst?.calls).toHaveLength(12)
    expect(nextCalled).toBe(0)

    const asking = {
      kind: 'message.assistant',
      payload: {
        message: {
          role: 'assistant',
          blocks: ['d0', 'd1', 'd2'].map(id => ({
            kind: 'tool_call',
            callId: id,
            name: 'Shell',
            arguments: { command: 'execute', params: { script: id } },
          })),
        },
      },
    }
    const pages: Readonly<Record<string, unknown>> = {
      'cur-1': { entries: [wrap(toolResult('d0'))], exhausted: false, next: 'cur-2' },
      'cur-2': { entries: [wrap(asking)], exhausted: false, next: 'cur-3' },
    }
    const farCtx = new Context()
    farCtx.provide(sessionKey)
    farCtx[sessionKey] = {
      history: {
        begin: async () => ({
          ok: {
            entries: [wrap(toolResult('d2')), wrap(toolResult('d1'))],
            exhausted: false,
            next: 'cur-1',
          },
        }),
        next: async ({ cursor }: { cursor: string }) => ({ ok: pages[cursor] }),
      },
    } as never
    expect(await recentToolCallsOf(farCtx, access)).toEqual({
      calls: ['d0', 'd1', 'd2'].map(id => ({ id, tool: 'Shell execute', target: id })),
    })

    const failSecondCtx = new Context()
    failSecondCtx.provide(sessionKey)
    failSecondCtx[sessionKey] = {
      history: {
        begin: async () => ({ ok: { entries: [], exhausted: false, next: 'cur-1' } }),
        next: async () => ({
          failure: { kind: 'unavailable', owner: 'session', diagnostic: 'down' },
        }),
      },
    } as never
    expect(await recentToolCallsOf(failSecondCtx, access)).toBeUndefined()

    const block = recentToolCallsSessionBlock(emptyCtx)
    expect(block.born.key).toBe('session.recent-tool-calls')
    expect(await block.read(access)).toBeUndefined()
  })
})
