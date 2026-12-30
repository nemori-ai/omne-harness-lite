// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { GoalDriver } from '../src/model/goal-driver.ts'
import { GoalPanel } from '../src/view/goal-panel.tsx'
import { fakeClient, goalOf, SESSION, TENANT } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })

async function shown(read?: unknown) {
  const fake = fakeClient()
  if (read !== undefined) fake.script.read = read as never
  const driver = new GoalDriver({ client: fake.client, tenant: TENANT, session: SESSION })
  const view = render(<GoalPanel driver={driver} />)
  await settle()
  fake.streams[0]!.push()
  await settle()
  fake.calls.length = 0
  return { ...fake, driver, view }
}
const reading = (goal: unknown) => ({ outcome: 'succeeded', body: { goal } })
const button = (name: string) => screen.getByRole('button', { name })
const namesOf = (calls: readonly [string, unknown][]) => calls.map(([name]) => name)

describe('the goal panel', () => {
  it('shows how the goal stands, what is still short by number, the formal body, what the agent says and where each revision came from', async () => {
    const { view } = await shown()
    const text = view.container.textContent ?? ''
    expect(text).toContain('处理中用了 3 轮')
    expect(text).not.toContain('修订')
    const cellsOf = (row: Element) => [...row.children].map(cell => cell.textContent)
    const [head, ...rows] = [...view.container.querySelectorAll('.goal-gap tr')]
    expect([...head!.querySelectorAll('th')].map(cell => cell.textContent)).toEqual([
      '编号',
      '应当',
      '怎样判',
      '读数',
      '来源',
    ])
    expect(rows.map(cellsOf)).toEqual([
      ['A1', '用例全过', '', '证据显示没做到自述：在做 · 还差三条', '判定'],
      ['预算', '20 轮剩 17', '', '用了 3 轮', '系统读的'],
    ])
    const body = screen.getByRole('button', { name: '正文' })
    expect(body.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(body)
    expect(body.getAttribute('aria-expanded')).toBe('true')
    expect(view.container.querySelector('.goal-body h2')?.textContent).toBe('目的')
    expect(view.container.querySelector('.goal-body')?.textContent).toContain('[A1] 用例全过')
    const told = screen.getByRole('heading', { name: 'agent 记的进展' }).nextElementSibling
    expect([...told!.querySelectorAll('li')].map(item => item.textContent)).toEqual([
      'dist/report.html',
      '先量再改',
    ])
    expect(text).toContain('agent 起草 · 在确认卡片上确认 · ')
    expect(text).not.toContain('server-entry')
    const when = view.container.querySelector('.goal-list time')
    expect(when?.getAttribute('datetime')).toBe('2026-11-25T00:00:01.000Z')
    expect(when?.parentElement?.hasAttribute('title')).toBe(false)
    expect(text).toContain('把首页降下来')
    expect(view.container.querySelector('tr[data-open="yes"]')?.textContent).toContain('A1')
    expect(
      view.container.querySelector('[data-omne-part], section')?.getAttribute('aria-label'),
    ).toBe('目标')
  })

  it('says of each criterion how it is judged, reads one whose batch is out as 在查, and names who read it', async () => {
    const goal = goalOf()
    const [first, ...rest] = goal.gap
    const examined = {
      ...first,
      reading: '在取证',
      source: null,
      verification: 'examination',
      reader: 'examiner',
      value: 'gathering',
    }
    const { view } = await shown(reading({ ...goal, gap: [examined, ...rest] }))
    const row = view.container.querySelector('tr[data-reading="gathering"]')
    expect(row?.textContent).toBe('A1用例全过查验动手在查自述：在做 · 还差三条查验的一方')
    expect(view.container.textContent).not.toContain('在取证')
    cleanup()
    const judged = { ...first, verification: 'judge', reader: 'judge', value: 'fails' }
    const other = await shown(reading({ ...goal, gap: [judged, ...rest] }))
    expect(other.view.container.querySelector('tbody tr')?.textContent).toBe(
      'A1用例全过判定读证据证据显示没做到自述：在做 · 还差三条判定',
    )
    cleanup()
    const told = {
      ...examined,
      value: 'fails',
      reading: '没做到',
      short: '按右键蛇不转向，走了三局都一样',
    }
    const noted = await shown(reading({ ...goal, gap: [told, ...rest] }))
    const cells = [
      ...(noted.view.container.querySelector('tbody tr')?.querySelectorAll('td') ?? []),
    ]
    expect(cells.map(cell => cell.textContent)).toEqual([
      'A1',
      '用例全过按右键蛇不转向，走了三局都一样',
      '查验动手',
      '没做到自述：在做 · 还差三条',
      '查验的一方',
    ])
  })

  it('opens the session that examines for the goal, where there is one and somewhere to go', async () => {
    const examiner = 'e'.repeat(64)
    const fake = fakeClient()
    fake.script.read = reading({ ...goalOf(), examiner }) as never
    const driver = new GoalDriver({ client: fake.client, tenant: TENANT, session: SESSION })
    const opened: string[] = []
    const view = render(
      <GoalPanel driver={driver} onOpenSession={session => opened.push(session)} />,
    )
    await settle()
    fake.streams[0]!.push()
    await settle()
    fireEvent.click(button('打开查验会话'))
    expect(opened).toEqual([examiner])
    view.unmount()
    cleanup()
    await shown(reading({ ...goalOf(), examiner }))
    expect(screen.queryByRole('button', { name: '打开查验会话' })).toBeNull()
    cleanup()
    await shown()
    expect(screen.queryByRole('button', { name: '打开查验会话' })).toBeNull()
  })

  it("shows which decision model judges this session only when the server tells it: the session's own choice, or what the tenant set", async () => {
    const none = await shown()
    expect(none.view.container.querySelector('.goal-judge')).toBeNull()
    cleanup()
    const fake = fakeClient()
    const models = ['openai/gpt-6-luna-decisions', 'typesafe/jev-1.14']
    fake.judge.read = { outcome: 'succeeded', body: { model: null, models } }
    const driver = new GoalDriver({ client: fake.client, tenant: TENANT, session: SESSION })
    const view = render(<GoalPanel driver={driver} />)
    await settle()
    fake.streams[0]!.push()
    await settle()
    const row = view.container.querySelector('.goal-judge')
    expect(row?.textContent).toContain('判定用的型号')
    expect(row?.textContent).toContain('跟随设置')
    expect(screen.getByRole('combobox', { name: '这段会话判定用的型号' })).toBeTruthy()
    fake.judge.read = { outcome: 'succeeded', body: { model: 'typesafe/jev-1.14', models } }
    await act(() => driver.read())
    expect(view.container.querySelector('.goal-judge')?.textContent).toContain('typesafe/jev-1.14')
  })

  it('says there is none and how to set one, and says as it is when the goal cannot be read', async () => {
    const none = await shown(reading(null))
    expect(none.view.container.textContent).toContain('这段会话没有目标。在对话里敲 /goal')
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    const denied = await shown({ outcome: 'denied' })
    expect(denied.view.container.textContent).toContain('这个会话不在了，或你不能看它的目标。')
    expect(screen.getByRole('alert')).toBeTruthy()
    cleanup()
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    cleanup()
    const away = await shown({ outcome: 'basis-unavailable' })
    expect(away.view.container.textContent).toContain('目标现在读不出，稍后再试。')
    away.script.read = reading(goalOf()) as never
    fireEvent.click(button('重试'))
    await settle()
    expect(namesOf(away.calls)).toContain('read-goal')
    expect(away.view.container.textContent).toContain('处理中用了 3 轮')
  })

  it('pauses a goal in progress and resumes a paused one, naming the goal it shows', async () => {
    const { calls, script } = await shown()
    expect(screen.queryByRole('button', { name: '恢复目标' })).toBeNull()
    fireEvent.click(button('暂停目标'))
    await settle()
    expect(calls[0]).toMatchObject(['command-goal', { generation: 1, command: { kind: 'pause' } }])
    expect(document.querySelector('.goal-head')?.textContent).toContain('已暂停你停的 · 用了')
    script.command = reading(goalOf()) as never
    fireEvent.click(button('恢复目标'))
    await settle()
    expect(calls[1]).toMatchObject(['command-goal', { command: { kind: 'resume' } }])
    expect(document.querySelector('.goal-head')?.textContent).toContain('处理中用了')
  })

  it('cancels only after the person confirms, and says what cancelling does first', async () => {
    const { calls } = await shown()
    fireEvent.click(button('取消目标'))
    expect(calls).toEqual([])
    expect(document.body.textContent).toContain('不算成功也不算失败。正在跑的这一轮不会停。')
    fireEvent.click(screen.getAllByRole('button', { name: '取消目标' }).at(-1)!)
    await settle()
    expect(calls[0]).toMatchObject(['command-goal', { command: { kind: 'cancel' } }])
  })

  it('offers settling by an exit only when that exit paused the goal, and names it in the command', async () => {
    const stalled = await shown(
      reading(goalOf({ status: 'paused', pause: { by: 'verdict', row: 7, exit: null } })),
    )
    expect(stalled.view.container.textContent).toContain('已暂停没有新的进展 · 用了')
    expect(screen.queryByRole('button', { name: /收场/u })).toBeNull()
    cleanup()
    const { calls } = await shown(
      reading(goalOf({ status: 'paused', pause: { by: 'verdict', row: 5, exit: 'X2' } })),
    )
    fireEvent.click(button('照 X2 收场'))
    expect(document.body.textContent).toContain('之后不能恢复')
    fireEvent.click(screen.getAllByRole('button', { name: '照 X2 收场' }).at(-1)!)
    await settle()
    expect(calls[0]).toMatchObject([
      'command-goal',
      { command: { kind: 'settle-by-exit', exit: 'X2' } },
    ])
  })

  it('a goal that used up its budget says so, and goes on by the press that gives it more', async () => {
    const pause = { by: 'verdict', row: 3, exit: 'X1', spent: 'rounds', says: '都用了。' } as const
    const { calls, view, script } = await shown(
      reading(goalOf({ status: 'paused', rounds: 20, pause })),
    )
    expect(view.container.querySelector('.goal-head')?.textContent).toContain('预算用完了')
    expect(view.container.querySelector('.goal-why')?.textContent).toBe('都用了。')
    expect(screen.queryByRole('button', { name: '恢复目标' })).toBeNull()
    expect(button('照 X1 收场')).toBeTruthy()
    const more = screen.getByLabelText<HTMLInputElement>('再给多少轮')
    expect(more.value).toBe('10')
    fireEvent.change(more, { target: { value: '0' } })
    expect((button('接着做') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(more, { target: { value: '15' } })
    script.write = reading(goalOf({ revision: 2, rounds: 20 })) as never
    fireEvent.click(button('接着做'))
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject(['write-goal', { proposal: { kind: 'revise', goesOn: true } }])
    expect(JSON.stringify(calls[0])).toContain('35')
    expect(view.container.querySelector('.goal-why')).toBeNull()
    expect(screen.queryByRole('form', { name: '加预算' })).toBeNull()
  })

  it('sends nothing for an amount that is not one, and offers none where nobody attends', async () => {
    const pause = { by: 'verdict', row: 3, exit: 'X1', spent: 'rounds' } as const
    const held = goalOf({ status: 'paused', rounds: 20, pause })
    const { calls } = await shown(reading(held))
    fireEvent.change(screen.getByLabelText('再给多少轮'), { target: { value: '0' } })
    fireEvent.submit(screen.getByRole('form', { name: '加预算' }))
    await settle()
    expect(calls).toEqual([])
    cleanup()
    await shown(reading(goalOf({ status: 'paused', rounds: 20, pause, attendance: 'unattended' })))
    expect(screen.queryByRole('form', { name: '加预算' })).toBeNull()
  })

  it('once it holds more it is resumed as any other; a refusal that names the budget is said as such', async () => {
    const pause = { by: 'verdict', row: 3, exit: 'X1', says: '预算加过了。' } as const
    const { script } = await shown(reading(goalOf({ status: 'paused', pause })))
    expect(screen.queryByRole('form', { name: '加预算' })).toBeNull()
    const because = 'budget-used-up'
    script.command = { outcome: 'conflict', body: { reason: 'not-its-cause', because } }
    fireEvent.click(button('恢复目标'))
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('先加预算才能接着做')
  })

  it('raises the budget by a direct edit: the exit is replaced by its number, and the panel shows the goal as written', async () => {
    const { calls, driver } = await shown()
    fireEvent.click(button('改目标'))
    fireEvent.change(screen.getByLabelText('X1 的上限（轮）'), { target: { value: '30' } })
    fireEvent.click(button('改成这样'))
    await settle()
    expect(namesOf(calls)).toEqual(['write-goal'])
    expect(JSON.stringify(calls)).not.toContain('goesOn')
    expect(screen.queryByRole('form', { name: '改目标' })).toBeNull()
    expect(driver.getState().goal?.state.revision).toBe(2)
    expect(document.body.textContent).not.toContain('修订')
  })

  it('sends nothing when nothing was changed or a limit is not a number, and says which', async () => {
    const { calls } = await shown()
    fireEvent.click(button('改目标'))
    fireEvent.click(button('改成这样'))
    expect(screen.getByRole('alert').textContent).toContain('没有改动')
    fireEvent.change(screen.getByLabelText('X1 的上限（轮）'), { target: { value: 'many' } })
    fireEvent.click(button('改成这样'))
    expect(screen.getByRole('alert').textContent).toContain('X1 的数要写成正整数')
    await settle()
    expect(calls).toEqual([])
  })

  it('keeps the form open and shows what the server found wrong beside the entry', async () => {
    const { script } = await shown()
    script.write = {
      outcome: 'invalid',
      body: { issues: [{ entry: 'A1', field: 'statement', problem: '不能是空的' }] },
    }
    fireEvent.click(button('改目标'))
    fireEvent.change(screen.getByLabelText('A1 的陈述'), { target: { value: '改了' } })
    fireEvent.click(button('改成这样'))
    await settle()
    expect(screen.getByRole('form', { name: '改目标' })).toBeTruthy()
    const alerts = screen
      .getAllByRole('alert')
      .map(alert => alert.textContent)
      .join('|')
    expect(alerts).toContain('A1 statement：不能是空的')
    expect(alerts).toContain('正文不合格，没有写下。')
    fireEvent.click(button('不改了'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('is read only where nobody attends, and has no actions once the goal is settled, however it ended', async () => {
    const job = await shown(reading(goalOf({ attendance: 'unattended' })))
    expect(job.view.container.textContent).toContain(
      '这个会话无人值守，目标由建它的一方管，这里只读。',
    )
    expect(screen.getAllByRole('button').map(found => found.textContent)).toEqual(['正文'])
    cleanup()
    const ended = await shown(
      reading(
        goalOf({ status: 'settled', outcome: { kind: 'exit', exit: 'X1', counts: 'failure' } }),
      ),
    )
    expect(ended.view.container.querySelector('.goal-head')?.textContent).toContain(
      '失败照退出 X1 收场，算没做成 · 用了',
    )
    expect(ended.view.container.querySelector('.goal-head')?.textContent).not.toContain('达成')
    expect(screen.getAllByRole('button').map(found => found.textContent)).toEqual(['正文'])
  })

  it('says what a refused command was refused for', async () => {
    const { script } = await shown()
    script.command = { outcome: 'conflict', body: { reason: 'nobody-attends' } }
    fireEvent.click(button('暂停目标'))
    await settle()
    expect(screen.getByRole('alert').textContent).toContain(
      '这个会话无人值守，它的目标只能由建它的一方改。',
    )
    fireEvent.click(button('关闭'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stops watching when it is taken off the screen', async () => {
    const { view, streams } = await shown()
    view.unmount()
    expect(streams[0]!.signal.aborted).toBe(true)
  })
})

describe("what is the person's to say", () => {
  const [judged, ...rest] = goalOf().gap
  const theirs = {
    ...judged!,
    id: 'A2',
    ought: '我看过，好看',
    reading: '没有证据',
    source: null,
    ref: null,
    verification: 'person',
    short: '别的行都成立后，等人在目标面板上确认',
  }
  const waiting = (state: Parameters<typeof goalOf>[0] = {}, row: object = {}) =>
    reading({ ...goalOf(state), gap: [judged, { ...theirs, ...row }, ...rest] })

  it('a criterion of theirs is confirmed where it stands', async () => {
    const { calls } = await shown(waiting())
    fireEvent.click(button('A2 成立'))
    await settle()
    expect(calls).toEqual([
      ['attest-goal', expect.objectContaining({ criterion: 'A2', holds: true, note: null })],
    ])
    expect(calls[0]?.[1]).toMatchObject({ generation: 1, session: SESSION })
  })

  it('or they say what is missing, and may think better of it', async () => {
    const { calls } = await shown(waiting())
    fireEvent.click(button('A2 没做到'))
    fireEvent.click(button('先不说'))
    fireEvent.click(button('A2 没做到'))
    const field = screen.getByRole('textbox', { name: '哪里没做到' })
    fireEvent.change(field, { target: { value: ' 太暗了 ' } })
    fireEvent.click(button('告诉它'))
    await settle()
    expect(calls).toEqual([
      ['attest-goal', expect.objectContaining({ criterion: 'A2', holds: false, note: '太暗了' })],
    ])
  })

  it.each([
    ['it was read already', waiting({}, { open: false })],
    ['nobody attends the session', waiting({ attendance: 'unattended' })],
    ['the goal is over', waiting({ status: 'settled', outcome: { kind: 'cancelled' } })],
    ['somebody else reads it', waiting({}, { verification: 'judge' })],
  ])('there is nothing to say when %s', async (_name, read) => {
    await shown(read)
    expect(screen.queryByRole('button', { name: 'A2 成立' })).toBeNull()
  })
})

it('a goal that broke off says how often, and when it goes on by itself', async () => {
  const at = new Date(2026, 11, 1, 9, 5).toISOString()
  const once = await shown(reading({ ...goalOf(), again: { times: 1, at } }))
  expect(once.view.container.textContent).toContain('中断了，09:05 自己接着做')
  cleanup()
  const twice = await shown(reading({ ...goalOf(), again: { times: 2, at } }))
  expect(twice.view.container.textContent).toContain('连着中断了 2 次，09:05 自己接着做')
})
