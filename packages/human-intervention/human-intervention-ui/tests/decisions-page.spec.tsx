// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import { CardsHub, DecisionsPage } from '../src/index.ts'
import { extensionItem, page, questionItem, releaseItem, rowedItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const OTHER_SESSION = 'ses_fedcba9876543210'

const hubOf = (fake: FakeClient) => new CardsHub({ client: fake.client })

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function answer(
  fake: FakeClient,
  operation: Parameters<FakeClient['next']>[0],
  value: unknown,
) {
  const call = await fake.next(operation)
  call.answer(value)
  await settle()
  return call
}

async function listed(
  items: readonly HumanInterventionCardItem[] = [rowedItem()],
): Promise<FakeClient> {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant={TENANT} />)
  await answer(fake, 'list-cards', page(items))
  return fake
}

type Scope = ReturnType<typeof within>

const shownCard = (): Scope => within(screen.getByRole('article'))

const section = (title: string): Scope => within(screen.getByRole('article', { name: title }))

/** Chooses an answer: an option row, the always-there line for one's own words, or the link 不回答这一题 beside it. */
const choose = (scope: Scope, label: string) => {
  if (label === '用自己的话回答') fireEvent.pointerDown(scope.getByRole('textbox'))
  else if (label === '不回答这一题')
    fireEvent.click(scope.getByRole('button', { name: '不回答这一题' }))
  else fireEvent.click(scope.getByRole('radio', { name: label }))
}

const write = (scope: Scope, text: string) =>
  fireEvent.change(scope.getByRole('textbox'), { target: { value: text } })

const words = (scope: Scope, text: string) => {
  choose(scope, '用自己的话回答')
  write(scope, text)
}

const submitButton = () =>
  screen.getByRole('button', { name: /^(提交|再交一次)$/u }) as HTMLButtonElement

const titled = (title: string, cardId: string): HumanInterventionCardItem => {
  const item = rowedItem(cardId)
  return { ...item, card: { ...item.card, question: { ...item.card.question, title } } }
}

const DECIDED = (item: HumanInterventionCardItem) => ({
  outcome: 'succeeded',
  body: {
    kind: 'decided',
    decisionRef: {
      card: item.card.ref,
      decisionId: 'd',
      submission: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
    },
    revision: '4',
    delivery: 'pending',
  },
})

it('V1 打开时只列当前租户待定的卡：一页一百张', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant={TENANT} />)
  const call = await fake.next('list-cards')
  expect(call.body).toMatchObject({
    filter: { states: ['pending'] },
    cursor: null,
    limit: 100,
  })
  expect(encodeTenantText((call.body as { tenant: TenantId }).tenant)).toBe(TENANT)
  expect(screen.getByText('正在读取……')).toBeTruthy()
})

it('P0 部位都在各自的元素上：页、组、纸、卡、标题、作答、纸底、提交', async () => {
  await listed()
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('human-intervention.page')).toHaveLength(1)
  expect(on('human-intervention.page')[0]?.classList.contains('hitl-decisions')).toBe(true)
  expect(on('human-intervention.page.group')[0]?.classList.contains('place-block')).toBe(true)
  expect(on('human-intervention.paper')[0]?.classList.contains('hitl-paper')).toBe(true)
  expect(on('human-intervention.paper.card')[0]?.tagName).toBe('ARTICLE')
  expect(on('human-intervention.paper.card.title')[0]?.textContent).toBe('用哪个分支发布？')
  expect(on('human-intervention.paper.card.answer')[0]?.classList.contains('hitl-answer')).toBe(
    true,
  )
  expect(on('human-intervention.paper.foot')[0]?.classList.contains('hitl-foot')).toBe(true)
  expect(on('human-intervention.paper.foot.submit')[0]?.textContent).toBe('提交')
  expect(on('human-intervention.paper.foot.actions')[0]?.classList.contains('hitl-actions')).toBe(
    true,
  )
})

it('P0 读不懂租户的那一页也带页的部位', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant="not-a-tenant" />)
  await settle()
  expect(document.querySelectorAll('[data-omne-part="human-intervention.page"]')).toHaveLength(1)
})

