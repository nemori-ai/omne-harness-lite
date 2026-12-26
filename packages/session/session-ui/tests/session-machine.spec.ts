import { parseInstant } from '@omne-harness/utc-instant'
import type { CreateAnswer } from '../src/model/session-start.ts'
import { describe, expect, it } from 'vitest'
import { conversationItems } from '../src/model/conversation.ts'
import {
  INITIAL,
  reconnectDelay,
  step,
  type Event,
  type Open,
  type State,
} from '../src/model/session-machine.ts'
import { stopFace } from '../src/model/composer.ts'
import { stepList, UNREAD, type SessionList } from '../src/model/session-list.ts'
import { INITIAL_WORKSPACE, stepWorkspace, type Workspace } from '../src/model/workspace.ts'
import {
  assistantEntry,
  listed,
  listPage,
  page,
  snapshotTree,
  deltaTree,
  stateFrame,
  userEntry,
} from './fixtures/frames.ts'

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

function open(): Open {
  const created = run(
    INITIAL,
    { kind: 'create', createCallId: 'c1' },
    {
      kind: 'create-answered',
      createCallId: 'c1',
      answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
    },
  ).state
  if (created.kind !== 'open') throw new Error('not open')
  return created
}

function asOpen(state: State): Open {
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  return state
}

function idle(): Open {
  return asOpen(
    step(open(), { kind: 'frame', session: S, generation: 1, frame: stateFrame(null, '0') }).state,
  )
}

function running(runId = 'run_1'): Open {
  return asOpen(
    step(open(), { kind: 'frame', session: S, generation: 1, frame: stateFrame(runId, '5') }).state,
  )
}

function cancelling(): Open {
  return asOpen(step(running(), { kind: 'cancel', controlId: 'k1' }).state)
}

const send: Event = {
  kind: 'send',
  text: '你好',
  acceptId: 'a1',
  inputId: 'i1',
  messageId: 'msg_x',
}

describe('新建会话', () => {
  it('还没有会话：转到建会话中，发 create-session', () => {
    const next = step(INITIAL, { kind: 'create', createCallId: 'c1' })
    expect(next.state).toMatchObject({ kind: 'creating', createCallId: 'c1', confirm: 'no' })
    expect(next.effects).toEqual([{ kind: 'create-session', createCallId: 'c1' }])
  })

  it('a create that names a model asks Session for a session with that model', () => {
    const next = step(INITIAL, { kind: 'create', createCallId: 'c1', model: 'openai/gpt-x' })
    expect(next.effects).toEqual([
      { kind: 'create-session', createCallId: 'c1', model: 'openai/gpt-x' },
    ])
  })

  it('建会话中：不变，不发第二次', () => {
    const creating = step(INITIAL, { kind: 'create', createCallId: 'c1' }).state
    expect(step(creating, { kind: 'create', createCallId: 'c2' })).toEqual({
      state: creating,
      effects: [],
    })
  })
  it('会话就绪、进行中、取消中：收掉当前观察，转到建会话中', () => {
    for (const state of [open(), running(), cancelling()]) {
      const next = step(state, { kind: 'create', createCallId: 'c2' })
      expect(next.state.kind).toBe('creating')
      expect(next.effects).toEqual([
        { kind: 'stop-observing', generation: 1 },
        { kind: 'create-session', createCallId: 'c2' },
      ])
    }
  })
  it('会话不可用：转到建会话中', () => {
    const unavailable = step(open(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'ended', reason: 'denied' },
    }).state
    expect(step(unavailable, { kind: 'create', createCallId: 'c3' }).state.kind).toBe('creating')
  })
})

describe('建会话的答复', () => {
  it('R2 成功：会话就绪，开观察并读历史', () => {
    const next = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      {
        kind: 'create-answered',
        createCallId: 'c1',
        answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
      },
    )
    expect(next.state).toMatchObject({
      kind: 'open',
      session: S,
      run: { kind: 'unseen' },
      observation: { kind: 'connecting' },
    })
    expect(next.effects.slice(1)).toEqual([
      { kind: 'observe', session: S, generation: 1 },
      { kind: 'read-history', session: S, token: 1, request: { cursor: null } },
      { kind: 'read-waiting', session: S, token: 1 },
    ])
  })
  it('被拒：回到还没有会话，带一句人话', () => {
    for (const outcome of [
      'limited',
      'invalid',
      'conflict',
      'denied',
      'protocol-rejected',
      'basis-unavailable',
    ] as const) {
      const answer: CreateAnswer =
        outcome === 'limited'
          ? { outcome, body: { resource: 'pending-inputs' as const, limit: 1 } }
          : outcome === 'invalid'
            ? { outcome, body: {} }
            : outcome === 'conflict'
              ? { outcome, body: {} }
              : { outcome }
      const next = run(
        INITIAL,
        { kind: 'create', createCallId: 'c1' },
        { kind: 'create-answered', createCallId: 'c1', answer },
      )
      expect(next.state).toMatchObject({ kind: 'none', notice: { kind: 'refused' } })
    }
  })
  it('被拒时服务端给了原因：提示里写出这句原因，不只说不合规定', () => {
    const reason = 'the definition reviewer needs the tool Files as resident and no source gives it'
    const next = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      {
        kind: 'create-answered',
        createCallId: 'c1',
        answer: { outcome: 'invalid', body: { field: 'definition', reason } },
      },
    )
    expect(next.state).toMatchObject({
      kind: 'none',
      notice: {
        kind: 'refused',
        text: `没有建成会话：服务端认为这个请求的内容不合规定。原因：${reason}`,
        reason,
      },
    })
  })
  it('被拒时服务端没给原因：提示照旧，不带「原因」', () => {
    const next = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'invalid', body: {} } },
    )
    expect(next.state).toMatchObject({
      kind: 'none',
      notice: { kind: 'refused', text: '没有建成会话：服务端认为这个请求的内容不合规定。' },
    })
    expect((next.state as { notice: { reason?: string } }).notice.reason).toBeUndefined()
  })
  it('本地 unavailable：回到还没有会话，说明没有发出去', () => {
    const next = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'unavailable' } },
    )
    expect(next.state).toMatchObject({ kind: 'none', notice: { kind: 'unavailable' } })
  })
  it('unknown 或 uncertain：不重发，用同一个调用编号认回', () => {
    for (const outcome of ['unknown', 'uncertain'] as const) {
      const next = run(
        INITIAL,
        { kind: 'create', createCallId: 'c1' },
        { kind: 'create-answered', createCallId: 'c1', answer: { outcome } },
      )
      expect(next.state).toMatchObject({
        kind: 'creating',
        confirm: 'asking',
        notice: { kind: 'unknown', text: '建会话的结果未知，正在确认。' },
      })
      expect(next.effects.at(-1)).toEqual({ kind: 'query-create-session', createCallId: 'c1' })
      expect(
        next.effects.filter(effect => (effect as { kind: string }).kind === 'create-session'),
      ).toHaveLength(1)
    }
  })
  it('R2 作废：别的调用编号或别的状态里到的答复不改状态', () => {
    const creating = step(INITIAL, { kind: 'create', createCallId: 'c1' }).state
    const stale: Event = {
      kind: 'create-answered',
      createCallId: 'c0',
      answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
    }
    expect(step(creating, stale).state).toBe(creating)
    expect(step(INITIAL, stale).state).toBe(INITIAL)
  })
})

describe('认回建会话', () => {
  const asking = run(
    INITIAL,
    { kind: 'create', createCallId: 'c1' },
    { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'uncertain' } },
  ).state
  it('认回成功：会话就绪', () => {
    const next = step(asking, {
      kind: 'create-confirmed',
      createCallId: 'c1',
      answer: { outcome: 'succeeded', body: { session: S } },
    })
    expect(next.state).toMatchObject({ kind: 'open', session: S })
  })
  it('认回仍不知道：停在未知，可以再确认', () => {
    for (const outcome of [
      'unknown',
      'uncertain',
      'unavailable',
      'denied',
      'basis-unavailable',
    ] as const) {
      const next = step(asking, {
        kind: 'create-confirmed',
        createCallId: 'c1',
        answer: { outcome },
      })
      expect(next.state).toMatchObject({
        kind: 'creating',
        confirm: 'unknown',
        notice: { kind: 'unknown' },
      })
      expect(next.effects).toEqual([])
    }
  })
  it('再确认：只在未知时发 query-create-session', () => {
    const unknown = step(asking, {
      kind: 'create-confirmed',
      createCallId: 'c1',
      answer: { outcome: 'unknown' },
    }).state
    expect(step(unknown, { kind: 'create-confirm' }).effects).toEqual([
      { kind: 'query-create-session', createCallId: 'c1' },
    ])
    expect(step(asking, { kind: 'create-confirm' }).effects).toEqual([])
  })
})

