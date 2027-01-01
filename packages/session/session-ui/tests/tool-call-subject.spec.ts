import { describe, expect, it } from 'vitest'
import {
  toolCallDrawing,
  toolCallState,
  toolCallWhy,
  toolResultText,
  type Part,
} from '../src/model/conversation.ts'

type Call = Extract<Part, { kind: 'tool-call' }>

const call = (more: Partial<Call> = {}): Call => ({
  kind: 'tool-call',
  key: 'k',
  callId: 'c',
  name: 'Web',
  arguments: null,
  raw: null,
  state: 'complete',
  result: null,
  ended: false,
  ...more,
})
const words = (key: string, text: string): Part => ({ kind: 'text', key, text })
const picture: Part = { kind: 'media', key: 'm', media: 'image', detail: '', source: null }

describe('what a drawing of a tool call is told of the call', () => {
  it('a call with no result is working while its run goes, and has no result once the run ended', () => {
    expect(toolCallState(call())).toBe('working')
    expect(toolCallState(call({ ended: true }))).toBe('no-result')
  })

  it('a call with a result is completed, whether or not the run ended', () => {
    expect(toolCallState(call({ result: { parts: [], outcome: 'returned' } }))).toBe('completed')
    expect(toolCallState(call({ result: { parts: [], outcome: 'returned' }, ended: true }))).toBe(
      'completed',
    )
  })

  it('a call with no result tells why it has none when that is known: refused, cancelled, or its run ended', () => {
    const without = (outcome: 'denied' | 'cancelled' | 'ended') =>
      call({ result: { parts: [], outcome } })
    for (const outcome of ['denied', 'cancelled', 'ended'] as const) {
      expect(toolCallState(without(outcome))).toBe('no-result')
      expect(toolCallWhy(without(outcome))).toBe(outcome)
    }
    expect(toolCallWhy(call({ ended: true }))).toBeNull()
    expect(toolCallWhy(call({ result: { parts: [], outcome: 'returned' } }))).toBeNull()
    expect(toolCallWhy(call())).toBeNull()
  })

  it('a call the tool answered failed is failed, and its result is the reason', () => {
    const failed = call({ result: { parts: [words('a', 'invalid reason=x')], outcome: 'failed' } })
    expect(toolCallState(failed)).toBe('failed')
    expect(toolResultText(failed)).toBe('invalid reason=x')
  })

  it('has what the result holds for its drawing once nothing more may come of the call, and null till then', () => {
    const forDrawing = [{ block: 'omne.x', text: '{}' }]
    const over = (outcome: 'returned' | 'failed' | 'cancelled' | 'ended' | 'withdrawn') =>
      call({ result: { parts: [words('a', '一')], outcome, forDrawing } })
    for (const outcome of ['returned', 'failed', 'cancelled', 'ended', 'withdrawn'] as const)
      expect(toolCallDrawing(over(outcome))).toEqual(forDrawing)
    expect(toolCallDrawing(call({ result: { parts: [], outcome: 'returned' } }))).toEqual([])
    type Ending = 'denied' | 'failed' | 'cancelled' | 'ended' | 'withdrawn' | 'kept'
    const without = (outcome: Ending) => toolCallDrawing(call({ result: { parts: [], outcome } }))
    expect([without('denied'), without('failed')]).toEqual([[], []])
    // The turn was over before the tool answered, however it ended: the history keeps nothing of it, its tool may.
    for (const outcome of ['cancelled', 'ended', 'withdrawn', 'kept'] as const)
      expect(without(outcome)).toBeNull()
    expect(toolCallDrawing(call({ ended: true }))).toBeNull()
    expect(toolCallDrawing(call())).toBeNull()
    const behind = call({ result: { parts: [], outcome: 'background' } })
    expect(toolCallDrawing(behind)).toBeNull()
    expect(toolCallDrawing({ ...behind, ended: true })).toBeNull()
    expect(toolCallDrawing({ ...behind, told: true })).toEqual([])
  })

  it('the result is its words, one under another; what is not words is left out', () => {
    expect(toolResultText(call())).toBeNull()
    expect(
      toolResultText(
        call({
          result: { parts: [words('a', '一'), picture, words('b', '二')], outcome: 'returned' },
        }),
      ),
    ).toBe('一\n二')
    expect(toolResultText(call({ result: { parts: [picture], outcome: 'returned' } }))).toBe('')
  })
})
