import { describe, expect, it } from 'vitest'
import {
  INITIAL,
  keyOf,
  step,
  type Event,
  type Row,
  type State,
} from '../src/model/settings-machine.ts'
import { ordinaryView, permissionView } from './fixtures/views.ts'

const VIEW = permissionView()
const KEY = keyOf(VIEW)
const TARGET = { owner: VIEW.owner, item: VIEW.item }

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

function listed(): State {
  return run(
    INITIAL,
    { kind: 'read-list' },
    {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [VIEW], next: null, completeness: 'complete' },
      },
    },
  ).state
}

function rowIn(state: State): Row {
  if (state.list.kind !== 'read') throw new Error(`list is ${state.list.kind}`)
  const row = state.list.rows.find(candidate => candidate.key === KEY)
  if (row === undefined) throw new Error('no row')
  return row
}

function submitting(): State {
  return run(listed(), { kind: 'set', key: KEY, pick: 'auto', operation: 'op-1' }).state
}

const SENT_SET = {
  operation: 'op-1',
  expectedRevision: '1',
  request: { kind: 'set', pick: 'auto' },
} as const

function confirming(): State {
  return run(submitting(), {
    kind: 'write-answered',
    key: KEY,
    operation: 'op-1',
    answer: { outcome: 'unknown' },
  }).state
}

function stillUnknown(): State {
  return run(confirming(), {
    kind: 'write-answered',
    key: KEY,
    operation: 'op-1',
    answer: { outcome: 'uncertain' },
  }).state
}

describe('一项的键', () => {
  it('同名的项，归属不同就是两项：两个独立归属只差提供者也分得开，资产与独立也分得开', () => {
    const independent = (providerId: string) =>
      keyOf({
        ...VIEW,
        owner: { kind: 'independent', providerId, definitionId: 'environment' },
      })
    expect(independent('calendar')).not.toBe(independent('schedule'))
    expect(independent('calendar')).not.toBe(KEY)
    expect(independent('calendar')).toBe(independent('calendar'))
  })
})

describe('整张表', () => {
  it('挂上：读中，列出第一页', () => {
    const { state, effects } = run(INITIAL, { kind: 'read-list' })
    expect(state.list.kind).toBe('reading')
    expect(effects).toEqual([{ kind: 'list', token: 1, after: null }])
  })

  it('读中、已读时再挂上不变', () => {
    const reading = run(INITIAL, { kind: 'read-list' }).state
    expect(step(reading, { kind: 'read-list' }).state).toBe(reading)
    const read = listed()
    expect(step(read, { kind: 'read-list' }).state).toBe(read)
  })

  it('读失败时点「重试」：从第一页重读，旧的读取编号作废', () => {
    const failed = run(
      INITIAL,
      { kind: 'read-list' },
      { kind: 'list-answered', token: 1, answer: { outcome: 'basis-unavailable' } },
    ).state
    const { state, effects } = run(failed, { kind: 'read-list' })
    expect(effects).toEqual([{ kind: 'list', token: 2, after: null }])
    const late = step(state, {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [VIEW], next: null, completeness: 'complete' },
      },
    })
    expect(late.state).toBe(state)
  })

  it('有 next：收下这一页，按 next 读下一页', () => {
    const { state, effects } = run(
      INITIAL,
      { kind: 'read-list' },
      {
        kind: 'list-answered',
        token: 1,
        answer: {
          outcome: 'succeeded',
          body: { items: [VIEW], next: 'p2', completeness: 'complete' },
        },
      },
    )
    expect(state.list).toMatchObject({ kind: 'reading', rows: [{ key: KEY }] })
    expect(effects).toContainEqual({ kind: 'list', token: 1, after: 'p2' })
  })

  it('next 为空：已读；有一页 partial 就标不全', () => {
    const second = permissionView({ item: 'other' })
    const { state } = run(
      INITIAL,
      { kind: 'read-list' },
      {
        kind: 'list-answered',
        token: 1,
        answer: {
          outcome: 'succeeded',
          body: { items: [VIEW], next: 'p2', completeness: 'partial' },
        },
      },
      {
        kind: 'list-answered',
        token: 1,
        answer: {
          outcome: 'succeeded',
          body: { items: [second], next: null, completeness: 'complete' },
        },
      },
    )
    expect(state.list).toMatchObject({ kind: 'read', partial: true })
    if (state.list.kind !== 'read') throw new Error('not read')
    expect(state.list.rows.map(row => row.view.item)).toEqual(['call-permission', 'other'])
  })

  it.each([
    { outcome: 'denied' },
    { outcome: 'not-visible', body: {} },
    { outcome: 'conflict', body: {} },
    { outcome: 'basis-unavailable' },
    { outcome: 'protocol-rejected' },
    { outcome: 'unavailable' },
    { outcome: 'uncertain' },
  ] as const)('列出答 $outcome：读失败，带一句话', answer => {
    const { state } = run(
      INITIAL,
      { kind: 'read-list' },
      { kind: 'list-answered', token: 1, answer },
    )
    expect(state.list.kind).toBe('failed')
    if (state.list.kind !== 'failed') return
    expect(state.list.notice.text.length).toBeGreaterThan(0)
  })

  it('denied 写「没有权限，或登录已失效」', () => {
    const { state } = run(
      INITIAL,
      { kind: 'read-list' },
      { kind: 'list-answered', token: 1, answer: { outcome: 'denied' } },
    )
    expect(state.list).toMatchObject({
      kind: 'failed',
      notice: { text: '没有权限，或登录已失效。' },
    })
  })
})