describe('发消息与认回', () => {
  it('就绪、进行中、取消中：加一条发送中的输入，发 send-input', () => {
    for (const state of [open(), running(), cancelling()]) {
      const next = step(state, send)
      expect(asOpen(next.state).inputs).toMatchObject([{ acceptId: 'a1', status: 'sending' }])
      expect(next.effects).toEqual([
        {
          kind: 'send-input',
          session: S,
          acceptId: 'a1',
          inputId: 'i1',
          text: '你好',
          attachments: [],
        },
      ])
    }
  })
  it('没有会话、建会话中：不可达（没有输入框），不变', () => {
    const creating = step(INITIAL, { kind: 'create', createCallId: 'c1' }).state
    for (const state of [INITIAL, creating])
      expect(step(state, send)).toEqual({ state, effects: [] })
  })
  it('空白的消息：不变', () => {
    const state = open()
    expect(step(state, { ...send, text: '  \n' }).state).toBe(state)
  })
  it('成功：已受理', () => {
    const next = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'succeeded', body: { recovered: false } },
    })
    expect(asOpen(next.state).inputs[0]).toMatchObject({ status: 'accepted', notice: null })
  })
  it('系统命令做成了：没有消息会进历史，待定的那句收走；被拒的照常写原因', () => {
    const done = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: {
        outcome: 'succeeded',
        body: {
          recovered: false,
          operation: { name: 'omne-official:model', outcome: 'succeeded', detail: 'm2' },
        },
      },
    })
    expect(asOpen(done.state).inputs).toEqual([])
    const refused = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: {
        outcome: 'invalid',
        body: { field: 'value.message', reason: 'omne-official:model: invalid: unknown-model' },
      },
    })
    expect(asOpen(refused.state).inputs[0]).toMatchObject({
      status: 'refused',
      notice: { reason: 'omne-official:model: invalid: unknown-model' },
    })
  })
  it('unknown 或 uncertain：不重发，用同一个受理编号认回，显示未知', () => {
    for (const outcome of ['unknown', 'uncertain'] as const) {
      const next = run(open(), send, {
        kind: 'send-answered',
        session: S,
        acceptId: 'a1',
        answer: { outcome },
      })
      expect(asOpen(next.state).inputs[0]).toMatchObject({
        status: 'confirming',
        notice: { kind: 'unknown', text: '发送的结果未知，正在确认。' },
      })
      expect(next.effects).toEqual([
        expect.objectContaining({ kind: 'send-input' }),
        { kind: 'query-send-input', session: S, acceptId: 'a1' },
      ])
    }
  })
  it('本地 unavailable：没有发出去', () => {
    const next = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'unavailable' },
    })
    expect(asOpen(next.state).inputs[0]).toMatchObject({
      status: 'refused',
      notice: { kind: 'unavailable' },
    })
  })
  it('被拒：每种拒绝一句人话', () => {
    for (const outcome of [
      'invalid',
      'archived',
      'frozen',
      'conflict',
      'denied',
      'protocol-rejected',
      'basis-unavailable',
    ] as const) {
      const answer =
        outcome === 'denied' || outcome === 'protocol-rejected' || outcome === 'basis-unavailable'
          ? { outcome }
          : { outcome, body: {} }
      const next = run(open(), send, { kind: 'send-answered', session: S, acceptId: 'a1', answer })
      const input = asOpen(next.state).inputs[0]
      expect(input?.status).toBe('refused')
      expect(input?.notice?.text).toMatch(/^没有发出：.+。$/)
    }
  })
  it('认回：succeeded 已受理，是命令就收走；没有这一次与其余的，仍未知', () => {
    const confirming = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'uncertain' },
    }).state
    const answer = (outcome: string, body: object = {}) =>
      step(confirming, {
        kind: 'send-confirmed',
        session: S,
        acceptId: 'a1',
        answer: { outcome, body } as never,
      })
    expect(asOpen(answer('succeeded').state).inputs[0]?.status).toBe('accepted')
    expect(asOpen(answer('succeeded', { command: true }).state).inputs).toEqual([])
    for (const outcome of [
      'not-committed',
      'unknown',
      'uncertain',
      'unavailable',
      'basis-unavailable',
      'denied',
    ])
      expect(asOpen(answer(outcome).state).inputs[0]?.status).toBe('unknown')
  })
  it('再确认：只在未知时，用同一个受理编号', () => {
    const confirming = run(open(), send, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'uncertain' },
    }).state
    const unknown = step(confirming, {
      kind: 'send-confirmed',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'unknown' },
    }).state
    expect(step(unknown, { kind: 'send-again', acceptId: 'a1' }).effects).toMatchObject([
      { kind: 'send-input', session: S, acceptId: 'a1' },
    ])
    expect(step(confirming, { kind: 'send-again', acceptId: 'a1' }).effects).toEqual([])
    expect(step(confirming, { kind: 'take-back', acceptId: 'a1' }).state).toBe(confirming)
  })
})

describe('还没收到状态帧：这一轮在不在做还不知道', () => {
  it('刚打开的会话不声称空闲；没有编号，所以没有停止钮', () => {
    expect(open().run).toEqual({ kind: 'unseen' })
    expect(stopFace(open().run)).toBe('none')
  })
  it('第一帧定下来：run 为空是空闲，带 run 是进行中', () => {
    expect(idle().run).toEqual({ kind: 'idle' })
    expect(running().run).toEqual({ kind: 'running', run: 'run_1' })
  })
  it('还不知道时按停止：没有编号可停，什么也不发', () => {
    for (const urgency of [undefined, 'force'] as const) {
      const state = open()
      const next = step(state, {
        kind: 'cancel',
        controlId: 'k1',
        ...(urgency === undefined ? {} : { urgency }),
      })
      expect(next.state).toBe(state)
      expect(next.effects).toEqual([])
    }
  })
  it('观察没发过帧就结束、在重连：仍是不知道', () => {
    const next = step(open(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'ended', reason: 'unavailable' },
    })
    expect(asOpen(next.state).run).toEqual({ kind: 'unseen' })
    expect(asOpen(next.state).observation.kind).toBe('reconnecting')
  })
  it('不知道到空闲不是一轮结束：不重读列表', () => {
    const before: Workspace = {
      ...INITIAL_WORKSPACE,
      session: open(),
      list: { kind: 'read', issued: 1, page: listPage([]).body },
    }
    const next = stepWorkspace(before, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '1'),
    })
    expect(next.effects).not.toContainEqual({ kind: 'list-sessions', token: 2, cursor: null })
  })
})