it('V2 问题卡是纸上的一节：种类行写谁在问，标题、说明，作答是一组选择行，下面一行始终在的文本框，旁边是「不回答这一题」；没有题号条', async () => {
  await listed()
  const question = shownCard()
  const kind = question.getByText('Agent 在问你').closest('.hitl-kind') as HTMLElement
  expect(kind.dataset['waiting']).toBe('true')
  expect(kind.textContent).toBe('Agent 在问你')
  expect(question.queryByText('需要你回答')).toBeNull()
  expect(question.getByRole('heading', { name: '用哪个分支发布？' }).dataset['face']).toBe(
    'reading',
  )
  expect(question.getByText('有两个候选分支。')).toBeTruthy()
  expect(question.queryByText(/Ask/)).toBeNull()
  expect(question.getByRole('radiogroup', { name: '作答' })).toBeTruthy()
  expect(
    question.getAllByRole('radio').map((radio: HTMLElement) => radio.getAttribute('aria-checked')),
  ).toEqual(['false', 'false'])
  for (const label of ['主干', '下一版'])
    expect(question.getByRole('radio', { name: label })).toBeTruthy()
  expect(question.queryByRole('button', { name: '自己写，或不回答' })).toBeNull()
  expect(question.getByRole('textbox', { name: '用自己的话回答' })).toBeTruthy()
  expect(question.getByRole('button', { name: '不回答这一题' }).getAttribute('aria-pressed')).toBe(
    'false',
  )
  expect(
    question.getByRole('radio', { name: '主干' }).getAttribute('aria-describedby'),
  ).toBeTruthy()
  expect(submitButton().disabled).toBe(true)
  expect(screen.queryByRole('button', { name: /还差|另有/ })).toBeNull()
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(document.querySelectorAll('.hitl-paper')).toHaveLength(1)
})

it('V2b 选中「不回答这一题」时它下面写卡写明的跳过后果；没有选项的卡文本框直接在，「不回答这一题」是链接钮', async () => {
  const bare = questionItem('card-bare')
  const fake = await listed([
    questionItem(),
    {
      ...bare,
      card: {
        ...bare.card,
        question: { ...bare.card.question, title: '没有选项', options: [] },
      },
    },
  ])
  const question = section('用哪个分支发布？')
  const consequence = () =>
    question.getByText('跳过之后这一轮按没有回答继续。').closest('[data-expand]')
  expect(consequence()?.getAttribute('data-open')).toBe('false')
  choose(question, '不回答这一题')
  expect(consequence()?.getAttribute('data-open')).toBe('true')
  const open = section('没有选项')
  expect(open.queryByRole('radio', { hidden: true })).toBeNull()
  expect(open.getByRole('button', { name: '不回答这一题' }).dataset['variant']).toBe('link')
  write(open, '自己写')
  fireEvent.click(submitButton())
  expect((await fake.next('submit-reply')).body).toMatchObject({ reply: { kind: 'decline' } })
})

it('V3 扩展卡：种类行写「拓展件在问你」；选「不回答这一题」交 decline', async () => {
  const base = extensionItem()
  const fake = await listed([base])
  expect(shownCard().getByText('拓展件在问你').closest('.hitl-kind')).not.toBeNull()
  choose(shownCard(), '不回答这一题')
  fireEvent.click(submitButton())
  expect((await fake.next('submit-reply')).body).toMatchObject({
    reply: { kind: 'decline' },
    card: base.card.ref,
  })
})

it('V4 选一个选项提交：带修订号；决定了就去掉卡，这一组收起，再取列表', async () => {
  const fake = await listed()
  choose(shownCard(), '主干')
  expect(submitButton().disabled).toBe(false)
  fireEvent.click(submitButton())
  const call = await fake.next('submit-reply')
  expect(call.body).toMatchObject({
    expectedRevision: '3',
    reply: { kind: 'selection', optionId: 'main' },
    card: questionItem().card.ref,
  })
  await settle()
  expect(screen.getByRole('status', { name: '正在提交' })).toBeTruthy()
  call.answer(DECIDED(questionItem()))
  await settle()
  expect(screen.queryByRole('heading', { name: '用哪个分支发布？' })).toBeNull()
  expect(document.querySelector('.hitl-paper')).toBeNull()
  await answer(fake, 'list-cards', page([]))
  expect(screen.getByText('待答的问题会在这里等你。')).toBeTruthy()
})