describe('别处改了：重读整张表', () => {
  const OTHER = permissionView({ item: 'other-permission' })
  const page = (items: readonly unknown[], next: string | null = null) => ({
    outcome: 'succeeded' as const,
    body: { items: items as never, next, completeness: 'complete' as const },
  })
  const refreshing = (state: State) => {
    const changed = run(state, { kind: 'changed' })
    const token = state.issued + 1
    expect(changed.effects).toEqual([{ kind: 'list', token, after: null }])
    return { state: changed.state, token }
  }

  it('没读过、读不出：从头读', () => {
    expect(run(INITIAL, { kind: 'changed' }).state.list.kind).toBe('reading')
    const failed = run(
      INITIAL,
      { kind: 'read-list' },
      { kind: 'list-answered', token: 1, answer: { outcome: 'denied' } },
    ).state
    expect(run(failed, { kind: 'changed' }).effects).toEqual([
      { kind: 'list', token: 2, after: null },
    ])
  })

  it('正在读时又变了几次：不另发，只记一笔；读完再读一次，只一次', () => {
    const reading = run(INITIAL, { kind: 'read-list' }).state
    const marked = run(reading, { kind: 'changed' }, { kind: 'changed' }, { kind: 'changed' })
    expect(marked.effects).toEqual([])
    expect(marked.state.list).toMatchObject({ kind: 'reading', token: 1, stale: true })
    const answered = run(marked.state, { kind: 'list-answered', token: 1, answer: page([VIEW]) })
    expect(answered.effects).toEqual([{ kind: 'list', token: 2, after: null }])
    expect(rowIn(answered.state)).toMatchObject({ key: KEY })
  })

  it('重读正在跑时又变了几次：读完它再读一次', () => {
    const { state, token } = refreshing(listed())
    const marked = run(state, { kind: 'changed' }, { kind: 'changed' })
    expect(marked.effects).toEqual([])
    const answered = run(marked.state, { kind: 'list-answered', token, answer: page([VIEW]) })
    expect(answered.effects).toEqual([{ kind: 'list', token: token + 1, after: null }])
    const done = run(answered.state, {
      kind: 'list-answered',
      token: token + 1,
      answer: page([VIEW]),
    })
    expect(done.effects).toEqual([])
    expect(done.state.list).toMatchObject({ kind: 'read' })
  })

  it('已读：重读时各行照旧能用，读完换成新的一张表', () => {
    const { state, token } = refreshing(listed())
    expect(rowIn(state)).toEqual(rowIn(listed()))
    const paged = run(state, { kind: 'list-answered', token, answer: page([OTHER], 'next') })
    expect(paged.effects).toEqual([{ kind: 'list', token, after: 'next' }])
    const done = run(paged.state, { kind: 'list-answered', token, answer: page([VIEW]) }).state
    expect(done.list).toMatchObject({ kind: 'read', partial: false })
    if (done.list.kind !== 'read') return
    expect(done.list.rows.map(row => row.key)).toEqual([keyOf(OTHER), KEY])
    expect(done.list.refresh).toBeUndefined()
  })

  it('不再出现的项随之消失', () => {
    const { state, token } = refreshing(listed())
    const done = run(state, { kind: 'list-answered', token, answer: page([]) }).state
    expect(done.list).toEqual({ kind: 'read', rows: [], partial: false })
  })

  it('重读期间一行的写照旧答复；读完这一行仍带着它的写', () => {
    const { state, token } = refreshing(submitting())
    const answered = run(state, {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'unknown' },
    }).state
    expect(rowIn(answered).write).toMatchObject({ kind: 'unknown', confirming: true })
    const done = run(answered, { kind: 'list-answered', token, answer: page([VIEW]) }).state
    expect(rowIn(done).write).toEqual(rowIn(answered).write)
  })

  it('重读读不出：照实说，不把上一次读到的当成现在的，也不显示成空', () => {
    const { state, token } = refreshing(listed())
    const failed = run(state, {
      kind: 'list-answered',
      token,
      answer: { outcome: 'basis-unavailable' },
    }).state
    expect(failed.list).toEqual({
      kind: 'failed',
      notice: { kind: 'refused', text: '暂时读不到需要的信息，稍后再试。' },
    })
  })
})