describe('取消这一轮', () => {
  it('就绪：没有一轮，不变', () => {
    const state = idle()
    expect(step(state, { kind: 'cancel', controlId: 'k1' }).state).toBe(state)
  })
  it('进行中：转到取消中，带状态帧给的编号发 cancel-run', () => {
    const next = step(running(), { kind: 'cancel', controlId: 'k1' })
    expect(asOpen(next.state).run).toEqual({
      kind: 'cancelling',
      run: 'run_1',
      controlId: 'k1',
      unknown: false,
    })
    expect(next.effects).toEqual([
      { kind: 'cancel-run', session: S, run: 'run_1', controlId: 'k1', urgency: 'graceful' },
    ])
  })
  it('取消中：不发第二次', () => {
    const state = cancelling()
    expect(step(state, { kind: 'cancel', controlId: 'k2' }).effects).toEqual([])
  })
  it('插队与等这一轮结束再发：发出去的请求写明是哪一种', () => {
    for (const how of ['first', 'after'] as const)
      expect(step(running(), { ...send, how }).effects).toMatchObject([{ kind: 'send-input', how }])
    expect(step(running(), send).effects[0]).not.toHaveProperty('how')
  })
  it('取消中再强制停止：用新的控制编号发强制的那一档', () => {
    const next = step(cancelling(), { kind: 'cancel', controlId: 'k2', urgency: 'force' })
    expect(next.effects).toEqual([
      { kind: 'cancel-run', session: S, run: 'run_1', controlId: 'k2', urgency: 'force' },
    ])
    expect(asOpen(next.state).run).toMatchObject({ kind: 'cancelling', controlId: 'k2' })
  })
  it('取消结果未知：再点一次用同一个控制编号', () => {
    const unknown = step(cancelling(), {
      kind: 'cancel-answered',
      session: S,
      controlId: 'k1',
      answer: { outcome: 'uncertain' },
    }).state
    expect(step(unknown, { kind: 'cancel', controlId: 'k9' }).effects).toEqual([
      { kind: 'cancel-run', session: S, run: 'run_1', controlId: 'k1', urgency: 'graceful' },
    ])
  })
  it('成功：requested 仍在取消中，ended 回到就绪', () => {
    const requested = step(cancelling(), {
      kind: 'cancel-answered',
      session: S,
      controlId: 'k1',
      answer: { outcome: 'succeeded', body: { kind: 'requested', controlId: 'k1', run: 'run_1' } },
    })
    expect(asOpen(requested.state).run.kind).toBe('cancelling')
    const wentOn = step(requested.state, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame('run_2', '6'),
    })
    expect(asOpen(wentOn.state).run).toEqual({ kind: 'running', run: 'run_2' })
    const ended = step(cancelling(), {
      kind: 'cancel-answered',
      session: S,
      controlId: 'k1',
      answer: {
        outcome: 'succeeded',
        body: {
          kind: 'ended',
          controlId: 'k1',
          run: 'run_1',
          terminal: {
            outcome: 'cancelled',
            source: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
          },
        },
      },
    })
    expect(asOpen(ended.state).run).toEqual({ kind: 'idle' })
  })
  it('unknown 或 uncertain：取消中且标为未知', () => {
    for (const outcome of ['unknown', 'uncertain'] as const) {
      const next = step(cancelling(), {
        kind: 'cancel-answered',
        session: S,
        controlId: 'k1',
        answer: { outcome },
      })
      expect(asOpen(next.state).run).toMatchObject({ kind: 'cancelling', unknown: true })
      expect(asOpen(next.state).notice?.kind).toBe('unknown')
    }
  })
  it('被拒或没发出：回到进行中，带一句人话', () => {
    for (const answer of [
      { outcome: 'unavailable' },
      { outcome: 'not-found', body: {} },
      { outcome: 'conflict', body: {} },
      { outcome: 'denied' },
    ] as const) {
      const next = step(cancelling(), {
        kind: 'cancel-answered',
        session: S,
        controlId: 'k1',
        answer,
      })
      expect(asOpen(next.state).run).toEqual({ kind: 'running', run: 'run_1' })
      expect(asOpen(next.state).notice).not.toBeNull()
    }
  })
})

describe('观察的帧', () => {
  it('state 帧带 run：就绪转进行中，观察转在连', () => {
    const next = step(open(), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame('run_1', '5'),
    })
    expect(asOpen(next.state).run).toEqual({ kind: 'running', run: 'run_1' })
    expect(asOpen(next.state).observation).toEqual({ kind: 'live', generation: 1 })
  })
  it('state 帧 run 为空：进行中、取消中都回到就绪', () => {
    for (const state of [running(), cancelling()]) {
      const next = step(state, {
        kind: 'frame',
        session: S,
        generation: 1,
        frame: stateFrame(null, '6'),
      })
      expect(asOpen(next.state).run).toEqual({ kind: 'idle' })
    }
  })
  it('取消中收到同一轮的 state 帧：仍在取消中', () => {
    const next = step(cancelling(), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame('run_1', '6'),
    })
    expect(asOpen(next.state).run.kind).toBe('cancelling')
  })
  it('revision 超过读到的位置：读历史；读的时候再变大，读完再读一次', () => {
    const loaded = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'succeeded', body: page([], '3') },
    }).state
    const reading = step(loaded, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame('run_1', '5'),
    })
    expect(reading.effects).toEqual([
      { kind: 'read-history', session: S, token: 2, request: { cursor: null } },
    ])
    const again = step(reading.state, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame('run_1', '7'),
    })
    expect(again.effects).toEqual([])
    const done = step(again.state, {
      kind: 'history-read',
      session: S,
      token: 2,
      answer: { outcome: 'succeeded', body: page([], '5') },
    })
    expect(done.effects).toEqual([
      { kind: 'read-history', session: S, token: 3, request: { cursor: null } },
    ])
  })
  it('历史新不新只看这一轮读取的 upper：读到了就不再读，不看扫描位置', () => {
    const read = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'succeeded', body: page([], '5') },
    }).state
    expect(asOpen(read).content.readThrough).toBe('5')
    for (const revision of ['4', '5'])
      expect(
        step(read, {
          kind: 'frame',
          session: S,
          generation: 1,
          frame: stateFrame('run_1', revision),
        }).effects,
      ).toEqual([])
    expect(
      step(read, { kind: 'frame', session: S, generation: 1, frame: stateFrame('run_1', '6') })
        .effects,
    ).toEqual([{ kind: 'read-history', session: S, token: 2, request: { cursor: null } }])
  })
  it('snapshot 与 delta：进行中的回复按块更新', () => {
    const live = run(
      running(),
      {
        kind: 'frame',
        session: S,
        generation: 1,
        frame: {
          kind: 'snapshot',
          projection: 'model-output-v1',
          value: snapshotTree('1', '1', [['0', '你']]),
        },
      },
      {
        kind: 'frame',
        session: S,
        generation: 1,
        frame: {
          kind: 'delta',
          projection: 'model-output-v1',
          value: deltaTree({ cursor: '1', revision: '1' }, '2', '2', [['0', '你好']]),
        },
      },
    ).state
    expect(asOpen(live).content.live?.blocks).toEqual([
      { kind: 'growing', index: '0', mode: 'append', content: 'text', value: '你好' },
    ])
  })
  it('delta 的基线对不上：不应用，换一代重新观察', () => {
    const next = step(running(), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: {
        kind: 'delta',
        projection: 'model-output-v1',
        value: deltaTree({ cursor: '9', revision: '9' }, '10', '10', [['0', 'x']]),
      },
    })
    expect(asOpen(next.state).content.live).toBeNull()
    expect(asOpen(next.state).observation).toEqual({ kind: 'connecting', generation: 2 })
    expect(next.effects).toEqual([
      { kind: 'stop-observing', generation: 1 },
      { kind: 'observe', session: S, generation: 2 },
    ])
  })
  it('这一轮已经结束：迟到的快照与增量不留进行中的回复，也不重新观察', () => {
    const late = (event: Event) => step(idle(), event)
    const snapshot: Event = {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: {
        kind: 'snapshot',
        projection: 'model-output-v1',
        value: snapshotTree('1', '1', [['0', '你好']]),
      },
    }
    const delta: Event = {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: {
        kind: 'delta',
        projection: 'model-output-v1',
        value: deltaTree({ cursor: '1', revision: '1' }, '2', '2', [['0', '你好']]),
      },
    }
    for (const event of [snapshot, delta]) {
      const next = late(event)
      expect(asOpen(next.state).content.live).toBeNull()
      expect(next.effects).toEqual([])
    }
  })
  const refreshingFrame: Event = {
    kind: 'frame',
    session: S,
    generation: 1,
    frame: { kind: 'refreshing' },
  }
  it('history-read 答 denied 离开 open 时发 stop-observing，不泄漏旧流', () => {
    const opening = step(INITIAL, { kind: 'open-session', session: S })
    const denied = step(opening.state, {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'denied' },
    })
    expect(denied.state.kind).toBe('unavailable')
    expect(denied.effects).toEqual([{ kind: 'stop-observing', generation: 1 }])
  })

  it('已确立的 graceful 取消在 force 升级遇 unavailable 时保持 cancelling，不退回 running', () => {
    const graceful = step(running(), { kind: 'cancel', controlId: 'c1', urgency: 'graceful' }).state
    const confirmed = step(graceful, {
      kind: 'cancel-answered',
      session: S,
      controlId: 'c1',
      answer: { outcome: 'succeeded', body: { kind: 'requested', controlId: 'c1', run: 'run-1' } },
    }).state
    const forced = step(confirmed, { kind: 'cancel', controlId: 'c2', urgency: 'force' }).state
    const failed = step(forced, {
      kind: 'cancel-answered',
      session: S,
      controlId: 'c2',
      answer: { outcome: 'unavailable' },
    }).state
    expect(asOpen(failed).run.kind).toBe('cancelling')
  })

  it('refreshing：这一轮进行中标成「在等内容」；没有进行中的一轮时不标', () => {
    expect(asOpen(step(running(), refreshingFrame).state).content.liveStatus).toEqual({
      kind: 'refreshing',
    })
    const idle = step(open(), refreshingFrame).state
    expect(asOpen(idle).content.liveStatus).toBeNull()
  })
  it('这一轮结束、没有进行中的回复：「在等内容」的标记收掉', () => {
    const waiting = step(running(), refreshingFrame).state
    const ended = step(waiting, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '6'),
    }).state
    expect(asOpen(ended).run).toEqual({ kind: 'idle' })
    expect(asOpen(ended).content.liveStatus).toBeNull()
  })
  it.each([
    ['429', 'limited'],
    ['503', 'failing'],
    [null, 'unreachable'],
  ])('模型服务没接住（状态 %s）：标成在自动再试，再试发出后收掉', (upstreamStatus, why) => {
    const told = (from: State, attempts: object, revision: string) =>
      step(from, {
        kind: 'frame',
        session: S,
        generation: 1,
        frame: { ...stateFrame('run_1', revision), attempts } as never,
      }).state
    const last = { cause: 'upstream-unavailable', upstreamStatus }
    const waiting = told(
      running(),
      { allowed: 8, made: 2, last, notBefore: '2026-12-26T00:00:05Z' },
      '7',
    )
    expect(asOpen(waiting).content.liveStatus).toEqual({ kind: 'asking-again', nth: 3, why })
    const sent = told(waiting, { allowed: 8, made: 3, last, notBefore: null }, '8')
    expect(asOpen(sent).content.liveStatus).toBeNull()
  })
  it('gap：标在进行中的回复上，跟着来的 refreshing 不改它，下一个快照清掉', () => {
    const gap = step(running(), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: { kind: 'gap', reason: 'buffer' },
    }).state
    expect(asOpen(gap).content.liveStatus).toEqual({ kind: 'gap', reason: 'buffer' })
    const refreshing = step(gap, refreshingFrame).state
    expect(asOpen(refreshing).content.liveStatus).toEqual({ kind: 'gap', reason: 'buffer' })
    const fresh = step(refreshing, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: { kind: 'snapshot', projection: 'model-output-v1', value: snapshotTree('1', '1', []) },
    }).state
    expect(asOpen(fresh).content.liveStatus).toBeNull()
  })
  it('作废：旧一代或别的会话的帧不改状态', () => {
    const state = running()
    expect(
      step(state, { kind: 'frame', session: S, generation: 0, frame: stateFrame(null, '9') }).state,
    ).toBe(state)
    expect(
      step(state, { kind: 'frame', session: 'other', generation: 1, frame: stateFrame(null, '9') })
        .state,
    ).toBe(state)
  })
})