it('V5 用自己的话：在始终在的文本框里写字就是选它，写了字才算答，只写空白不算', async () => {
  const fake = await listed()
  const question = shownCard()
  choose(question, '主干')
  words(question, '   ')
  expect(question.queryByRole('radio', { checked: true })).toBeNull()
  expect(question.getByRole('textbox').closest('.hitl-field')?.getAttribute('data-chosen')).toBe(
    'true',
  )
  expect(submitButton().disabled).toBe(true)
  write(question, '先发主干')
  fireEvent.click(submitButton())
  expect((await fake.next('submit-reply')).body).toMatchObject({
    reply: { kind: 'text', text: '先发主干' },
  })
})

it('V5b 改选一行，文本框留着、写下的字留着；点回文本框又选回自己的话；只发选中的那一个', async () => {
  const fake = await listed()
  const question = shownCard()
  const field = () => question.getByRole('textbox') as HTMLTextAreaElement
  words(question, '先发主干')
  choose(question, '主干')
  expect(field().value).toBe('先发主干')
  expect(field().closest('.hitl-field')?.getAttribute('data-chosen')).toBe('false')
  choose(question, '用自己的话回答')
  expect(field().value).toBe('先发主干')
  expect(field().closest('.hitl-field')?.getAttribute('data-chosen')).toBe('true')
  expect(question.queryByRole('radio', { checked: true })).toBeNull()
  choose(question, '下一版')
  fireEvent.click(submitButton())
  expect((await fake.next('submit-reply')).body).toMatchObject({
    reply: { kind: 'selection', optionId: 'next' },
  })
})

it('V6 结果未知：同一份正文认回，认回之前这一题不能再交；仍未知时可以再确认', async () => {
  const fake = await listed()
  choose(shownCard(), '主干')
  fireEvent.click(submitButton())
  const submit = await answer(fake, 'submit-reply', { outcome: 'unknown' })
  const query = await fake.next('query-submit-reply')
  expect(query.body).toEqual(submit.body)
  expect(screen.getByText('结果未知，正在确认。')).toBeTruthy()
  const kind = shownCard().getByText('结果不明').closest('.hitl-kind') as HTMLElement
  expect(kind.dataset['waiting']).toBe('false')
  expect(shownCard().queryByText('需要你回答')).toBeNull()
  expect(
    screen
      .getByText('结果未知，正在确认。')
      .closest('[data-inline-notice]')
      ?.getAttribute('data-tone'),
  ).toBe('neutral')
  expect(submitButton().disabled).toBe(true)
  query.answer({ outcome: 'unknown' })
  await settle()
  expect(screen.getByText('结果仍未知：这次确认没有说出原来那次提交了没有。')).toBeTruthy()
  expect(submitButton().disabled).toBe(true)
  fireEvent.click(shownCard().getByRole('button', { name: '再确认一次' }))
  expect((await fake.next('query-submit-reply')).body).toEqual(submit.body)
})

it('V7 被拒：这一题写明原因，填的还在，可以再提交', async () => {
  const fake = await listed()
  choose(shownCard(), '主干')
  fireEvent.click(submitButton())
  await answer(fake, 'submit-reply', { outcome: 'basis-unavailable' })
  expect(screen.getByText('服务端暂时读不出需要的依据，这一题没有记上。稍后再试。')).toBeTruthy()
  expect(shownCard().getByRole('radio', { checked: true })).toBeTruthy()
  expect(submitButton().disabled).toBe(false)
})

it('V8 读不出：显示原因与「重试」，重试再取一次', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant={TENANT} />)
  await answer(fake, 'list-cards', { outcome: 'basis-unavailable' })
  expect(screen.getByText('服务端暂时读不出需要的依据，稍后再试。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await answer(fake, 'list-cards', page([]))
  expect(screen.getByText('待答的问题会在这里等你。')).toBeTruthy()
})

it('V9 页上没有「刷新」：列表随观察自己更新，没有帧就不再取', async () => {
  const fake = await listed([])
  await settle()
  expect(screen.queryByRole('button', { name: '刷新' })).toBeNull()
  expect(fake.calls.filter(call => call.operation === 'list-cards')).toHaveLength(1)
})

