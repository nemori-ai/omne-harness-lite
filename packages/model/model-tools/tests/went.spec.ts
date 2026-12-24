import type { DispatchRecord } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { wentOf } from '../src/went.ts'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 22) + seconds * 1000).toISOString()
const known = (lexeme: string) => ({
  cost: [{ state: 'known', lexeme, unit: 'openrouter-credit', source: 'billable' }],
})
const unknown = { cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }] }
const failed = (cause: string, diagnostic: string) => ({
  kind: 'failed',
  fault: { cause, diagnostic, upstreamStatus: null },
})
const COMPLETED = { kind: 'completed', reason: 'stop' }
const JOB = { id: 'batch-1', poll: 'https://gateway/batch-1', result: null, cancel: null }

function dispatch(from: number, to: number, over: object = {}): DispatchRecord {
  return {
    instants: { sent: at(from), ended: at(to) },
    terminal: COMPLETED,
    account: known('0.0012'),
    ...over,
  } as unknown as DispatchRecord
}
const batch = (from: number, to: number, over: object = {}) =>
  dispatch(from, to, { batch: true, job: JOB, account: known('0.0006'), ...over })

const ofDecide = (records: readonly DispatchRecord[]) => wentOf(records, 'decide')

describe('what a finished question says of the way it went', () => {
  it('a chat says what it read of a kept opening and what it left, and what is not reported as that', () => {
    const counted = (name: string, lexeme: string | null) =>
      lexeme === null
        ? { name, state: 'unknown', unit: 'token' }
        : { name, state: 'known', lexeme, unit: 'token' }
    const said = (...usage: readonly object[]) =>
      wentOf([dispatch(0, 5, { account: { ...known('0.0012'), usage } })], 'chat')
    expect(said(counted('cache-read', '1536'), counted('cache-write', '0'))).toBe(
      'It went as a normal request and took 5 s; cost: 0.0012 openrouter-credit; cache read: 1536 tokens, written: 0 tokens.',
    )
    expect(said(counted('cache-read', '0'), counted('cache-write', null))).toContain(
      'cache read: 0 tokens, written: not reported.',
    )
    expect(said()).toContain('cache read: not reported, written: not reported.')
    expect(wentOf([dispatch(0, 5, { account: null })], 'chat')).toContain(
      'cache read: not reported',
    )
  })

  it('one way: which it was, how long it took and what it cost', () => {
    expect(ofDecide([dispatch(0, 38)])).toBe(
      'It went as a normal request and took 38 s; cost: 0.0012 openrouter-credit.',
    )
    expect(ofDecide([batch(0, 252)])).toBe(
      'It went through the batch interface and took 4 min 12 s; cost: 0.0006 openrouter-credit.',
    )
  })

  it.each([
    [
      'its time passed',
      { terminal: failed('upstream-unavailable', 'job-deadline'), account: null },
      'nothing came in the time the tenant allows. It may still be charged; what it costs is not known yet.',
    ],
    [
      'it was refused at once',
      {
        terminal: failed('input-rejected', 'http-400: no batch variant'),
        job: undefined,
        account: null,
      },
      'http-400: no batch variant. It was not accepted, so nothing is charged for it.',
    ],
    [
      'it was taken and refused only when it ran',
      { terminal: failed('input-rejected', 'not in a batch'), account: null },
      'not in a batch. It may still be charged; what it costs is not known yet.',
    ],
    [
      'its submission had no answer',
      { terminal: failed('runtime-lost', 'sending-unknown'), job: undefined, account: null },
      'whether it arrived is not known. It may still be charged; what it costs is not known yet.',
    ],
    [
      'it failed and its cost is known',
      { terminal: failed('output-unavailable', 'batch-expired') },
      'batch-expired. It cost 0.0006 openrouter-credit.',
    ],
  ])('both ways, when %s', (_when, over, said) => {
    expect(ofDecide([batch(0, 600, over), dispatch(600, 640)])).toBe(
      `The batch interface gave no answer: ${said} The question then went as a normal request and took 40 s; cost: 0.0012 openrouter-credit.`,
    )
  })

  it('counts normal requests sent more than once, from the first to the last', () => {
    const lost = dispatch(0, 10, { terminal: failed('upstream-unavailable', 'http-503') })
    expect(ofDecide([lost, dispatch(12, 30)])).toBe(
      'It went as a normal request, sent 2 times, and took 30 s; cost: 0.0012 openrouter-credit.',
    )
  })

  it('says a cost that is not known, or known only by list price, as that; and no time it cannot tell', () => {
    expect(ofDecide([dispatch(0, 5, { account: unknown })])).toContain('cost: not known yet.')
    const listed = { cost: [{ state: 'provisional', lexeme: '0.01', unit: 'usd' }] }
    expect(ofDecide([dispatch(0, 5, { account: listed })])).toContain(
      'cost: 0.01 usd by list price.',
    )
    for (const untimed of [dispatch(0, 5, { instants: undefined }), dispatch(5, 0)])
      expect(ofDecide([untimed])).toBe(
        'It went as a normal request; cost: 0.0012 openrouter-credit.',
      )
  })

  it('leaves out what Model sent to keep a cache warm, and says nothing of a call never sent', () => {
    expect(ofDecide([dispatch(0, 38), dispatch(90, 95, { keepAlive: true })])).toContain(
      'took 38 s',
    )
    expect(ofDecide([])).toBeNull()
  })
})