describe('观察结束与重连', () => {
  it('denied（结束原因或拒绝）：会话不可用', () => {
    for (const end of [
      { kind: 'ended', reason: 'denied' },
      { kind: 'refused', outcome: 'denied' },
    ] as const) {
      const next = step(running(), { kind: 'observation-ended', session: S, generation: 1, end })
      expect(next.state).toMatchObject({ kind: 'unavailable', notice: { kind: 'refused' } })
    }
  })
  it('aborted：是自己收的，不变', () => {
    const state = running()
    expect(
      step(state, {
        kind: 'observation-ended',
        session: S,
        generation: 1,
        end: { kind: 'aborted' },
      }).state,
    ).toBe(state)
  })
  it('refresh-exhausted、unavailable、uncertain、其他拒绝：观察断开在重连，按退避', () => {
    const ends = [
      { kind: 'ended', reason: 'refresh-exhausted' },
      { kind: 'ended', reason: 'unavailable' },
      { kind: 'unavailable' },
      { kind: 'uncertain' },
      { kind: 'refused', outcome: 'basis-unavailable' },
    ] as const
    for (const end of ends) {
      const next = step(running(), { kind: 'observation-ended', session: S, generation: 1, end })
      expect(asOpen(next.state).observation).toEqual({
        kind: 'reconnecting',
        generation: 2,
        attempt: 1,
      })
      expect(asOpen(next.state).run.kind).toBe('running')
      expect(next.effects).toEqual([
        { kind: 'stop-observing', generation: 1 },
        { kind: 'reconnect-later', session: S, generation: 2, delayMs: 1000 },
      ])
    }
  })
  it('重连中再失败：退避加倍，有上界', () => {
    const first = step(running(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'uncertain' },
    }).state
    const second = step(first, {
      kind: 'observation-ended',
      session: S,
      generation: 2,
      end: { kind: 'uncertain' },
    })
    expect(asOpen(second.state).observation).toEqual({
      kind: 'reconnecting',
      generation: 3,
      attempt: 2,
    })
    expect(second.effects.at(-1)).toMatchObject({ delayMs: 2000 })
    expect(reconnectDelay(10)).toBe(15_000)
  })
  it('到点：同一代重新开观察；第一帧到了转在连', () => {
    const waiting = step(running(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'uncertain' },
    }).state
    const due = step(waiting, { kind: 'reconnect-due', session: S, generation: 2 })
    expect(due.effects).toEqual([{ kind: 'observe', session: S, generation: 2 }])
    const back = step(due.state, {
      kind: 'frame',
      session: S,
      generation: 2,
      frame: stateFrame('run_1', '5'),
    })
    expect(asOpen(back.state).observation).toEqual({ kind: 'live', generation: 2 })
  })
  it('连接回来了：不等退避，换一代马上重开观察，旧一代的到点作废；没在重连时什么都不做', () => {
    const waiting = step(running(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'uncertain' },
    }).state
    const back = step(waiting, { kind: 'back-in-touch' })
    expect(asOpen(back.state).observation).toEqual({ kind: 'connecting', generation: 3 })
    expect(back.effects).toEqual([
      { kind: 'stop-observing', generation: 2 },
      { kind: 'observe', session: S, generation: 3 },
    ])
    expect(step(back.state, { kind: 'reconnect-due', session: S, generation: 2 }).effects).toEqual(
      [],
    )
    const live = running()
    expect(step(live, { kind: 'back-in-touch' })).toEqual({ state: live, effects: [] })
  })
  it('取消结果未知：通知里的钮名与钮上的一字不差', () => {
    const unknown = step(cancelling(), {
      kind: 'cancel-answered',
      session: S,
      controlId: 'k1',
      answer: { outcome: 'uncertain' },
    }).state
    expect(asOpen(unknown).notice).toEqual({
      kind: 'unknown',
      text: '不知道停没停下，可以按「再确认停止」再问一次。',
    })
  })
  it('作废：旧一代的到点不开观察', () => {
    const waiting = step(running(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'uncertain' },
    }).state
    expect(step(waiting, { kind: 'reconnect-due', session: S, generation: 1 }).effects).toEqual([])
  })
})