it('V10 列表不全时说出来', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant={TENANT} />)
  await answer(fake, 'list-cards', page([], null, 'partial'))
  expect(screen.getByText('有的来源暂时读不到，列表可能不全。')).toBeTruthy()
})

it('V11 读不出当前账户，重新登录再试：说明，不发请求', async () => {
  const fake = createFakeClient()
  render(<DecisionsPage hub={hubOf(fake)} tenant="not-a-tenant" />)
  await settle()
  expect(screen.getByText('读不出当前账户，这一页打不开。重新登录再试。')).toBeTruthy()
  expect(fake.calls).toHaveLength(0)
  expect(fake.observations).toHaveLength(0)
})

it('V12 一帧来了就重读，新的卡出现', async () => {
  const fake = await listed([])
  expect(fake.observations[0]!.open).toMatchObject({ tenant: expect.anything() })
  fake.observations[0]!.frame()
  await settle()
  await answer(fake, 'list-cards', page([questionItem()]))
  expect(screen.getByRole('heading', { name: '用哪个分支发布？' })).toBeTruthy()
})

it('V12b 这一题在别处答了：人写了字的那一节留着，写「已在别处答了」与填过的字，不能再交，按「知道了」去掉；没写字的直接收起', async () => {
  const a = titled('第一问', 'card-a')
  const b = titled('第二问', 'card-b')
  const fake = await listed([a, b])
  words(section('第一问'), '我想想，先留着吧')
  fake.observations[0]!.frame()
  await settle()
  await answer(fake, 'list-cards', page([]))
  const read = await fake.next('read-card')
  expect(read.body).toMatchObject({ card: a.card.ref })
  expect(screen.queryByRole('article', { name: '第二问' })).toBeNull()
  const closed = section('第一问')
  expect(closed.getByText('已关闭')).toBeTruthy()
  expect(closed.getByText('这次提问已经关掉。')).toBeTruthy()
  const decision = {
    ref: DECIDED(a).body.decisionRef,
    reply: { kind: 'selection', optionId: 'main' },
    basisRef: 'basis',
    commitReceipt: 'receipt',
  }
  const card = { ...a.card, kind: 'decided', decision, delivery: { kind: 'pending' } }
  read.answer({ outcome: 'succeeded', body: { item: { ...a, card } } })
  await settle()
  expect(closed.getByText('已在别处答了。你写的字还在，按「知道了」收起。')).toBeTruthy()
  expect(closed.queryByText(/没有采用/)).toBeNull()
  expect(closed.getByText('你填的是「我想想，先留着吧」。')).toBeTruthy()
  expect(closed.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('button', { name: '提交' })).toBeNull()
  fireEvent.click(closed.getByRole('button', { name: '知道了' }))
  expect(screen.queryByRole('article')).toBeNull()
})

it('V13 更新断了：说正在重连；被拒：说没有权限接收更新', async () => {
  const fake = await listed([])
  fake.observations[0]!.end({ kind: 'unavailable' })
  await settle()
  expect(screen.getByText('更新暂时连不上，列表可能不是最新的，正在重连。')).toBeTruthy()
  cleanup()
  const other = await listed([])
  other.observations[0]!.end({ kind: 'refused', outcome: 'denied' })
  await settle()
  expect(screen.getByText('没有权限接收更新，或登录已失效。')).toBeTruthy()
  expect(screen.queryByText('更新暂时连不上，列表可能不是最新的，正在重连。')).toBeNull()
})