describe('一项', () => {
  it('闲时点「设置」：交，带这一项的修订号与挑选', () => {
    const { state, effects } = run(listed(), {
      kind: 'set',
      key: KEY,
      pick: 'auto',
      operation: 'op-1',
    })
    expect(rowIn(state).write).toEqual({ kind: 'submitting', sent: SENT_SET })
    expect(effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent: SENT_SET }])
  })

  it('交、认、疑、重时点「设置」不变', () => {
    for (const state of [submitting(), confirming(), stillUnknown()])
      expect(step(state, { kind: 'set', key: KEY, pick: 'deny', operation: 'op-2' }).state).toBe(
        state,
      )
    const rereading = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { revision: '2' } },
    }).state
    expect(step(rereading, { kind: 'clear', key: KEY, operation: 'op-2' }).state).toBe(rereading)
  })

  it('闲时交一个普通值：交，带这一项的修订号与值；结果未知时原样再送同一个值', () => {
    const value = { kind: 'string', value: 'Asia/Shanghai' } as const
    const sent = { operation: 'op-1', expectedRevision: '1', request: { kind: 'set-value', value } }
    const { state, effects } = run(listed(), {
      kind: 'set-value',
      key: KEY,
      value,
      operation: 'op-1',
    })
    expect(rowIn(state).write).toEqual({ kind: 'submitting', sent })
    expect(effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent }])
    const unknown = run(state, {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'unknown' },
    })
    expect(rowIn(unknown.state).write).toMatchObject({ kind: 'unknown', confirming: true, sent })
    expect(unknown.effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent }])
    expect(step(state, { kind: 'set-value', key: KEY, value, operation: 'op-2' }).state).toBe(state)
  })

  it('set-secret 确认时 describe 失败：复位 confirming 为 false，不再把确认锁死', () => {
    const start = run(listed(), {
      kind: 'set-secret',
      key: KEY,
      operation: 'op-sec',
      secret: 'secret',
    })
    const unknown = run(start.state, {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-sec',
      answer: { outcome: 'unknown' },
    })
    const confirming = step(unknown.state, { kind: 'confirm', key: KEY })
    const describe = confirming.effects.find(e => e.kind === 'describe')
    if (describe?.kind !== 'describe') throw new Error('expected describe')
    const failed = run(confirming.state, {
      kind: 'describe-answered',
      key: KEY,
      token: describe.token,
      answer: { outcome: 'basis-unavailable' },
    })
    expect(rowIn(failed.state).write).toMatchObject({ kind: 'unknown', confirming: false })
  })

  it('闲时点「清除」：交，带这一项的修订号', () => {
    const { state, effects } = run(listed(), { kind: 'clear', key: KEY, operation: 'op-1' })
    const sent = { operation: 'op-1', expectedRevision: '1', request: { kind: 'clear' } }
    expect(rowIn(state).write).toEqual({ kind: 'submitting', sent })
    expect(effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent }])
  })

  it('写答 succeeded：成功，重读这一项', () => {
    const { state, effects } = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { revision: '2' } },
    })
    const row = rowIn(state)
    expect(row.write).toEqual({ kind: 'succeeded', change: 'written', sent: SENT_SET })
    expect(row.read).toEqual({ kind: 'reading', token: 2 })
    expect(effects).toEqual([{ kind: 'describe', key: KEY, token: 2, target: TARGET }])
  })

  it('认回答 succeeded：同交', () => {
    const { state } = run(confirming(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { revision: '2' } },
    })
    expect(rowIn(state).write).toEqual({ kind: 'succeeded', change: 'written', sent: SENT_SET })
    expect(rowIn(state).read.kind).toBe('reading')
  })

  it('别的操作编号的答复作废', () => {
    const state = submitting()
    const late = step(state, {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-0',
      answer: { outcome: 'succeeded', body: { revision: '2' } },
    })
    expect(late.state).toBe(state)
  })

  it('写答 no-change：成功（无变化），不重读', () => {
    const { state, effects } = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'no-change', body: {} },
    })
    expect(rowIn(state)).toMatchObject({
      read: { kind: 'read' },
      write: { kind: 'succeeded', change: 'no-change', sent: SENT_SET },
    })
    expect(effects).toEqual([])
  })

  it('写答 conflict：被拒，一句原因，重读这一项', () => {
    const { state, effects } = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'conflict', body: {} },
    })
    const row = rowIn(state)
    expect(row.write).toMatchObject({
      kind: 'refused',
      notice: { text: expect.stringContaining('在别处改过了') },
    })
    expect(row.read.kind).toBe('reading')
    expect(effects).toEqual([{ kind: 'describe', key: KEY, token: 2, target: TARGET }])
  })

  it.each([
    ['locked', '被上层锁定'],
    ['out-of-bound', '越过了上层允许的范围'],
    ['prohibited-above', '上层已经主动禁止'],
    ['not-a-source', '这一层不能配这一项'],
  ] as const)('写答 not-writable（%s）：被拒，按原因写', (reason, text) => {
    const { state, effects } = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'not-writable', body: { reason } },
    })
    expect(rowIn(state).write).toMatchObject({
      kind: 'refused',
      notice: { text: expect.stringContaining(text) },
    })
    expect(effects).toEqual([])
  })

  it.each(['invalid', 'not-visible'] as const)('写答 %s：被拒', outcome => {
    const { state } = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome, body: {} },
    })
    expect(rowIn(state).write.kind).toBe('refused')
  })

  it.each(['denied', 'basis-unavailable', 'protocol-rejected', 'unavailable'] as const)(
    '交时写答 %s：被拒',
    outcome => {
      const { state, effects } = run(submitting(), {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome },
      })
      expect(rowIn(state).write.kind).toBe('refused')
      expect(effects).toEqual([])
    },
  )

  it.each(['denied', 'basis-unavailable', 'protocol-rejected', 'unavailable'] as const)(
    '认回答 %s：仍未知，不写成失败',
    outcome => {
      const { state, effects } = run(confirming(), {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome },
      })
      expect(rowIn(state).write).toMatchObject({
        kind: 'unknown',
        confirming: false,
        sent: SENT_SET,
      })
      expect(effects).toEqual([])
    },
  )

  it.each(['unknown', 'uncertain'] as const)(
    '交时写答 %s：认，原样再送同一次，不发新的一次',
    outcome => {
      const { state, effects } = run(submitting(), {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome },
      })
      expect(rowIn(state).write).toEqual({
        kind: 'unknown',
        sent: SENT_SET,
        confirming: true,
        notice: { kind: 'unknown', text: '结果未知，正在确认。' },
      })
      expect(effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent: SENT_SET }])
    },
  )

  it('认回又答 unknown：疑，不再自动送', () => {
    const { state, effects } = run(confirming(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'unknown' },
    })
    expect(rowIn(state).write).toMatchObject({ kind: 'unknown', confirming: false })
    expect(effects).toEqual([])
  })

  it('疑时迟到的答复作废', () => {
    const state = stillUnknown()
    expect(
      step(state, {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome: 'no-change', body: {} },
      }).state,
    ).toBe(state)
  })

  it('疑时点「再确认一次」：认，原样再送同一次', () => {
    const { state, effects } = run(stillUnknown(), { kind: 'confirm', key: KEY })
    expect(rowIn(state).write).toMatchObject({ kind: 'unknown', confirming: true, sent: SENT_SET })
    expect(effects).toEqual([{ kind: 'write', key: KEY, target: TARGET, sent: SENT_SET }])
  })

  it('别的列点「再确认一次」不变', () => {
    for (const state of [listed(), submitting(), confirming()])
      expect(step(state, { kind: 'confirm', key: KEY }).state).toBe(state)
  })

  it('查看答 succeeded：闲，按读到的视图重画（清除之后显示外层来的值）', () => {
    const cleared = permissionView({
      revision: '3',
      own: null,
      effective: { kind: 'value', value: 'ask', source: 'organization' },
    })
    const { state } = run(
      listed(),
      { kind: 'clear', key: KEY, operation: 'op-1' },
      {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome: 'succeeded', body: { revision: '3' } },
      },
      {
        kind: 'describe-answered',
        key: KEY,
        token: 2,
        answer: { outcome: 'succeeded', body: { item: cleared } },
      },
    )
    const row = rowIn(state)
    expect(row.read).toEqual({ kind: 'read' })
    expect(row.view).toBe(cleared)
    expect(row.write).toMatchObject({ kind: 'succeeded', change: 'written' })
  })

  it('旧读取编号的答复作废', () => {
    const rereading = run(submitting(), {
      kind: 'write-answered',
      key: KEY,
      operation: 'op-1',
      answer: { outcome: 'conflict', body: {} },
    }).state
    const late = step(rereading, {
      kind: 'describe-answered',
      key: KEY,
      token: 1,
      answer: { outcome: 'succeeded', body: { item: VIEW } },
    })
    expect(late.state).toBe(rereading)
  })

  it('查看答别的：败，带一句话', () => {
    const { state } = run(
      submitting(),
      {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome: 'conflict', body: {} },
      },
      { kind: 'describe-answered', key: KEY, token: 2, answer: { outcome: 'denied' } },
    )
    expect(rowIn(state).read).toEqual({
      kind: 'failed',
      notice: { kind: 'refused', text: '没有权限，或登录已失效。' },
    })
  })

  it('败时点这一项的「重试」：重，发查看', () => {
    const failed = run(
      submitting(),
      {
        kind: 'write-answered',
        key: KEY,
        operation: 'op-1',
        answer: { outcome: 'conflict', body: {} },
      },
      { kind: 'describe-answered', key: KEY, token: 2, answer: { outcome: 'basis-unavailable' } },
    ).state
    const { state, effects } = run(failed, { kind: 'retry-row', key: KEY })
    expect(rowIn(state).read).toEqual({ kind: 'reading', token: 3 })
    expect(effects).toEqual([{ kind: 'describe', key: KEY, token: 3, target: TARGET }])
  })

  it('闲时点「重试」不变', () => {
    const state = listed()
    expect(step(state, { kind: 'retry-row', key: KEY }).state).toBe(state)
  })
})

describe('the items of one asset share its revision', () => {
  const SIBLING = { ...VIEW, item: 'other-item' }
  const ELSEWHERE = ordinaryView()
  const three = (): State =>
    run(
      INITIAL,
      { kind: 'read-list' },
      {
        kind: 'list-answered',
        token: 1,
        answer: {
          outcome: 'succeeded',
          body: { items: [VIEW, SIBLING, ELSEWHERE], next: null, completeness: 'complete' },
        },
      },
    ).state
  const described = (effects: unknown[]) =>
    effects.flatMap(effect =>
      (effect as { kind: string }).kind === 'describe' ? [(effect as { key: string }).key] : [],
    )

  it('a write that lands or meets a conflict reads again every item of the same asset, not of another', () => {
    for (const answer of [
      { outcome: 'succeeded', body: { revision: '2' } },
      { outcome: 'conflict', body: {} },
    ] as const) {
      const { effects } = run(
        three(),
        { kind: 'set', key: KEY, pick: 'auto', operation: 'op-1' },
        { kind: 'write-answered', key: KEY, operation: 'op-1', answer: answer as never },
      )
      expect(described(effects)).toEqual([KEY, keyOf(SIBLING)])
    }
  })
})
