import { describe, expect, it } from 'vitest'
import { INITIAL, step, type Event, type Open, type State } from '../src/model/session-machine.ts'
import { EMPTY_CONTENT, mergeHistory } from '../src/model/content.ts'
import {
  canRetry,
  causeSentence,
  NO_WAITING,
  readWaiting,
  retry,
  retryAnswered,
  waitingRead,
  type RetryAnswer,
  type Waiting,
  type WaitingAnswer,
} from '../src/model/waiting.ts'
import { page, plainEntry, stateFrame, userEntry } from './fixtures/frames.ts'

const S = 'ses_1'

function run(state: State, ...events: Event[]): { state: State; effects: unknown[] } {
  let current = state
  const effects: unknown[] = []
  for (const event of events) {
    const next = step(current, event)
    current = next.state
    effects.push(...next.effects)
  }
  return { state: current, effects }
}

function asOpen(state: State): Open {
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  return state
}

function opening(): Open {
  return asOpen(
    run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      {
        kind: 'create-answered',
        createCallId: 'c1',
        answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
      },
    ).state,
  )
}

/** Open, the read made with the history answered: not waiting. */
function open(): Open {
  return asOpen(
    step(opening(), {
      kind: 'waiting-read',
      session: S,
      token: 1,
      answer: { outcome: 'succeeded', body: { waiting: null } },
    }).state,
  )
}

const failed = (entryId: string, runId = 'run_1') =>
  plainEntry(entryId, entryId, 'run.terminal', { terminal: { run: runId, outcome: 'failed' } })
const handedOff = (entryId: string) =>
  plainEntry(entryId, entryId, 'run.terminal', {
    terminal: { run: 'run_1', outcome: 'handed-off' },
  })
const completed = (entryId: string) =>
  plainEntry(entryId, entryId, 'run.terminal', { terminal: { run: 'run_0', outcome: 'completed' } })

function historyRead(state: Open, entries: ReturnType<typeof failed>[], upper: string): Event {
  return {
    kind: 'history-read',
    session: S,
    token: state.history.reading ?? -1,
    answer: { outcome: 'succeeded', body: page(entries, upper) },
  }
}

const readsWaiting = (effects: unknown[]) =>
  effects.filter(effect => (effect as { kind: string }).kind === 'read-waiting')

const waitingAnswer = (pending: number): WaitingAnswer => ({
  outcome: 'succeeded',
  body: { waiting: { run: 'run_1', pending, cause: null } },
})

const NO_CAUSE = waitingAnswer(0)