it('V14 一段对话一块：每块一张纸、一个纸底；没有会话的收在最后；只摊开头一块，收着的写它问什么、另有几件', async () => {
  const elsewhere = (cardId: string): HumanInterventionCardItem => ({
    ...questionItem(cardId),
    origin: { kind: 'tool', sessionRef: OTHER_SESSION, toolCallRef: cardId },
  })
  await listed([extensionItem(), questionItem(), elsewhere('card-8'), elsewhere('card-9')])
  const groups = screen.getAllByRole('region')
  expect(groups.map(group => [group.getAttribute('aria-label'), group.dataset['state']])).toEqual([
    ['一个会话', 'open'],
    ['一个会话', 'closed'],
    ['不属于哪段对话', 'closed'],
  ])
  expect(document.body.textContent).not.toMatch(/ses_/u)
  for (const group of groups) {
    expect(group.querySelectorAll('.hitl-paper')).toHaveLength(1)
    expect(group.querySelectorAll('.hitl-foot')).toHaveLength(1)
  }
  expect(groups.map(group => group.querySelector('.place-block-line')?.textContent)).toEqual([
    undefined,
    '用哪个分支发布？　另有 1 件',
    '发布窗口开着吗？',
  ])
  expect(within(groups[1]!).getByLabelText('2 件等你')).toBeTruthy()
})

it('V14b 最近问的那段对话在前；看着的时候来了新的，已在屏上的不换次序；名字认得的才有去那段对话的钮', async () => {
  const from = (session: string, minute: number): HumanInterventionCardItem => ({
    ...titled(`${session} 的问题`, `card-${session}`),
    origin: { kind: 'tool', sessionRef: session, toolCallRef: 'call-1' },
    askedAt: `2026-12-01T08:0${minute}:00.000Z`,
  })
  const names = new Map([
    ['a', '甲'],
    ['b', '乙'],
    ['c', '丙'],
  ])
  const source = { read: async () => names }
  const went: string[] = []
  const fake = createFakeClient()
  render(
    <DecisionsPage
      hub={hubOf(fake)}
      tenant={TENANT}
      titles={{ get: () => source, subscribe: () => () => undefined }}
      openPlace={place => went.push(place)}
    />,
  )
  await answer(fake, 'list-cards', page([from('a', 1), from('b', 2), from('unknown', 0)]))
  const order = () => screen.getAllByRole('region').map(group => group.getAttribute('aria-label'))
  expect(order()).toEqual(['乙', '甲', '一个会话'])
  fake.observations[0]!.frame()
  await settle()
  const more = [from('a', 1), from('b', 2), from('unknown', 0), from('c', 9)]
  await answer(fake, 'list-cards', page(more))
  expect(order()).toEqual(['乙', '甲', '一个会话', '丙'])
  const buttons = screen.getAllByRole('button', { name: '去这段对话' })
  expect(buttons).toHaveLength(3)
  fireEvent.click(buttons[0]!)
  expect(went).toEqual(['b'])
})

const shownTitle = () =>
  screen
    .getAllByRole('article')
    .filter(article => !article.hasAttribute('inert'))
    .map(article => article.querySelector('h3')?.textContent)

const dots = () => screen.getAllByRole('tab')

it('V15 一组三题一次摆一题：纸顶一排圆点，每题一个、说它答没答；点圆点与左右钮翻题；种类行不再写 n / m；选了不跳', async () => {
  await listed([titled('第一问', 'card-a'), titled('第二问', 'card-b'), titled('第三问', 'card-c')])
  const papers = document.querySelectorAll('.hitl-paper')
  expect(papers).toHaveLength(1)
  expect(within(papers[0] as HTMLElement).getAllByRole('article')).toHaveLength(3)
  expect(shownTitle()).toEqual(['第一问'])
  screen.getByRole('tablist', { name: '这张纸上的题' })
  expect(dots().map(dot => dot.getAttribute('aria-label'))).toEqual([
    '第 1 题：还没答',
    '第 2 题：还没答',
    '第 3 题：还没答',
  ])
  expect(dots().map(dot => dot.dataset['mark'])).toEqual(['waiting', 'waiting', 'waiting'])
  expect(dots().map(dot => dot.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
  const articles = screen.getAllByRole('article')
  expect(new Set(articles.map(article => article.id)).size).toBe(3)
  expect(dots().map(dot => dot.getAttribute('aria-controls'))).toEqual(
    articles.map(article => article.id),
  )
  expect(document.querySelector('.hitl-kind-trail')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: '第 3 题：还没答' }))
  expect(shownTitle()).toEqual(['第三问'])
  const third = section('第三问')
  third.getByRole('radio', { name: '主干' }).focus()
  choose(third, '主干')
  expect(document.activeElement).toBe(third.getByRole('radio', { name: '主干' }))
  expect(shownTitle()).toEqual(['第三问'])
  expect(dots()[2]?.getAttribute('aria-label')).toBe('第 3 题：答好了，还没提交')
  expect(dots()[2]?.dataset['mark']).toBe('filled')
  expect(screen.getByRole('button', { name: '下一题' }).getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: '上一题' }))
  fireEvent.click(screen.getByRole('button', { name: '上一题' }))
  expect(shownTitle()).toEqual(['第一问'])
  words(section('第一问'), '再说')
  expect(shownTitle()).toEqual(['第一问'])
  fireEvent.click(screen.getByRole('button', { name: '还差 1 题' }))
  expect(shownTitle()).toEqual(['第二问'])
  expect(document.activeElement).toBe(section('第二问').getByRole('radio', { name: '主干' }))
  choose(section('第二问'), '不回答这一题')
  expect(submitButton().disabled).toBe(false)
  expect(screen.queryByRole('button', { name: /还差/ })).toBeNull()
})

