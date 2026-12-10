// The two sides of a call handed to another slot, case by case, over stores that only keep and count.
import { describe, expect, it } from 'vitest'
import {
  SessionCalls,
  SlotCalls,
  type Accepted,
  type CallOutcome,
  type HandoffMessage,
  type Intent,
} from '../src/call-handoff.ts'

type Message = HandoffMessage<number, string>
const done = (result: string): CallOutcome<string> => ({ kind: 'done', result })
const tick = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
}

function session(initial: readonly Intent<number, string>[] = []) {
  const kept = new Map(initial.map(intent => [intent.call, intent]))
  const commits: Intent<number, string>[][] = []
  const sent: Message[] = []
  const calls = new SessionCalls<number, string>(
    {
      read: async () => [...kept.values()],
      commit: async changed => {
        commits.push([...changed])
        for (const intent of changed) kept.set(intent.call, intent)
      },
    },
    message => void sent.push(message),
  )
  return { calls, kept, commits, sent }
}

const intent = (
  step: string,
  position: number,
  state: Intent<number, string>['state'],
  outcome?: CallOutcome<string>,
): Intent<number, string> => ({
  step,
  position,
  call: `${step}/${String(position)}`,
  slot: `slot-${String(position)}`,
  request: position,
  state,
  ...(outcome === undefined ? {} : { outcome }),
})

describe('the session side', () => {
  it('records the calls of each step by themselves: another step that has calls does not answer for this one', async () => {
    const s = session([intent('a', 0, 'consumed', done('x'))])
    expect(await s.calls.intend('b', [{ slot: 'slot-0', request: 5 }])).toEqual(['b/0'])
    expect(s.commits).toEqual([
      [{ step: 'b', position: 0, call: 'b/0', slot: 'slot-0', request: 5, state: 'intended' }],
    ])
  })

  it('offers only what is still open, to the slot and with the request it was recorded with', async () => {
    const s = session([
      intent('a', 0, 'intended'),
      intent('a', 1, 'consumed', done('x')),
      intent('a', 2, 'cancelled'),
    ])
    await s.calls.offer()
    expect(s.sent).toEqual([{ t: 'offer', call: 'a/0', slot: 'slot-0', request: 0 }])
  })

  it('feeds a step nothing while it has no calls or one is still open', async () => {
    const s = session([intent('a', 0, 'consumed', done('x')), intent('a', 1, 'intended')])
    expect(await s.calls.fed('a')).toBeNull()
    expect(await s.calls.fed('none')).toBeNull()
  })

  it('feeds a step what its calls came to, by position, leaving out the cancelled and the other steps', async () => {
    const s = session([
      intent('a', 2, 'consumed', { kind: 'unknown' }),
      intent('a', 0, 'consumed', done('first')),
      intent('a', 1, 'cancelled'),
      intent('b', 0, 'intended'),
    ])
    expect(await s.calls.fed('a')).toEqual([
      { position: 0, outcome: done('first') },
      { position: 2, outcome: { kind: 'unknown' } },
    ])
  })

  it('takes the first result of an open call, and none for a call it does not know or already closed', async () => {
    const s = session([intent('a', 0, 'intended'), intent('a', 1, 'cancelled')])
    await s.calls.receive({ t: 'result', call: 'a/0', outcome: done('first') })
    await s.calls.receive({ t: 'result', call: 'a/0', outcome: done('second') })
    await s.calls.receive({ t: 'result', call: 'a/1', outcome: done('late') })
    await s.calls.receive({ t: 'result', call: 'never/0', outcome: done('stray') })
    expect(s.commits).toEqual([[intent('a', 0, 'consumed', done('first'))]])
    expect(s.kept.get('a/1')).toEqual(intent('a', 1, 'cancelled'))
  })

  it('cancels the open calls of one step in one commit, and tells every cancelled call to its slot', async () => {
    const s = session([
      intent('a', 0, 'intended'),
      intent('a', 1, 'consumed', done('x')),
      intent('a', 2, 'intended'),
      intent('b', 0, 'intended'),
    ])
    await s.calls.cancel('a')
    expect(s.commits).toEqual([[intent('a', 0, 'cancelled'), intent('a', 2, 'cancelled')]])
    expect(s.kept.get('b/0')?.state).toBe('intended')
    expect(s.sent).toEqual([
      { t: 'cancel', call: 'a/0', slot: 'slot-0' },
      { t: 'cancel', call: 'a/2', slot: 'slot-2' },
    ])
  })

  it('commits nothing for a step with nothing open, and still tells what was cancelled before', async () => {
    const s = session([intent('a', 0, 'cancelled'), intent('a', 1, 'consumed', done('x'))])
    await s.calls.cancel('a')
    await s.calls.cancel('none')
    expect(s.commits).toEqual([])
    expect(s.sent).toEqual([
      { t: 'cancel', call: 'a/0', slot: 'slot-0' },
      { t: 'cancel', call: 'a/0', slot: 'slot-0' },
    ])
  })
})