describe('什么时候读等人', () => {
  it('打开会话：和读历史一起读一次', () => {
    expect(opening().waiting).toMatchObject({ fact: { kind: 'unread' }, reading: 1 })
  })

  it('打开时的那一次还没答、读历史就读到了失败终结：答复回来后再读一次', () => {
    const state = opening()
    const next = run(state, historyRead(state, [failed('1')], '1'), {
      kind: 'waiting-read',
      session: S,
      token: 1,
      answer: NO_CAUSE,
    })
    expect(readsWaiting(next.effects)).toEqual([{ kind: 'read-waiting', session: S, token: 2 }])
  })

  it('读历史读到一条新的失败终结：读一次', () => {
    const next = run(open(), historyRead(open(), [failed('1')], '1'))
    expect(readsWaiting(next.effects)).toEqual([{ kind: 'read-waiting', session: S, token: 2 }])
  })

  it('已移交的终结和失败的一样读：读历史读到时一次，状态帧说没有进行中的一轮时一次', () => {
    const next = run(open(), historyRead(open(), [handedOff('1')], '1'), {
      kind: 'waiting-read',
      session: S,
      token: 2,
      answer: waitingAnswer(1),
    })
    expect(readsWaiting(next.effects)).toEqual([{ kind: 'read-waiting', session: S, token: 2 }])
    const quiet = {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '2'),
    } as const
    expect(readsWaiting([...step(next.state, quiet).effects])).toEqual([
      { kind: 'read-waiting', session: S, token: 3 },
    ])
  })

  it('等的那一轮已移交：没有可以重试的一轮；失败的才有，没有没处理的就没有', () => {
    const waits = (pending: number): Waiting => ({
      ...NO_WAITING,
      fact: { kind: 'waiting', run: 'run_1', pending, cause: null },
    })
    const entries = (ending: ReturnType<typeof failed>) =>
      mergeHistory(EMPTY_CONTENT, [ending]).entries
    expect(canRetry(waits(1), entries(handedOff('1')))).toBe(false)
    expect(canRetry(waits(1), entries(failed('1')))).toBe(true)
    expect(canRetry(waits(0), entries(failed('1')))).toBe(false)
    expect(canRetry({ ...waits(1), retry: { kind: 'no-change' } }, entries(failed('1')))).toBe(
      false,
    )
    expect(canRetry(NO_WAITING, entries(failed('1')))).toBe(false)
  })

  it('失败终结已经在手里、或终结不是失败：不读', () => {
    const first = run(open(), historyRead(open(), [failed('1')], '1'))
    const again = asOpen(
      step(first.state, {
        kind: 'frame',
        session: S,
        generation: 1,
        frame: stateFrame('run_2', '2'),
      }).state,
    )
    const reread = step(again, historyRead(again, [failed('1')], '2'))
    expect(readsWaiting([...reread.effects])).toEqual([])
    expect(readsWaiting(run(open(), historyRead(open(), [completed('1')], '1')).effects)).toEqual(
      [],
    )
  })

  it('状态帧说没有进行中的一轮、最近的终结是失败：读；最近的终结是完成：不读', () => {
    const read = asOpen(
      run(open(), historyRead(open(), [failed('1')], '1'), {
        kind: 'waiting-read',
        session: S,
        token: 2,
        answer: NO_CAUSE,
      }).state,
    )
    const frame: Event = { kind: 'frame', session: S, generation: 1, frame: stateFrame(null, '1') }
    expect(readsWaiting([...step(read, frame).effects])).toHaveLength(1)
    const done = asOpen(run(open(), historyRead(open(), [completed('1')], '1')).state)
    expect(readsWaiting([...step(done, frame).effects])).toEqual([])
  })

  it('发送有了答复：在等人时读，没在等人时不读', () => {
    const base = asOpen(
      run(open(), historyRead(open(), [failed('1')], '1'), {
        kind: 'waiting-read',
        session: S,
        token: 2,
        answer: waitingAnswer(1),
      }).state,
    )
    const sent = run(
      base,
      { kind: 'send', text: '再来', acceptId: 'a1', inputId: 'i1', messageId: 'm1' },
      { kind: 'send-answered', session: S, acceptId: 'a1', answer: { outcome: 'denied' } },
    )
    expect(readsWaiting(sent.effects)).toHaveLength(1)
    const quiet = run(
      open(),
      { kind: 'send', text: '再来', acceptId: 'a1', inputId: 'i1', messageId: 'm1' },
      {
        kind: 'send-answered',
        session: S,
        acceptId: 'a1',
        answer: { outcome: 'succeeded', body: { recovered: false } },
      },
    )
    expect(readsWaiting(quiet.effects)).toEqual([])
  })

  it('读着的时候又要读：记下，答复回来后再读一次', () => {
    const first = readWaiting(NO_WAITING, S)
    const second = readWaiting(first.waiting, S)
    expect(second.effects).toEqual([])
    const answered = waitingRead(second.waiting, S, 1, NO_CAUSE)
    expect(answered.effects).toEqual([{ kind: 'read-waiting', session: S, token: 2 }])
  })

  it('换了会话以后到的答复不算', () => {
    const next = step(open(), {
      kind: 'waiting-read',
      session: 'ses_other',
      token: 2,
      answer: NO_CAUSE,
    })
    expect(asOpen(next.state).waiting).toEqual(open().waiting)
  })
})