describe('读历史', () => {
  it('keeps the initial complete snapshot watermark when a newer read completes before rendering', () => {
    const initial = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: page([userEntry('1', '1', 'old')], '1', 'older'),
      },
    }).state
    expect(asOpen(initial).openedThrough).toBe('1')
    const requested = step(initial, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '2'),
    }).state
    const newer = step(requested, {
      kind: 'history-read',
      session: S,
      token: 2,
      answer: {
        outcome: 'succeeded',
        body: page([userEntry('2', '2', 'new')], '2'),
      },
    }).state
    expect(asOpen(newer).openedThrough).toBe('1')
    expect(asOpen(newer).content.readThrough).toBe('2')
  })

  it('打开时只读最新的一页，再多读一页备着：没读到头也停下，记下往前读的游标', () => {
    const next = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: page([userEntry('1', '1', 'hi', 'msg_x')], '1', 'cur-2'),
      },
    })
    expect(next.effects).toEqual([
      { kind: 'read-older', session: S, token: 1, request: { cursor: 'cur-2' } },
    ])
    const state = asOpen(next.state)
    expect(state.content.readThrough).toBe('1')
    expect(state.history.reading).toBeNull()
    expect(state.older).toMatchObject({ cursor: 'cur-2', exhausted: false, reading: 1 })
  })
  it('跟上新内容的读：一页没碰到已有的条目且没读完，接着读下一页', () => {
    const opened = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'succeeded', body: page([userEntry('1', '1', 'old')], '1', 'cur-old') },
    }).state
    const behind = step(opened, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '9'),
    })
    expect(behind.effects).toContainEqual({
      kind: 'read-history',
      session: S,
      token: 2,
      request: { cursor: null },
    })
    const next = step(behind.state, {
      kind: 'history-read',
      session: S,
      token: 2,
      answer: { outcome: 'succeeded', body: page([userEntry('9', '9', 'new')], '9', 'cur-gap') },
    })
    expect(next.effects).toEqual([
      { kind: 'read-history', session: S, token: 2, request: { cursor: 'cur-gap' } },
    ])
    expect(asOpen(next.state).older).toMatchObject({ cursor: 'cur-old' })
  })
  it('读完：条目合并；已提交的输入不再挂着', () => {
    const sent = step(open(), send).state
    const next = step(sent, {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'succeeded', body: page([userEntry('1', '1', '你好', 'msg_x')], '1') },
    })
    const state = asOpen(next.state)
    expect(state.content.entries.map(entry => entry.entryId)).toEqual(['1'])
    expect(state.inputs).toEqual([])
    expect(state.history.reading).toBeNull()
  })
  it('助手消息提交之后：用历史里的那一条替换进行中的那一条', () => {
    const live = run(running(), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: {
        kind: 'snapshot',
        projection: 'model-output-v1',
        value: snapshotTree('1', '1', [['0', '你好']]),
      },
    }).state
    expect(asOpen(live).content.live).not.toBeNull()
    const committed = run(
      live,
      {
        kind: 'history-read',
        session: S,
        token: 1,
        answer: { outcome: 'succeeded', body: page([], '5') },
      },
      { kind: 'frame', session: S, generation: 1, frame: stateFrame('run_1', '6') },
      {
        kind: 'history-read',
        session: S,
        token: 2,
        answer: { outcome: 'succeeded', body: page([assistantEntry('2', '6', '你好！')], '6') },
      },
    ).state
    expect(asOpen(committed).content.live).toBeNull()
    expect(asOpen(committed).content.entries.map(entry => entry.kind)).toEqual([
      'message.assistant',
    ])
  })
  it('助手消息提交之后同一次调用的快照再到：画面上仍只有历史里的那一条', () => {
    const reply = snapshotTree('1', '1', [['0', '你好！']])
    const snapshot = (generation: number, anchor: string): Event => ({
      kind: 'frame',
      session: S,
      generation,
      frame: { kind: 'snapshot', projection: 'model-output-v1', value: reply, anchor },
    })
    const committed = run(
      running(),
      snapshot(1, '4'),
      {
        kind: 'history-read',
        session: S,
        token: 1,
        answer: { outcome: 'succeeded', body: page([], '5') },
      },
      { kind: 'frame', session: S, generation: 1, frame: stateFrame('run_1', '6') },
      {
        kind: 'history-read',
        session: S,
        token: 2,
        answer: { outcome: 'succeeded', body: page([assistantEntry('2', '6', '你好！')], '6') },
      },
    ).state
    const late = step(committed, {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: {
        kind: 'delta',
        projection: 'model-output-v1',
        value: deltaTree({ cursor: '1', revision: '1' }, '2', '2', []),
      },
    })
    expect(late).toEqual({ state: committed, effects: [] })
    const again = run(
      committed,
      { kind: 'frame', session: S, generation: 1, frame: stateFrame('run_1', '7') },
      snapshot(1, '4'),
    ).state
    const shown = conversationItems(asOpen(again).content, true)
    expect(shown.filter(item => item.kind === 'message' && item.role === 'assistant')).toHaveLength(
      1,
    )
  })
  it('denied：会话不可用', () => {
    const next = step(open(), {
      kind: 'history-read',
      session: S,
      token: 1,
      answer: { outcome: 'denied' },
    })
    expect(next.state).toMatchObject({ kind: 'unavailable' })
  })
  it('其他失败：记下读不到，不结束会话', () => {
    for (const answer of [
      { outcome: 'unavailable' },
      { outcome: 'uncertain' },
      { outcome: 'basis-unavailable' },
      { outcome: 'invalid', body: {} },
    ] as const) {
      const next = step(open(), { kind: 'history-read', session: S, token: 1, answer })
      expect(asOpen(next.state).history).toMatchObject({
        reading: null,
        failure: { kind: expect.any(String) },
      })
    }
  })
  it('作废：别的读取编号的答复不改状态', () => {
    const state = open()
    expect(
      step(state, { kind: 'history-read', session: S, token: 9, answer: { outcome: 'denied' } })
        .state,
    ).toBe(state)
  })
})

describe('往前翻页', () => {
  const opened = (next: string | null = 'cur-2'): Open =>
    asOpen(
      step(open(), {
        kind: 'history-read',
        session: S,
        token: 1,
        answer: { outcome: 'succeeded', body: page([userEntry('5', '5', 'latest')], '5', next) },
      }).state,
    )
  const wanted: Event = { kind: 'older-wanted', session: S }
  const older = (token: number, answer: Extract<Event, { kind: 'older-read' }>['answer']) =>
    ({ kind: 'older-read', session: S, token, answer }) as const

  it('打开的那一页还没读完时不往前读', () => {
    expect(step(open(), wanted).effects).toEqual([])
  })

  it('要更早的：预取那一页到了之后，从它留下的游标读一页；已经在读时不再发', () => {
    const prefetched = step(
      opened(),
      older(1, { outcome: 'succeeded', body: page([userEntry('3', '3', 'older')], '5', 'cur-3') }),
    ).state
    expect(asOpen(prefetched).older).toMatchObject({ cursor: 'cur-3', reading: null })
    const asked = step(prefetched, wanted)
    expect(asked.effects).toEqual([
      { kind: 'read-older', session: S, token: 2, request: { cursor: 'cur-3' } },
    ])
    expect(step(asked.state, wanted).effects).toEqual([])
  })

  it('更早的一页到了：接在已有的前面，游标前移，不自己接着读', () => {
    const asked = opened()
    const next = step(
      asked,
      older(1, { outcome: 'succeeded', body: page([userEntry('2', '2', 'older')], '5', 'cur-3') }),
    )
    expect(next.effects).toEqual([])
    const state = asOpen(next.state)
    expect(state.content.entries.map(entry => entry.entryId)).toEqual(['2', '5'])
    expect(state.older).toMatchObject({ cursor: 'cur-3', exhausted: false, reading: null })
    expect(step(next.state, wanted).effects).toEqual([
      { kind: 'read-older', session: S, token: 2, request: { cursor: 'cur-3' } },
    ])
  })

  it('读到会话开头：记下到头了，之后不再读', () => {
    const asked = opened()
    const next = step(
      asked,
      older(1, { outcome: 'succeeded', body: page([userEntry('1', '1', 'first')], '5') }),
    ).state
    expect(asOpen(next).older).toMatchObject({ exhausted: true, reading: null })
    expect(step(next, wanted).effects).toEqual([])
    expect(step(opened(null), wanted).effects).toEqual([])
  })

  it('一页里全是已有的条目：不等人再滑，接着往前读', () => {
    const asked = opened()
    const next = step(
      asked,
      older(1, { outcome: 'succeeded', body: page([userEntry('5', '5', 'latest')], '5', 'cur-3') }),
    )
    expect(next.effects).toEqual([
      { kind: 'read-older', session: S, token: 2, request: { cursor: 'cur-3' } },
    ])
  })

  it('游标被拒（签它的键换了）：从末尾重新往回读', () => {
    const asked = opened()
    const next = step(asked, older(1, { outcome: 'invalid', body: {} }))
    expect(next.effects).toEqual([
      { kind: 'read-older', session: S, token: 2, request: { cursor: null } },
    ])
    const again = step(next.state, older(2, { outcome: 'invalid', body: {} }))
    expect(again.effects).toEqual([])
    expect(asOpen(again.state).older.failure).not.toBeNull()
  })

  it('读不到：记下提示，下次要更早的时用同一个游标再读', () => {
    const asked = opened()
    for (const answer of [
      { outcome: 'unavailable' },
      { outcome: 'uncertain' },
      { outcome: 'basis-unavailable' },
    ] as const) {
      const failed = step(asked, older(1, answer))
      expect(failed.effects).toEqual([])
      expect(asOpen(failed.state).older).toMatchObject({
        reading: null,
        cursor: 'cur-2',
        failure: { kind: 'unavailable', text: '更早的历史暂时读不到，往上滑会再读。' },
      })
      expect(step(failed.state, wanted).effects).toEqual([
        { kind: 'read-older', session: S, token: 2, request: { cursor: 'cur-2' } },
      ])
    }
  })

  it('被拒：会话不可用；别的读取编号或别的会话的答复不改状态', () => {
    const asked = opened()
    expect(step(asked, older(1, { outcome: 'denied' })).state).toMatchObject({
      kind: 'unavailable',
    })
    expect(step(asked, older(7, { outcome: 'denied' })).state).toBe(asked)
    expect(
      step(asked, {
        kind: 'older-read',
        session: 'ses_other',
        token: 1,
        answer: { outcome: 'denied' },
      }).state,
    ).toBe(asked)
    expect(step(asked, { kind: 'older-wanted', session: 'ses_other' }).state).toBe(asked)
    const idle = opened()
    expect(step(idle, { kind: 'older-wanted', session: 'ses_other' })).toEqual({
      state: idle,
      effects: [],
    })
  })
})