it('V15a 一开始不翻题、直接作答：还摆着这一张，不跳到下一张没答的', async () => {
  await listed([titled('第一问', 'card-a'), titled('第二问', 'card-b')])
  expect(shownTitle()).toEqual(['第一问'])
  choose(section('第一问'), '主干')
  expect(shownTitle()).toEqual(['第一问'])
  expect(dots()[0]?.getAttribute('aria-label')).toBe('第 1 题：答好了，还没提交')
})

it('V15b 正在看的那一题被切掉时换成站到它位置上的那一题；被关掉的一题圆点是淡墨，没记上的是危险色', async () => {
  const [a, b, c] = [
    titled('第一问', 'card-a'),
    titled('第二问', 'card-b'),
    titled('第三问', 'card-c'),
  ]
  const fake = await listed([a, b, c])
  fireEvent.click(screen.getByRole('tab', { name: '第 2 题：还没答' }))
  choose(section('第一问'), '主干')
  choose(section('第二问'), '下一版')
  choose(section('第三问'), '主干')
  fireEvent.click(submitButton())
  await answer(fake, 'submit-reply', {
    outcome: 'succeeded',
    body: { kind: 'invalidated', reason: 'cancelled' },
  })
  await answer(fake, 'submit-reply', DECIDED(b))
  await answer(fake, 'submit-reply', { outcome: 'denied' })
  expect(shownTitle()).toEqual(['第三问'])
  expect(dots().map(dot => [dot.getAttribute('aria-label'), dot.dataset['mark']])).toEqual([
    ['第 1 题：已关闭', 'quiet'],
    ['第 2 题：没有记上', 'failed'],
  ])
  fireEvent.click(screen.getByRole('tab', { name: '第 1 题：已关闭' }))
  fireEvent.click(section('第一问').getByRole('button', { name: '知道了' }))
  expect(shownTitle()).toEqual(['第三问'])
  expect(screen.queryByRole('tablist')).toBeNull()
})

it('V15c 提交中的圆点说正在提交，记下的说已记下、原地留着，结果未知的说结果不明；整次提交结束时记下的一起切掉，正在看的换成站到它位置上的那一张', async () => {
  const cards = ['第一问', '第二问', '第三问', '第四问', '第五问'].map((title, at) =>
    titled(title, `card-${at}`),
  )
  const fake = await listed(cards)
  for (const card of cards) choose(section(card.card.question.title), '主干')
  fireEvent.click(screen.getByRole('tab', { name: '第 3 题：答好了，还没提交' }))
  fireEvent.click(submitButton())
  const first = await fake.next('submit-reply')
  await settle()
  expect(dots()[0]?.getAttribute('aria-label')).toBe('第 1 题：正在提交')
  expect(dots()[0]?.dataset['mark']).toBe('filled')
  first.answer(DECIDED(cards[0]!))
  await settle()
  expect(dots()[0]?.getAttribute('aria-label')).toBe('第 1 题：已记下')
  expect(dots()).toHaveLength(5)
  await answer(fake, 'submit-reply', { outcome: 'denied' })
  expect(shownTitle()).toEqual(['第三问'])
  await answer(fake, 'submit-reply', DECIDED(cards[2]!))
  expect(shownTitle()).toEqual(['第三问'])
  expect(dots()).toHaveLength(5)
  await answer(fake, 'submit-reply', { outcome: 'unknown' })
  expect(dots()[3]?.getAttribute('aria-label')).toBe('第 4 题：结果不明')
  expect(dots()[3]?.dataset['mark']).toBe('quiet')
  await answer(fake, 'submit-reply', DECIDED(cards[4]!))
  expect(dots().map(dot => dot.getAttribute('aria-label'))).toEqual([
    '第 1 题：没有记上',
    '第 2 题：结果不明',
  ])
  expect(shownTitle()).toEqual(['第四问'])
})