describe('读等人的答复', () => {
  const reading = readWaiting(NO_WAITING, S).waiting

  it('没有在等人', () => {
    const next = waitingRead(reading, S, 1, { outcome: 'succeeded', body: { waiting: null } })
    expect(next.waiting.fact).toEqual({ kind: 'not-waiting' })
  })

  it('在等人：一轮、条数、成因原样放进模型', () => {
    const fault = { cause: 'upstream-unavailable', upstreamStatus: '502', throttled: false }
    const cause = { kind: 'no-reply', detail: 'http-502', fault }
    const next = waitingRead(reading, S, 1, {
      outcome: 'succeeded',
      body: { waiting: { run: 'run_9', pending: 3, cause } },
    })
    expect(next.waiting.fact).toEqual({ kind: 'waiting', run: 'run_9', pending: 3, cause })
  })

  it('服务端没带模型一侧的失败时，模型里记成没有', () => {
    const next = waitingRead(reading, S, 1, {
      outcome: 'succeeded',
      body: { waiting: { run: 'run_9', pending: 1, cause: { kind: 'guard', detail: null } } },
    })
    expect(next.waiting.fact).toMatchObject({ cause: { kind: 'guard', detail: null, fault: null } })
  })

  it.each([
    { outcome: 'basis-unavailable' },
    { outcome: 'stage-not-provided' },
    { outcome: 'unavailable' },
    { outcome: 'denied' },
  ] as WaitingAnswer[])('$outcome：退回只显示失败', answer => {
    expect(waitingRead(reading, S, 1, answer).waiting.fact).toEqual({ kind: 'unreadable' })
  })

  it('不是在读的那一次：不变', () => {
    expect(waitingRead(reading, S, 7, NO_CAUSE).waiting).toBe(reading)
  })
})

function waitingWith(pending: number): Waiting {
  return waitingRead(readWaiting(NO_WAITING, S).waiting, S, 1, waitingAnswer(pending)).waiting
}

describe('重试', () => {
  it('在等人且条数不为零：点名那一轮发 retry-run', () => {
    expect(retry(waitingWith(2), S, 'k1').effects).toEqual([
      { kind: 'retry-run', session: S, run: 'run_1', controlId: 'k1' },
    ])
  })

  it('条数为零、没在等人、已经在发：不发', () => {
    expect(retry(waitingWith(0), S, 'k1').effects).toEqual([])
    expect(retry(NO_WAITING, S, 'k1').effects).toEqual([])
    const sending = retry(waitingWith(2), S, 'k1').waiting
    expect(retry(sending, S, 'k2').effects).toEqual([])
  })

  const sending = retry(waitingWith(2), S, 'k1').waiting
  const answer = (value: RetryAnswer) => retryAnswered(sending, S, 'k1', value)

  it.each([
    { outcome: 'succeeded', body: { recovered: false } },
    { outcome: 'conflict', body: {} },
    { outcome: 'not-found', body: {} },
  ] as RetryAnswer[])('$outcome：重新读等人', value => {
    const next = answer(value)
    expect(next.waiting.retry).toEqual({ kind: 'idle', notice: null })
    expect(next.effects).toEqual([{ kind: 'read-waiting', session: S, token: 2 }])
  })

  it('没有变化：显示发新消息的那句提示', () => {
    expect(answer({ outcome: 'no-change', body: {} }).waiting.retry).toEqual({ kind: 'no-change' })
  })

  it.each([{ outcome: 'unknown' }, { outcome: 'uncertain' }] as RetryAnswer[])(
    '$outcome：如实显示，再问一次用同一个编号',
    value => {
      const unknown = answer(value).waiting
      expect(unknown.retry).toEqual({ kind: 'unknown', run: 'run_1', controlId: 'k1' })
      expect(retry(unknown, S, 'k9').effects).toEqual([
        { kind: 'retry-run', session: S, run: 'run_1', controlId: 'k1' },
      ])
    },
  )

  it('连不上：没有发出去，可以再按', () => {
    const next = answer({ outcome: 'unavailable' }).waiting
    expect(next.retry).toEqual({
      kind: 'idle',
      notice: { kind: 'unavailable', text: '连不上服务，重试没有发出去。' },
    })
    expect(retry(next, S, 'k2').effects).toHaveLength(1)
  })

  it('被拒绝：写明原因', () => {
    expect(answer({ outcome: 'archived', body: {} }).waiting.retry).toEqual({
      kind: 'idle',
      notice: { kind: 'refused', text: '没有重试：这个会话已归档，不能再发消息。' },
    })
  })

  it('别的编号的答复不算；重试不知道时读到的等人不清掉它', () => {
    expect(retryAnswered(sending, S, 'k2', { outcome: 'no-change', body: {} }).waiting).toBe(
      sending,
    )
    const unknown = answer({ outcome: 'unknown' }).waiting
    const reread = readWaiting(unknown, S).waiting
    expect(waitingRead(reread, S, 2, NO_CAUSE).waiting.retry).toEqual(unknown.retry)
  })
})