describe('不可达与作废的格', () => {
  const events: Event[] = [
    { kind: 'frame', session: S, generation: 1, frame: stateFrame('r', '1') },
    { kind: 'observation-ended', session: S, generation: 1, end: { kind: 'uncertain' } },
    { kind: 'reconnect-due', session: S, generation: 1 },
    { kind: 'history-read', session: S, token: 1, answer: { outcome: 'denied' } },
    { kind: 'cancel', controlId: 'k' },
    { kind: 'cancel-answered', session: S, controlId: 'k', answer: { outcome: 'uncertain' } },
    { kind: 'send-answered', session: S, acceptId: 'a', answer: { outcome: 'uncertain' } },
    { kind: 'send-again', acceptId: 'a' },
    { kind: 'take-back', acceptId: 'a' },
    { kind: 'older-wanted', session: S },
    { kind: 'older-read', session: S, token: 1, answer: { outcome: 'unavailable' } },
  ]
  it('还没有会话、建会话中、会话不可用：会话的事件都不改状态', () => {
    const creating = step(INITIAL, { kind: 'create', createCallId: 'c1' }).state
    const unavailable = step(open(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'ended', reason: 'denied' },
    }).state
    for (const state of [INITIAL, creating, unavailable])
      for (const event of events) expect(step(state, event)).toEqual({ state, effects: [] })
  })
})

describe('打开会话', () => {
  const OTHER = 'ses_2'
  const pick: Event = { kind: 'open-session', session: OTHER }
  const opening = [
    { kind: 'observe', session: OTHER, generation: 1 },
    { kind: 'read-history', session: OTHER, token: 1, request: { cursor: null } },
    { kind: 'read-waiting', session: OTHER, token: 1 },
  ]
  it('还没有会话：和建会话成功走同一条路，开观察，从末尾读历史', () => {
    const next = step(INITIAL, pick)
    expect(next.state).toMatchObject({
      kind: 'open',
      session: OTHER,
      run: { kind: 'unseen' },
      observation: { kind: 'connecting', generation: 1 },
      inputs: [],
    })
    expect(next.effects).toEqual(opening)
    const created = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      {
        kind: 'create-answered',
        createCallId: 'c1',
        answer: { outcome: 'succeeded', body: { session: OTHER, recovered: false } },
      },
    ).state
    expect(next.state).toEqual(created)
  })
  it('建会话的调用在途：不变', () => {
    const sent = step(INITIAL, { kind: 'create', createCallId: 'c1' }).state
    const asking = step(sent, {
      kind: 'create-answered',
      createCallId: 'c1',
      answer: { outcome: 'uncertain' },
    }).state
    for (const state of [sent, asking]) expect(step(state, pick)).toEqual({ state, effects: [] })
  })
  it('建会话仍未知：打开点的那个，之后到的认回作废', () => {
    const unknown = run(
      INITIAL,
      { kind: 'create', createCallId: 'c1' },
      { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'uncertain' } },
      { kind: 'create-confirmed', createCallId: 'c1', answer: { outcome: 'unknown' } },
    ).state
    const next = step(unknown, pick)
    expect(next.state).toMatchObject({ kind: 'open', session: OTHER })
    expect(next.effects).toEqual(opening)
    expect(step(next.state, { kind: 'create-confirm' }).state).toBe(next.state)
  })
  it('就绪、进行中、取消中点别的会话：停掉原会话的观察，新会话从头开始', () => {
    for (const state of [open(), running(), cancelling()]) {
      const next = step(step(state, send).state, pick)
      expect(next.effects).toEqual([{ kind: 'stop-observing', generation: 1 }, ...opening])
      expect(next.state).toMatchObject({ kind: 'open', session: OTHER, inputs: [] })
      expect(asOpen(next.state).content.entries).toEqual([])
      const late = step(next.state, {
        kind: 'send-answered',
        session: S,
        acceptId: 'a1',
        answer: { outcome: 'succeeded', body: { recovered: false } },
      })
      expect(late.state).toBe(next.state)
    }
  })
  it('点的是已经打开的会话：不变', () => {
    const state = running()
    expect(step(state, { kind: 'open-session', session: S })).toEqual({ state, effects: [] })
  })
  it('会话不可用：打开点的那个，同一个会话也重开', () => {
    const unavailable = step(open(), {
      kind: 'observation-ended',
      session: S,
      generation: 1,
      end: { kind: 'ended', reason: 'denied' },
    }).state
    const again = step(unavailable, { kind: 'open-session', session: S })
    expect(again.state).toMatchObject({ kind: 'open', session: S })
    expect(again.effects).toEqual([
      { kind: 'observe', session: S, generation: 1 },
      { kind: 'read-history', session: S, token: 1, request: { cursor: null } },
      { kind: 'read-waiting', session: S, token: 1 },
    ])
  })
})

function list(...events: Parameters<typeof stepList>[1][]): {
  list: SessionList
  effects: unknown[]
} {
  let current = UNREAD
  const effects: unknown[] = []
  for (const event of events) {
    const next = stepList(current, event)
    current = next.list
    effects.push(...next.effects)
  }
  return { list: current, effects }
}

