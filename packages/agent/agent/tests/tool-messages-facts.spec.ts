import type { Action, AgentExecutionId } from '@omne-harness/agent-contract'
import type { ToolTerminal } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import {
  answeredCandidate,
  deniedCandidate,
  factsOf,
  placeholderCandidate,
  toolResultCandidate,
} from '../src/tool-messages.ts'

const execution = 'exec_1' as AgentExecutionId
const actionWith = (judgment: object) =>
  ({ id: 'act_1', original: { callId: 'call_1' }, judgment }) as unknown as Action
const action = actionWith({ kind: 'allowed' })
const marker = (message: { blocks: readonly unknown[] }) =>
  message.blocks[0] as Readonly<{
    outcome?: string
    readOnly?: true
    brief?: string
    resultView?: 'auto'
  }>
const ended = (terminal: ToolTerminal, refused?: boolean) =>
  marker(
    toolResultCandidate(execution, action, {
      content: [],
      terminal,
      ...(refused === undefined ? {} : { refused }),
    }),
  ).outcome

describe('what the message of a call keeps of how it ended', () => {
  it('names each ending that is not a completion, and leaves a completion unnamed', () => {
    const terminal = (kind: string) => ({ kind }) as unknown as ToolTerminal
    expect(ended(terminal('completed'))).toBeUndefined()
    expect(ended(terminal('completed'), true)).toBe('failed')
    for (const kind of ['failed', 'unavailable', 'no-response'])
      expect(ended(terminal(kind))).toBe('failed')
    expect(ended(terminal('interrupted'))).toBe('stopped')
  })

  it('names the calls that did not run, and the ones still running', () => {
    for (const category of ['rule', 'beside', null] as const)
      expect(marker(deniedCandidate(execution, action, { category, words: null })).outcome).toBe(
        'denied',
      )
    expect(marker(answeredCandidate(execution, action, 'no such command')).outcome).toBe('failed')
    const launched: Parameters<typeof placeholderCandidate>[2] = {
      source: { kind: 'launched', by: 'request' },
      label: { intent: null, tool: 'Shell', command: null, preview: '' },
    }
    expect(marker(placeholderCandidate(execution, action, launched)).outcome).toBe('background')
  })

  it('tells that a call only read where the release marked it so', () => {
    const value = { data: { kind: 'none' } } as unknown as Parameters<typeof factsOf>[0]
    const readOnly = (verdict: object | null) => {
      const facts = factsOf(value, verdict as Parameters<typeof factsOf>[1])
      const given = { content: [], terminal: { kind: 'completed' }, ...facts } as const
      return marker(toolResultCandidate(execution, action, given)).readOnly
    }
    expect(readOnly({ kind: 'allowed', concurrent: true })).toBe(true)
    expect(readOnly({ kind: 'allowed', concurrent: false })).toBeUndefined()
    expect(readOnly({ kind: 'denied' })).toBeUndefined()
    expect(readOnly(null)).toBeUndefined()
  })

  it('keeps what the tool said the call came to beside the text, never in it', () => {
    const value = { data: { kind: 'none' }, brief: '12 条都过' } as unknown as Parameters<
      typeof factsOf
    >[0]
    const given = { content: [], terminal: { kind: 'completed' } } as const
    const message = toolResultCandidate(execution, action, { ...given, ...factsOf(value) })
    expect(marker(message).brief).toBe('12 条都过')
    expect(message.blocks.slice(1)).toEqual(
      toolResultCandidate(execution, action, given).blocks.slice(1),
    )
  })

  it('keeps that the tool wants its result shown as a view, for a call that completed alone', () => {
    const value = { data: { kind: 'none' }, resultView: 'auto' } as unknown as Parameters<
      typeof factsOf
    >[0]
    const view = (terminal: string, refused = false) =>
      marker(
        toolResultCandidate(execution, action, {
          content: [],
          terminal: { kind: terminal } as unknown as ToolTerminal,
          ...factsOf(value),
          ...(refused && { refused }),
        }),
      ).resultView
    expect(view('completed')).toBe('auto')
    expect([view('completed', true), view('failed'), view('interrupted')]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('takes from a result its group and that the tool could not do what it was asked', () => {
    const value = (data: object, ephemeralGroup?: string) =>
      ({ data, ephemeralGroup }) as unknown as Parameters<typeof factsOf>[0]
    expect(factsOf(value({ kind: 'none' }))).toEqual({})
    expect(factsOf(value({ kind: 'json', value: null }, 'g'))).toEqual({ group: 'g' })
    const failure = { kind: 'invalid', effect: 'none', message: 'conflict' }
    expect(factsOf(value({ kind: 'none', failure }))).toEqual({ refused: true })
    const tooLarge = { kind: 'limit', effect: 'unknown', message: 'done exit=0' }
    expect(factsOf(value({ kind: 'none', failure: tooLarge }))).toEqual({})
  })
})