function slot(initial: readonly Accepted<string>[] = []) {
  const kept = new Map(initial.map(record => [record.call, record]))
  const sent: Message[] = []
  const ran: Array<Readonly<{ call: string; request: number; stop: AbortSignal }>> = []
  const answers = new Map<string, PromiseWithResolvers<string>>()
  const calls = new SlotCalls<number, string>(
    {
      get: async call => kept.get(call),
      put: async record => void kept.set(record.call, record),
      all: async () => [...kept.values()],
    },
    message => void sent.push(message),
    (call, request, stop) => {
      ran.push({ call, request, stop })
      const answer = Promise.withResolvers<string>()
      answers.set(call, answer)
      return answer.promise
    },
  )
  return { calls, kept, sent, ran, answers }
}

const offer = (call: string, request = 1): Message => ({ t: 'offer', call, slot: 'me', request })

describe('the slot side', () => {
  it('runs an offered call once, keeps what it came to, and sends the result', async () => {
    const s = slot()
    await s.calls.receive(offer('a/0', 7) as never)
    expect(s.kept.get('a/0')).toEqual({ call: 'a/0', state: 'accepted' })
    expect(s.ran.map(each => [each.call, each.request])).toEqual([['a/0', 7]])
    await s.calls.receive(offer('a/0', 7) as never)
    expect(s.ran).toHaveLength(1)
    expect(s.sent).toEqual([])
    s.answers.get('a/0')?.resolve('ok')
    await tick()
    expect(s.kept.get('a/0')).toEqual({ call: 'a/0', state: 'done', outcome: done('ok') })
    expect(s.sent).toEqual([{ t: 'result', call: 'a/0', outcome: done('ok') }])
    await s.calls.receive(offer('a/0', 7) as never)
    expect(s.ran).toHaveLength(1)
    expect(s.sent).toHaveLength(2)
  })

  it('keeps a call whose run threw as unknown, and says so', async () => {
    const s = slot()
    await s.calls.receive(offer('a/0') as never)
    s.answers.get('a/0')?.reject(new Error('fell'))
    await tick()
    expect(s.kept.get('a/0')).toEqual({
      call: 'a/0',
      state: 'unknown',
      outcome: { kind: 'unknown' },
    })
    expect(s.sent).toEqual([{ t: 'result', call: 'a/0', outcome: { kind: 'unknown' } }])
  })

  it('stops a running call that is cancelled, keeps it cancelled, and sends no result when the run ends', async () => {
    const s = slot()
    await s.calls.receive(offer('a/0') as never)
    await s.calls.receive({ t: 'cancel', call: 'a/0', slot: 'me' })
    expect(s.ran[0]?.stop.aborted).toBe(true)
    expect(s.kept.get('a/0')).toEqual({ call: 'a/0', state: 'cancelled' })
    s.answers.get('a/0')?.resolve('too late')
    await tick()
    expect(s.kept.get('a/0')).toEqual({ call: 'a/0', state: 'cancelled' })
    expect(s.sent).toEqual([])
  })

  it('records a cancel that comes before its offer, so the offer runs nothing; a cancel after the end changes nothing', async () => {
    const s = slot([{ call: 'b/0', state: 'done', outcome: done('kept') }])
    await s.calls.receive({ t: 'cancel', call: 'a/0', slot: 'me' })
    await s.calls.receive(offer('a/0') as never)
    expect(s.ran).toEqual([])
    expect(s.sent).toEqual([])
    await s.calls.receive({ t: 'cancel', call: 'b/0', slot: 'me' })
    expect(s.kept.get('b/0')).toEqual({ call: 'b/0', state: 'done', outcome: done('kept') })
  })

  it('after a restart, calls what was accepted and not finished unknown, runs none of it, and sends again what has an outcome', async () => {
    const s = slot([
      { call: 'a/0', state: 'accepted' },
      { call: 'a/1', state: 'done', outcome: done('x') },
      { call: 'a/2', state: 'cancelled' },
    ])
    await s.calls.recover()
    expect(s.kept.get('a/0')).toEqual({
      call: 'a/0',
      state: 'unknown',
      outcome: { kind: 'unknown' },
    })
    expect(s.kept.get('a/1')?.state).toBe('done')
    expect(s.kept.get('a/2')).toEqual({ call: 'a/2', state: 'cancelled' })
    await s.calls.redeliver()
    expect(s.sent).toEqual([
      { t: 'result', call: 'a/0', outcome: { kind: 'unknown' } },
      { t: 'result', call: 'a/1', outcome: done('x') },
    ])
    expect(s.ran).toEqual([])
  })
})