describe('L1–L5 会话列表', () => {
  const A = listed('ses_a', '第一个')
  const B = listed('ses_b', '第二个')
  const C = listed('ses_c', '第三个')
  it('L1 未读：读第一页，cursor 为空，不传 limit', () => {
    const next = stepList(UNREAD, { kind: 'list-load' })
    expect(next.list).toMatchObject({ kind: 'reading', cursor: null, shown: null })
    expect(next.effects).toEqual([{ kind: 'list-sessions', token: 1, cursor: null }])
  })
  it('L3 读首页答 succeeded：用这一页替换', () => {
    const first = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A, B]) },
    )
    const again = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A, B]) },
      { kind: 'list-load' },
      { kind: 'list-read', token: 2, answer: listPage([C]) },
    )
    expect(first.list).toMatchObject({ kind: 'read', page: { sessions: [A, B] } })
    expect(again.list).toMatchObject({ kind: 'read', page: { sessions: [C] } })
  })
  it('L1 读首页时再读：换一个编号重发，旧答复作废', () => {
    const next = list(
      { kind: 'list-load' },
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A]) },
    )
    expect(next.effects).toEqual([
      { kind: 'list-sessions', token: 1, cursor: null },
      { kind: 'list-sessions', token: 2, cursor: null },
    ])
    expect(next.list).toMatchObject({ kind: 'reading', cursor: null })
    const done = stepList(next.list, { kind: 'list-read', token: 2, answer: listPage([B]) })
    expect(done.list).toMatchObject({ kind: 'read', page: { sessions: [B] } })
  })
  it('L1 已读时再读：读首页，照样显示已读到的', () => {
    const read = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A]) },
    ).list
    const next = stepList(read, { kind: 'list-load' })
    expect(next.list).toMatchObject({ kind: 'reading', cursor: null, shown: { sessions: [A] } })
  })
  it('L2 已读且 next 不为空：读下一页；L3 接在后面，不重复', () => {
    const read = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A, B], 'cur-2') },
    ).list
    const more = stepList(read, { kind: 'list-more' })
    expect(more.effects).toEqual([{ kind: 'list-sessions', token: 2, cursor: 'cur-2' }])
    expect(more.list).toMatchObject({
      kind: 'reading',
      cursor: 'cur-2',
      shown: { sessions: [A, B] },
    })
    const done = stepList(more.list, {
      kind: 'list-read',
      token: 2,
      answer: listPage([B, C], null),
    })
    expect(done.list).toEqual({
      kind: 'read',
      issued: 2,
      page: { sessions: [A, B, C], next: null, completeness: 'complete' },
    })
  })
  it('L3 读过的页有一页 partial：列表就是 partial', () => {
    const next = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A], 'cur-2', 'partial') },
      { kind: 'list-more' },
      { kind: 'list-read', token: 2, answer: listPage([B], null, 'complete') },
    )
    expect(next.list).toMatchObject({ kind: 'read', page: { completeness: 'partial' } })
  })
  it('L2 next 为空、读着、未读、读失败：不可达，不变', () => {
    const read = list({ kind: 'list-load' }, { kind: 'list-read', token: 1, answer: listPage([A]) })
    const reading = list({ kind: 'list-load' })
    const failed = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: { outcome: 'basis-unavailable' } },
    )
    for (const state of [UNREAD, read.list, reading.list, failed.list])
      expect(stepList(state, { kind: 'list-more' })).toEqual({ list: state, effects: [] })
  })
  it('L1 读下页时再读首页：下页的答复作废', () => {
    const next = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A], 'cur-2') },
      { kind: 'list-more' },
      { kind: 'list-load' },
      { kind: 'list-read', token: 2, answer: listPage([C]) },
    )
    expect(next.list).toMatchObject({ kind: 'reading', cursor: null, shown: { sessions: [A] } })
  })
  it('L4 denied：读失败，不给重试，不再显示列表项', () => {
    const next = list(
      { kind: 'list-load' },
      { kind: 'list-read', token: 1, answer: listPage([A]) },
      { kind: 'list-load' },
      { kind: 'list-read', token: 2, answer: { outcome: 'denied' } },
    )
    expect(next.list).toMatchObject({
      kind: 'failed',
      retry: false,
      shown: null,
      notice: { kind: 'refused', text: '没有权限，或登录已失效。' },
    })
  })
  it('L5 其他失败：读失败，给重试，照样显示已读到的；重试读第一页', () => {
    for (const answer of [
      { outcome: 'basis-unavailable' },
      { outcome: 'unavailable' },
      { outcome: 'uncertain' },
      { outcome: 'invalid', body: {} },
      { outcome: 'protocol-rejected' },
    ] as const) {
      const next = list(
        { kind: 'list-load' },
        { kind: 'list-read', token: 1, answer: listPage([A], 'cur-2') },
        { kind: 'list-more' },
        { kind: 'list-read', token: 2, answer },
      )
      expect(next.list).toMatchObject({
        kind: 'failed',
        retry: true,
        shown: { sessions: [A] },
        notice: { text: '会话列表暂时读不到。' },
      })
      expect(stepList(next.list, { kind: 'list-load' }).effects).toEqual([
        { kind: 'list-sessions', token: 3, cursor: null },
      ])
    }
  })
  it('L3–L5 作废：未读、已读、读失败里到的答复，以及编号对不上的答复', () => {
    const read = list({ kind: 'list-load' }, { kind: 'list-read', token: 1, answer: listPage([A]) })
    const reading = list({ kind: 'list-load' })
    for (const [state, token] of [
      [UNREAD, 1],
      [read.list, 1],
      [reading.list, 9],
    ] as const)
      expect(stepList(state, { kind: 'list-read', token, answer: listPage([B]) })).toEqual({
        list: state,
        effects: [],
      })
  })
})

describe('按一个工作区列会话：全部会话那一份照旧在', () => {
  const page = (sessions: Parameters<typeof listPage>[0], workspaces?: readonly object[]) => {
    const { outcome, body } = listPage(sessions)
    return { outcome, body: workspaces === undefined ? body : { ...body, workspaces } } as never
  }
  const SHOP = { workspace: 'wsp_shop', name: 'shop' }
  const A = listed('ses_a', '第一个')
  const B = listed('ses_b', '第二个')
  const run = (from: Workspace, ...events: Parameters<typeof stepWorkspace>[1][]) =>
    events.reduce((at, event) => stepWorkspace(at, event).workspace, from)
  const all = run(
    INITIAL_WORKSPACE,
    { kind: 'list-load' },
    { kind: 'list-read', token: 1, answer: page([A, B], [SHOP]) },
  )

  it('记下服务端说的在用的工作区；答复里没说时照旧', () => {
    expect(all.inUse).toEqual({ workspaces: [SHOP], more: false })
    const again = run(
      all,
      { kind: 'list-load' },
      { kind: 'list-read', token: 2, answer: page([A]) },
    )
    expect(again.inUse).toBe(all.inUse)
  })

  it('选一个：另读那个工作区的，全部那一份不动；再读时两份都读，答复各归各的', () => {
    const chosen = stepWorkspace(all, { kind: 'list-narrow', workspace: 'wsp_shop' })
    expect(chosen.effects).toEqual([
      { kind: 'list-sessions', token: 1, cursor: null, within: 'wsp_shop' },
    ])
    expect(chosen.workspace.list).toBe(all.list)
    const read = { kind: 'list-read', token: 1, answer: page([B]), within: 'wsp_shop' } as const
    const narrowed = stepWorkspace(chosen.workspace, read).workspace
    expect(narrowed.narrowed).toMatchObject({ workspace: 'wsp_shop', list: { kind: 'read' } })
    expect(narrowed.list).toBe(all.list)
    const back = stepWorkspace(narrowed, { kind: 'list-back' })
    expect(back.effects).toEqual([
      { kind: 'list-sessions', token: 2, cursor: null },
      { kind: 'list-sessions', token: 2, cursor: null, within: 'wsp_shop' },
    ])
    const late = { ...read, within: 'wsp_other' }
    expect(stepWorkspace(narrowed, late)).toEqual({ workspace: narrowed, effects: [] })
    expect(stepWorkspace(narrowed, { kind: 'list-narrow', workspace: 'wsp_shop' }).effects).toEqual(
      [],
    )
    expect(run(narrowed, { kind: 'list-narrow', workspace: null }).narrowed).toBeNull()
    expect(stepWorkspace(all, read)).toEqual({ workspace: all, effects: [] })
  })
})