it('V16 一组三题一次提交：每题各交一次、依次发出；结局逐题，没记上的留着人填的，点「知道了」去掉', async () => {
  const [a, b, c] = [
    titled('第一问', 'card-a'),
    titled('第二问', 'card-b'),
    titled('第三问', 'card-c'),
  ]
  const fake = await listed([a, b, c])
  choose(section('第一问'), '主干')
  choose(section('第二问'), '下一版')
  words(section('第三问'), '第三题我自己说')
  fireEvent.click(submitButton())
  const first = await fake.next('submit-reply')
  await settle()
  expect(fake.calls.filter(call => call.operation === 'submit-reply')).toHaveLength(1)
  expect(submitButton().getAttribute('aria-busy')).toBe('true')
  expect(submitButton().querySelector('[data-loading-indicator]')).not.toBeNull()
  expect(document.querySelector('.hitl-quiet')).toBeNull()
  expect(section('第一问').getByText('正在提交')).toBeTruthy()
  expect(section('第二问').queryByText('正在提交')).toBeNull()
  expect((section('第三问').getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(true)
  expect(
    section('第二问')
      .getAllByRole('radio')
      .every((radio: HTMLElement) => (radio as HTMLButtonElement).disabled),
  ).toBe(true)
  first.answer({
    outcome: 'succeeded',
    body: {
      kind: 'already-decided',
      decision: {
        ref: {
          card: a.card.ref,
          decisionId: 'd-0',
          submission: { tenantRef: 't', actorRef: 'b', operationId: 'o0' },
        },
        reply: { kind: 'decline' },
        basisRef: 'b',
        commitReceipt: 'c',
      },
    },
  })
  await settle()
  const second = await answer(fake, 'submit-reply', {
    outcome: 'succeeded',
    body: { kind: 'invalidated', reason: 'cancelled' },
  })
  const third = await answer(fake, 'submit-reply', DECIDED(c))
  const replies = [first, second, third].map(
    call => call.body as { card: unknown; replyId: string; reply: unknown },
  )
  expect(replies.map(body => body.card)).toEqual([a.card.ref, b.card.ref, c.card.ref])
  expect(new Set(replies.map(body => body.replyId)).size).toBe(3)
  expect(replies.map(body => body.reply)).toEqual([
    { kind: 'selection', optionId: 'main' },
    { kind: 'selection', optionId: 'next' },
    { kind: 'text', text: '第三题我自己说' },
  ])
  expect(screen.getAllByRole('article')).toHaveLength(2)
  const closed = section('第一问')
  const kind = closed.getByText('已关闭').closest('.hitl-kind') as HTMLElement
  expect(kind.dataset['waiting']).toBe('false')
  expect(closed.getByText('已在别处答了，这次的答复没有采用。')).toBeTruthy()
  expect(
    closed.getByText('已在别处答了，这次的答复没有采用。').closest('[data-inline-notice]'),
  ).toBeNull()
  expect(
    closed.getByText('已在别处答了，这次的答复没有采用。').closest('.hitl-closed-line')
      ?.textContent,
  ).toMatch(/你填的是「.+」。$/u)
  expect(closed.getByRole('button', { name: '知道了' }).textContent).toBe('')
  expect(closed.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('button', { name: '提交' })).toBeNull()
  fireEvent.click(closed.getByRole('button', { name: '知道了' }))
  expect(shownCard().getByText('这次提问已经关掉：那一轮被取消了。')).toBeTruthy()
  fireEvent.click(shownCard().getByRole('button', { name: '知道了' }))
  expect(screen.queryByRole('article')).toBeNull()
})

it('V17 被关掉的一节留在它原来的位置，指针下的东西不动；新来的卡接在最后', async () => {
  const [a, b] = [titled('第一问', 'card-a'), releaseItem('card-r')]
  const fake = await listed([a, b])
  const titles = () =>
    screen.getAllByRole('article').map(article => article.querySelector('h3')?.textContent)
  expect(titles()).toEqual(['第一问', '要执行 Shell run，放行吗？'])
  choose(section('第一问'), '主干')
  fireEvent.click(submitButton())
  await answer(fake, 'submit-reply', {
    outcome: 'succeeded',
    body: { kind: 'invalidated', reason: 'archived' },
  })
  await answer(fake, 'list-cards', page([b, titled('第三问', 'card-c')]))
  expect(titles()).toEqual(['第一问', '要执行 Shell run，放行吗？', '第三问'])
  expect(section('第一问').getByText('这次提问已经关掉：会话已归档。')).toBeTruthy()
})

it('V20 钮式作答记下后，这一组原地落成一行回执，再离开；焦点交给下一组的第一个钮，最后一组之后交给页头', async () => {
  const mine = { ...questionItem(), origin: { kind: 'tool', sessionRef: OTHER_SESSION } }
  document.documentElement.style.setProperty('--omne-motion-enter', '40ms')
  const fake = await listed([questionItem('card-0'), mine] as HumanInterventionCardItem[])
  // The receipt leaves when its linger runs out: on a clock of the test's own, however slow the machine.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
    document.documentElement.style.removeProperty('--omne-motion-enter')
  })
  const answered = async (item: unknown) => {
    const call = await fake.next('submit-reply')
    call.answer(DECIDED(item as HumanInterventionCardItem))
    await act(async () => {
      for (let round = 0; round < 5; round += 1) await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    })
  }
  const [first] = screen.getAllByRole('button', { name: '主干' })
  act(() => first!.focus())
  fireEvent.click(first!)
  await answered(questionItem('card-0'))
  const receipt = screen.getByRole('status')
  expect(receipt.textContent).toBe('用哪个分支发布？主干')
  expect(receipt.querySelector('[data-receipt-pill]')?.getAttribute('data-outcome')).toBe(
    'accepted',
  )
  expect(screen.getAllByRole('region')).toHaveLength(2)
  expect(screen.getAllByRole('region')[0]?.contains(receipt)).toBe(true)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '主干' }))
  await act(() => vi.advanceTimersByTimeAsync(39))
  expect(screen.queryByRole('status')).not.toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getAllByRole('region')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '主干' }))
  await answered(mine)
  await act(() => vi.advanceTimersByTimeAsync(40))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '待你决定' }))
})

