import {
  decodeModelOperationId,
  type LiveFrame,
  type Termination,
} from '@omne-harness/model-contract'
import type { DurableEvidence, ProducerRef } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { liveEndHeard, liveFramesHeard } from '../src/cordis/live-reminder.ts'

const producer: ProducerRef = { kind: 'model', call: 'call-7' }
const source: DurableEvidence = {
  owner: 'tests',
  record: 'live',
  revision: '1',
  digest: 'sha256:0',
}
const operation = decodeModelOperationId('mop_1')
if (!('ok' in operation)) throw new Error('fixture: an operation id')
const command = operation.ok
const textOf = (heard: ReturnType<typeof liveEndHeard>) =>
  heard.reminder.blocks.map(block => ('text' in block ? block.text : '')).join('')

describe('what the model is told of a live call, one reminder for each frame and one for its end (C216)', () => {
  it('says each kind of event in words, numbered by its frame, and says which numbers were dropped', () => {
    const frames: LiveFrame[] = [
      { seq: 1, at: 't1', event: { t: 'started', expiresAt: null } },
      {
        seq: 2,
        at: 't2',
        event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 9, text: 'hi' },
      },
      {
        seq: 3,
        at: 't3',
        event: { t: 'transcript', who: 'model', startMs: 9, endMs: 20, text: 'hello' },
      },
      { seq: 4, at: 't4', event: { t: 'delegation', id: 'd-1', offsetMs: 5 } },
      { seq: 5, at: 't5', event: { t: 'asleep', on: true } },
      { seq: 6, at: 't6', event: { t: 'asleep', on: false } },
      { seq: 7, at: 't7', event: { t: 'command', id: command, outcome: 'accepted' } },
      {
        seq: 8,
        at: 't8',
        event: {
          t: 'command',
          id: command,
          outcome: { rejected: { code: null, message: 'busy' } },
        },
      },
      { gap: { from: 9, to: 11 } },
    ]
    const heard = liveFramesHeard(producer, frames, source)
    expect(heard.map(textOf)).toEqual([
      'Live call call-7: the session opened.',
      'Live call call-7: the caller said: hi.',
      'Live call call-7: the model said: hello.',
      'Live call call-7: the model handed over work d-1.',
      'Live call call-7: it fell asleep.',
      'Live call call-7: it woke up.',
      'Live call call-7: command mop_1 was taken.',
      'Live call call-7: command mop_1 was refused: busy.',
      'Live call call-7: events 9 to 11 were dropped.',
    ])
    expect(heard.map(each => each.at)).toEqual([
      'seq-1',
      'seq-2',
      'seq-3',
      'seq-4',
      'seq-5',
      'seq-6',
      'seq-7',
      'seq-8',
      'gap-9-11',
    ])
    expect(heard[1]?.said).toEqual({
      call: 'call-7',
      seq: 2,
      at: 't2',
      event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 9, text: 'hi' },
    })
    expect(heard[8]?.said).toEqual({ call: 'call-7', gap: { from: 9, to: 11 } })
    expect(new Set(heard.map(each => each.reminder.id)).size).toBe(heard.length)
  })

  it('says how the call ended: completed, interrupted, or failed with its fault', () => {
    const fault = { cause: 'upstream', diagnostic: 'gone', upstreamStatus: '502' }
    const endings: [Termination, string][] = [
      [{ kind: 'completed', reason: 'stop' }, 'Live call call-7: it ended.'],
      [{ kind: 'interrupted', control: command }, 'Live call call-7: it was interrupted.'],
      [
        { kind: 'failed', fault } as Termination,
        `Live call call-7: it failed: ${JSON.stringify(fault)}.`,
      ],
    ]
    for (const [termination, said] of endings) {
      const heard = liveEndHeard(producer, termination, source)
      expect(textOf(heard)).toBe(said)
      expect(heard).toMatchObject({ kind: 'live-heard', at: 'ended', producer, source })
      expect(heard.said).toEqual({ call: 'call-7', ended: termination })
    }
  })
})