describe('按一个工作区列着、已翻到后面几页时后台重读', () => {
  const instant = (text: string) => {
    const parsed = parseInstant(text)
    if (!parsed.ok) throw new Error(text)
    return parsed.value
  }
  const SHOP = 'wsp_shop'
  const row = (at: number) => ({
    ...listed(`ses_${String(at)}`, `第 ${String(at)} 个`),
    lastActivityAt: instant(`2027-01-01T00:00:0${String(9 - at)}Z`),
  })
  const page = (from: number, to: number, next: string | null, without: number[] = []) => {
    const rows = Array.from({ length: to - from }, (_, at) => from + at)
    const kept = rows.filter(at => !without.includes(at)).map(row)
    return listPage(kept, next) as never
  }
  const within = { within: SHOP } as const
  const idsOf = ({ narrowed }: Workspace) => {
    const list = narrowed?.list
    if (list?.kind !== 'read') throw new Error(String(list?.kind))
    return list.page.sessions.map(each => each.session)
  }
  const twoPages = [
    { kind: 'list-narrow', workspace: SHOP },
    { kind: 'list-read', token: 1, answer: page(0, 3, 'c1'), ...within },
    { kind: 'list-more', ...within },
    { kind: 'list-read', token: 2, answer: page(3, 6, 'c2'), ...within },
  ] as const
  const at = twoPages.reduce(
    (from: Workspace, event) => stepWorkspace(from, event).workspace,
    INITIAL_WORKSPACE,
  )

  it.each(['list-changed', 'list-back'] as const)(
    '%s：读到原来那么长才换上，换走的不在了，其间照旧画着原来的',
    kind => {
      expect(idsOf(at)).toHaveLength(6)
      const asked = stepWorkspace(at, { kind })
      expect(asked.effects).toContainEqual({
        kind: 'list-sessions',
        token: 3,
        cursor: null,
        ...within,
      })
      const answer = page(0, 3, 'd1', [])
      const first = stepWorkspace(asked.workspace, {
        kind: 'list-read',
        token: 3,
        answer,
        ...within,
      })
      expect(first.effects).toEqual([{ kind: 'list-sessions', token: 4, cursor: 'd1', ...within }])
      expect(first.workspace.narrowed?.list).toMatchObject({ kind: 'reading', unasked: true })
      expect(first.workspace.narrowed?.list).toMatchObject({ shown: { sessions: { length: 6 } } })
      const second = stepWorkspace(first.workspace, {
        kind: 'list-read',
        token: 4,
        answer: page(3, 7, 'd2', [4]),
        ...within,
      })
      expect(second.effects).toEqual([])
      expect(idsOf(second.workspace)).toEqual([
        'ses_0',
        'ses_1',
        'ses_2',
        'ses_3',
        'ses_5',
        'ses_6',
      ])
      expect(second.workspace.narrowed?.list).toMatchObject({ page: { next: 'd2' } })
    },
  )

  it('换走又换回来：先前没回来的答复不当成这一次的', () => {
    const [chosen, first] = [twoPages[0], twoPages[1]]
    const all = { kind: 'list-narrow', workspace: null } as const
    const going = [chosen, first, twoPages[2], all].reduce(
      (from: Workspace, event) => stepWorkspace(from, event).workspace,
      INITIAL_WORKSPACE,
    )
    const back = stepWorkspace(going, chosen)
    expect(back.effects).toEqual([{ kind: 'list-sessions', token: 3, cursor: null, ...within }])
    for (const late of [first, twoPages[3]])
      expect(stepWorkspace(back.workspace, late).workspace).toBe(back.workspace)
    const read = stepWorkspace(back.workspace, { ...first, token: 3, answer: page(0, 2, null) })
    expect(idsOf(read.workspace)).toEqual(['ses_0', 'ses_1'])
  })

  it('读到一半又变了：读完这一趟再读一趟；没有更多时短了也换上', () => {
    const asked = stepWorkspace(at, { kind: 'list-changed' }).workspace
    const half = stepWorkspace(asked, {
      kind: 'list-read',
      token: 3,
      answer: page(0, 3, 'd1'),
      ...within,
    }).workspace
    const again = stepWorkspace(half, { kind: 'list-changed' }).workspace
    const done = stepWorkspace(again, {
      kind: 'list-read',
      token: 4,
      answer: page(3, 4, null),
      ...within,
    })
    expect(done.effects).toEqual([{ kind: 'list-sessions', token: 5, cursor: null, ...within }])
    const last = stepWorkspace(done.workspace, {
      kind: 'list-read',
      token: 5,
      answer: page(0, 2, null),
      ...within,
    })
    expect(idsOf(last.workspace)).toEqual(['ses_0', 'ses_1'])
  })
})

describe('活动之后重读列表；列表与会话互不干扰', () => {
  function workspace(state: State): Workspace {
    return {
      ...INITIAL_WORKSPACE,
      session: state,
      list: { kind: 'read', issued: 1, page: listPage([]).body },
    }
  }
  const reload = { kind: 'list-sessions', token: 2, cursor: null }
  it('挂上：读第一页', () => {
    expect(stepWorkspace(INITIAL_WORKSPACE, { kind: 'list-load' }).effects).toEqual([
      { kind: 'list-sessions', token: 1, cursor: null },
    ])
  })
  it('活动 建会话成功 （R2）：重读第一页', () => {
    const creating = workspace(step(INITIAL, { kind: 'create', createCallId: 'c1' }).state)
    const created = stepWorkspace(creating, {
      kind: 'create-answered',
      createCallId: 'c1',
      answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
    })
    expect(created.effects).toContainEqual(reload)
    const asking = workspace(
      run(
        INITIAL,
        { kind: 'create', createCallId: 'c1' },
        { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'uncertain' } },
      ).state,
    )
    const confirmed = stepWorkspace(asking, {
      kind: 'create-confirmed',
      createCallId: 'c1',
      answer: { outcome: 'succeeded', body: { session: S } },
    })
    expect(confirmed.effects).toContainEqual(reload)
  })
  it('活动 建会话仍未知时点一项：重读第一页，由列表说明建没建成', () => {
    const unknown = workspace(
      run(
        INITIAL,
        { kind: 'create', createCallId: 'c1' },
        { kind: 'create-answered', createCallId: 'c1', answer: { outcome: 'uncertain' } },
        { kind: 'create-confirmed', createCallId: 'c1', answer: { outcome: 'unknown' } },
      ).state,
    )
    expect(
      stepWorkspace(unknown, { kind: 'open-session', session: 'ses_2' }).effects,
    ).toContainEqual(reload)
  })
  it('活动 输入受理：重读第一页', () => {
    const sending = workspace(step(open(), send).state)
    const accepted = stepWorkspace(sending, {
      kind: 'send-answered',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'succeeded', body: { recovered: false } },
    })
    expect(accepted.effects).toEqual([reload])
    const confirming = workspace(
      run(open(), send, {
        kind: 'send-answered',
        session: S,
        acceptId: 'a1',
        answer: { outcome: 'uncertain' },
      }).state,
    )
    const confirmed = stepWorkspace(confirming, {
      kind: 'send-confirmed',
      session: S,
      acceptId: 'a1',
      answer: { outcome: 'succeeded', body: {} },
    })
    expect(confirmed.effects).toEqual([reload])
  })
  it('活动 一轮结束：重读第一页', () => {
    const ended = stepWorkspace(workspace(running()), {
      kind: 'frame',
      session: S,
      generation: 1,
      frame: stateFrame(null, '5'),
    })
    expect(ended.effects).toContainEqual(reload)
    const cancelled = stepWorkspace(workspace(cancelling()), {
      kind: 'cancel-answered',
      session: S,
      controlId: 'k1',
      answer: {
        outcome: 'succeeded',
        body: {
          kind: 'ended',
          controlId: 'k1',
          run: 'run_1',
          terminal: {
            outcome: 'cancelled',
            source: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
          },
        },
      },
    })
    expect(cancelled.effects).toEqual([reload])
  })
  it('不是活动的转移不重读：一轮开始、作废的答复、换会话、没受理', () => {
    const idle = workspace(open())
    for (const [state, event] of [
      [idle, { kind: 'frame', session: S, generation: 1, frame: stateFrame('run_1', '0') }],
      [
        idle,
        {
          kind: 'create-answered',
          createCallId: 'c0',
          answer: { outcome: 'succeeded', body: { session: S, recovered: false } },
        },
      ],
      [idle, { kind: 'open-session', session: 'ses_2' }],
      [workspace(running()), { kind: 'cancel', controlId: 'k1' }],
      [
        workspace(step(open(), send).state),
        { kind: 'send-answered', session: S, acceptId: 'a1', answer: { outcome: 'unavailable' } },
      ],
    ] as const)
      expect(stepWorkspace(state, event).effects).not.toContainEqual(
        expect.objectContaining({ kind: 'list-sessions' }),
      )
  })
  it('列表读失败：已打开的会话一点不变', () => {
    const session = running()
    const reading = stepWorkspace(workspace(session), { kind: 'list-load' }).workspace
    for (const answer of [{ outcome: 'denied' }, { outcome: 'basis-unavailable' }] as const) {
      const next = stepWorkspace(reading, { kind: 'list-read', token: 2, answer })
      expect(next.workspace.session).toBe(session)
      expect(next.workspace.list.kind).toBe('failed')
      expect(next.effects).toEqual([])
    }
  })
  it('打开会话走会话那条轴，列表不变', () => {
    const before = workspace(open())
    const next = stepWorkspace(before, { kind: 'open-session', session: 'ses_2' })
    expect(next.workspace.list).toBe(before.list)
    expect(next.workspace.session).toMatchObject({ kind: 'open', session: 'ses_2' })
    expect(next.effects).toEqual([
      { kind: 'stop-observing', generation: 1 },
      { kind: 'observe', session: 'ses_2', generation: 1 },
      { kind: 'read-history', session: 'ses_2', token: 1, request: { cursor: null } },
      { kind: 'read-waiting', session: 'ses_2', token: 1 },
    ])
  })
})