describe('成因的一句话', () => {
  it('单元被暂停说连续几次让服务进程意外退出；依据只是在办时如实说原因没有查明，带着错误首行的收进「详情」', () => {
    expect(
      causeSentence({ kind: 'unit-paused', detail: null, fault: null, interruptions: 3 }),
    ).toBe('这个会话的工作连续 3 次让服务进程意外退出，已经停止自动继续。原因没有查明。')
    expect(
      causeSentence({
        kind: 'unit-paused',
        detail: 'RangeError: Maximum call stack size exceeded',
        fault: null,
        interruptions: 3,
      }),
    ).toBe('这个会话的工作连续 3 次让服务进程意外退出，已经停止自动继续。')
  })

  it('表里有的照表；诊断不在这句话里，它收进「详情」', () => {
    expect(causeSentence({ kind: 'compaction-failed', detail: null, fault: null })).toBe(
      '压缩前面的对话时，压缩服务执行失败。',
    )
    expect(causeSentence({ kind: 'cannot-fit', detail: null, fault: null })).toBe(
      '当前请求装不进模型的上下文。',
    )
    const spent = causeSentence({ kind: 'handoffs-spent', detail: null, fault: null })
    for (const words of ['次数用完了', '新开一个会话', '不限交接次数', '接着说一句'])
      expect(spent).toContain(words)
  })

  it('没有回复分两种说：调用完成而回复不能用；调用本身没有成功（成因带着模型一侧的失败）', () => {
    expect(causeSentence({ kind: 'no-reply', detail: null, fault: null })).toBe(
      '模型没有给出有效的回复。',
    )
    const fault = { cause: 'upstream-unavailable', upstreamStatus: '429', throttled: true }
    expect(causeSentence({ kind: 'no-reply', detail: 'http-429', fault })).toBe(
      '模型调用没有成功，这一轮没有得到回复。',
    )
    expect(causeSentence({ kind: 'guard', detail: null, fault })).toBe('守卫停下了这一轮。')
  })

  it('表里没有的：通用的一句，不露种类名；没有成因：说没有记下原因；都不重复「失败了」', () => {
    expect(causeSentence({ kind: 'brand-new', detail: 'x-1', fault: null })).toBe(
      '失败的原因这里显示不了。',
    )
    expect(causeSentence(null)).toBe('没有记下失败的原因。')
  })
})

it('用户输入的条目不会被当成终结', () => {
  const next = run(open(), historyRead(open(), [userEntry('1', '1', '你好', 'm') as never], '1'))
  expect(readsWaiting(next.effects)).toEqual([])
})
