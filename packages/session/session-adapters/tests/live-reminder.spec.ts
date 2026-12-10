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

describe('the reminder of a live call, as a message', () => {
  it('is a system reminder both sides see, one text block, named the same each time for the same place in the call', () => {
    const frame: LiveFrame = { seq: 1, at: 't1', event: { t: 'started', expiresAt: null } }
    const [first] = liveFramesHeard(producer, [frame], source)
    const [again] = liveFramesHeard(producer, [frame], source)
    const [next] = liveFramesHeard(producer, [{ ...frame, seq: 2 }], source)
    if (first === undefined || again === undefined || next === undefined)
      throw new Error('no reminder')
    expect(first.reminder.role).toBe('system_reminder')
    expect(first.reminder.blocks).toMatchObject([
      { kind: 'text', visibility: { toHuman: true, toModel: true } },
    ])
    expect(first.reminder.id).toMatch(/^msg_[A-Za-z0-9_-]{43}$/u)
    expect(again.reminder.id).toBe(first.reminder.id)
    expect(next.reminder.id).not.toBe(first.reminder.id)
  })
})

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
        event: { t: 'transcript', who: 'model', startMs: 9, endMs: 20, text: 'Hello!' },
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
      'Live call call-7: the model said: Hello!',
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

  it('says an answer with its question, whose words it weighs and its probability, and frames it by its number alone (C503)', () => {
    const answer = (seq: number, who: 'caller' | 'model', name: string, probability: number) =>
      ({
        seq,
        at: `t${String(seq)}`,
        event: { t: 'answer', name, who, probability, startMs: 0, endMs: 9 },
      }) as const
    const heard = liveFramesHeard(
      producer,
      [answer(1, 'caller', 'end_call', 0.97), answer(2, 'model', 'farewell', 1)],
      source,
    )
    expect(heard.map(textOf)).toEqual([
      "Live call call-7: question end_call on the caller's last words: probability 0.97.",
      "Live call call-7: question farewell on the model's last words: probability 1.",
    ])
    expect(heard.map(each => each.frame)).toEqual([
      { call: 'call-7', kind: 'answer', seq: 1 },
      { call: 'call-7', kind: 'answer', seq: 2 },
    ])
  })

  it('says a decided event with its operation id and optional tag, and frames it as decided', () => {
    const answers = { closes: { type: 'noul' as const, noul: 0.91 } }
    const frames: LiveFrame[] = [
      {
        seq: 1,
        at: 't1',
        event: { t: 'decided', id: command, tag: null, answers, startMs: null, endMs: null },
      },
      {
        seq: 2,
        at: 't2',
        event: { t: 'decided', id: command, tag: 'silence-1', answers, startMs: 10, endMs: 90 },
      },
    ]
    const heard = liveFramesHeard(producer, frames, source)
    expect(heard.map(textOf)).toEqual([
      'Live call call-7: decision mop_1 answered.',
      'Live call call-7: decision mop_1 (silence-1) answered.',
    ])
    expect(heard.map(each => each.frame)).toEqual([
      { call: 'call-7', kind: 'decided', seq: 1 },
      { call: 'call-7', kind: 'decided', seq: 2 },
    ])
  })

  it('keeps the mark what was said ends in, a comma too, and adds a full stop only where there is none', () => {
    const say = (seq: number, text: string): LiveFrame => ({
      seq,
      at: `t${String(seq)}`,
      event: { t: 'transcript', who: 'model', startMs: 0, endMs: 9, text },
    })
    const heard = liveFramesHeard(
      producer,
      [say(1, '嗯,'), say(2, '好的。'), say(3, 'wait')],
      source,
    )
    expect(heard.map(textOf)).toEqual([
      'Live call call-7: the model said: 嗯,',
      'Live call call-7: the model said: 好的。',
      'Live call call-7: the model said: wait.',
    ])
  })

  it('types each frame field by field from the event Model delivered, for Session to route and fold', () => {
    const frames: LiveFrame[] = [
      { seq: 1, at: 't1', event: { t: 'started', expiresAt: null } },
      {
        seq: 2,
        at: 't2',
        event: { t: 'transcript', who: 'caller', startMs: 120, endMs: 980, text: 'hi there' },
      },
      {
        seq: 3,
        at: 't3',
        event: { t: 'transcript', who: 'model', startMs: 990, endMs: 1500, text: 'hello' },
      },
      { seq: 4, at: 't4', event: { t: 'delegation', id: 'd-1', offsetMs: 5 } },
      { seq: 5, at: 't5', event: { t: 'asleep', on: true } },
      { seq: 6, at: 't6', event: { t: 'asleep', on: false } },
      { seq: 7, at: 't7', event: { t: 'command', id: command, outcome: 'accepted' } },
      { gap: { from: 8, to: 10 } },
    ]
    const call = 'call-7'
    expect(liveFramesHeard(producer, frames, source).map(each => each.frame)).toEqual([
      { call, kind: 'started', seq: 1, at: 't1' },
      {
        call,
        kind: 'transcript',
        seq: 2,
        who: 'caller',
        text: 'hi there',
        startMs: 120,
        endMs: 980,
      },
      { call, kind: 'transcript', seq: 3, who: 'model', text: 'hello', startMs: 990, endMs: 1500 },
      { call, kind: 'delegation', seq: 4 },
      { call, kind: 'asleep', seq: 5 },
      { call, kind: 'awake', seq: 6 },
      { call, kind: 'command', seq: 7 },
      { call, kind: 'gap', from: 8, to: 10 },
    ])
    const ends: [Termination, unknown][] = [
      [
        { kind: 'completed', reason: 'stop' },
        { call, kind: 'ended', outcome: 'completed' },
      ],
      [
        { kind: 'interrupted', control: command },
        { call, kind: 'ended', outcome: 'interrupted' },
      ],
      [
        {
          kind: 'failed',
          fault: { cause: 'stream-lost', diagnostic: 'a long upstream text', upstreamStatus: null },
        },
        { call, kind: 'ended', outcome: 'failed', reason: 'stream-lost' },
      ],
    ]
    for (const [termination, frame] of ends)
      expect(liveEndHeard(producer, termination, source).frame).toEqual(frame)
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