it('V21 组头写会话的标题，不露标识；没有标题照会话列表写「新会话」；读不到时写「一个会话」', async () => {
  const fake = createFakeClient()
  const asked: string[][] = []
  const source = {
    read: async (_tenant: unknown, sessions: readonly string[]) => {
      asked.push([...sessions])
      return new Map<string, string | null>([
        ['ses_0123456789abcdef', '整理资产页'],
        ['ses_untitled000000', null],
      ])
    },
  }
  const titles = { get: () => source, subscribe: () => () => undefined }
  render(<DecisionsPage hub={hubOf(fake)} tenant={TENANT} titles={titles} />)
  const other = { ...questionItem('card-2'), origin: { kind: 'tool', sessionRef: OTHER_SESSION } }
  const bare = {
    ...questionItem('card-3'),
    origin: { kind: 'tool', sessionRef: 'ses_untitled000000' },
  }
  await answer(
    fake,
    'list-cards',
    page([questionItem(), other, bare] as HumanInterventionCardItem[]),
  )
  await settle()
  const heads = () => screen.getAllByRole('region').map(group => group.getAttribute('aria-label'))
  expect(heads().sort()).toEqual(['一个会话', '整理资产页', '新会话'])
  expect(document.body.textContent).not.toMatch(/ses_/u)
  expect(screen.getByRole('region', { name: '整理资产页' })).toBeTruthy()
  expect(asked[0]?.sort()).toEqual(
    ['ses_0123456789abcdef', OTHER_SESSION, 'ses_untitled000000'].sort(),
  )
})
