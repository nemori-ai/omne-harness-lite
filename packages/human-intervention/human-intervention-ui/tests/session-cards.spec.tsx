// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import { CardsHub, DecisionsPage, PendingBadge, SessionCards } from '../src/index.ts'
import { extensionItem, page, questionItem, rowedItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_0123456789abcdef'
const OTHER_SESSION = 'ses_fedcba9876543210'
const LABEL = '这个会话待答的问题'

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

function inSession(item: HumanInterventionCardItem, sessionRef: string): HumanInterventionCardItem {
  return { ...item, origin: { kind: 'tool', sessionRef, toolCallRef: 'call-9' } }
}

const OTHER_CARD = inSession(questionItem('card-7'), OTHER_SESSION)

const count = (fake: FakeClient, operation: string) =>
  fake.calls.filter(call => call.operation === operation).length

function setup() {
  const fake = createFakeClient()
  return { fake, hub: new CardsHub({ client: fake.client }) }
}

const region = () => screen.queryByRole('region', { name: LABEL })

const pick = (scope: ReturnType<typeof within>, label: string) =>
  fireEvent.click(scope.getByRole('radio', { name: label }))

describe('会话里的卡', () => {
  it('C1 只显示来源会话等于这个会话的卡', async () => {
    const { fake, hub } = setup()
    render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
    await answer(fake, 'list-cards', page([questionItem(), OTHER_CARD, extensionItem()]))
    const shown = region()!
    expect(shown.className).toBe('hitl-session-cards')
    expect(within(shown).getAllByRole('article')).toHaveLength(1)
    expect(within(shown).queryByRole('tablist')).toBeNull()
    expect(within(shown).getByText('Agent 在问你')).toBeTruthy()
    expect(shown.querySelectorAll('.hitl-paper')).toHaveLength(1)
  })

  it('P0 这一段会话的卡带「会话里的卡」与纸的部位', async () => {
    const { fake, hub } = setup()
    render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
    await answer(fake, 'list-cards', page([questionItem()]))
    const shown = region()!
    expect(shown.getAttribute('data-omne-part')).toBe('human-intervention.session-cards')
    expect(shown.querySelectorAll('[data-omne-part="human-intervention.paper"]')).toHaveLength(1)
  })

  it('C9 一轮停了：这一轮的卡不再画，别的轮的照旧；服务端还列着它也一样', async () => {
    const { fake, hub } = setup()
    const ended = new Set<string>()
    const listeners = new Set<() => void>()
    const runs = {
      subscribe: (tenant: string, listener: () => void) => {
        expect(tenant).toBe(TENANT)
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      ended: (_tenant: string, session: string, run: string) =>
        session === SESSION && ended.has(run),
    }
    const reader = { get: () => runs, subscribe: () => () => {} }
    const ofRun = (key: string, runRef: string): HumanInterventionCardItem => {
      const item = questionItem(key)
      return { ...item, origin: { ...item.origin, runRef } }
    }
    render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} ended={reader} />)
    await answer(fake, 'list-cards', page([ofRun('card-1', 'run-1'), ofRun('card-2', 'run-2')]))
    expect(within(region()!).getAllByRole('article')).toHaveLength(2)
    act(() => {
      ended.add('run-1')
      for (const listener of listeners) listener()
    })
    expect(within(region()!).getAllByRole('article')).toHaveLength(1)
    act(() => {
      ended.add('run-2')
      for (const listener of listeners) listener()
    })
    expect(region()).toBeNull()
  })

  it('C2 这个会话没有卡：什么都不渲染', async () => {
    const { fake, hub } = setup()
    const view = render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
    await answer(fake, 'list-cards', page([OTHER_CARD, extensionItem()]))
    expect(view.container.innerHTML).toBe('')
  })

  it('C3 租户读不懂：什么都不渲染，不发请求', async () => {
    const { fake, hub } = setup()
    const view = render(<SessionCards hub={hub} tenant="not-a-tenant" session={SESSION} />)
    await settle()
    expect(view.container.innerHTML).toBe('')
    expect(fake.calls).toEqual([])
    expect(fake.observations).toEqual([])
  })

  it('C4b 两处各看各的：一处翻题另一处不跟；后挂上的一处从第一张没答的开始', async () => {
    const { fake, hub } = setup()
    render(
      <div data-testid="page">
        <DecisionsPage hub={hub} tenant={TENANT} />
      </div>,
    )
    await answer(fake, 'list-cards', page(['card-a', 'card-b', 'card-c'].map(id => rowedItem(id))))
    const inPage = within(screen.getByTestId('page'))
    const shownIn = (scope: ReturnType<typeof within>) =>
      scope.getAllByRole('article').filter((article: HTMLElement) => !article.hasAttribute('inert'))
    pick(within(shownIn(inPage)[0]!), '主干')
    fireEvent.click(inPage.getByRole('tab', { name: '第 3 题：还没答' }))
    render(
      <div data-testid="session">
        <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
      </div>,
    )
    await settle()
    const inSession = within(screen.getByTestId('session'))
    const selected = (scope: ReturnType<typeof within>) =>
      scope.getAllByRole('tab').map((tab: HTMLElement) => tab.getAttribute('aria-selected'))
    expect(selected(inSession)).toEqual(['false', 'true', 'false'])
    expect(shownIn(inSession)).toEqual([inSession.getAllByRole('article')[1]])
    expect(selected(inPage)).toEqual(['false', 'false', 'true'])
  })

  it('C4 页面与会话里读同一份：会话里填的页面上也看得到；会话里提交，两处都在提交；记下后两处都收起', async () => {
    const { fake, hub } = setup()
    render(
      <>
        <div data-testid="page">
          <DecisionsPage hub={hub} tenant={TENANT} />
        </div>
        <div data-testid="session">
          <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
        </div>
      </>,
    )
    await answer(fake, 'list-cards', page([rowedItem(), OTHER_CARD]))
    expect(fake.observations).toHaveLength(1)
    const inSessionView = within(screen.getByTestId('session'))
    const inPage = within(screen.getByTestId('page'))
    pick(inSessionView, '主干')
    const mineInPage = within(inPage.getByRole('region', { name: '会话 ses_01234567…' }))
    expect(mineInPage.getByRole('radio', { checked: true })).toBeTruthy()
    fireEvent.click(inSessionView.getByRole('button', { name: '提交' }))
    const submit = await fake.next('submit-reply')
    await settle()
    expect(inSessionView.getByRole('status', { name: '正在提交' })).toBeTruthy()
    expect(mineInPage.getByRole('status', { name: '正在提交' })).toBeTruthy()
    submit.answer({
      outcome: 'succeeded',
      body: {
        kind: 'decided',
        decisionRef: {
          card: questionItem().card.ref,
          decisionId: 'd',
          submission: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
        },
        revision: '4',
        delivery: 'pending',
      },
    })
    await settle()
    expect(region()).toBeNull()
    expect(inPage.queryByRole('region', { name: '会话 ses_01234567…' })).toBeNull()
    expect(inPage.getAllByRole('article')).toHaveLength(1)
    await answer(fake, 'list-cards', page([OTHER_CARD]))
    expect(count(fake, 'list-cards')).toBe(2)
    expect(count(fake, 'submit-reply')).toBe(1)
    expect(fake.observations).toHaveLength(1)
  })

  it('C5 被关掉的题只出现在它那个会话', async () => {
    const { fake, hub } = setup()
    render(
      <>
        <div data-testid="mine">
          <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
        </div>
        <div data-testid="other">
          <SessionCards hub={hub} tenant={TENANT} session={OTHER_SESSION} />
        </div>
      </>,
    )
    await answer(fake, 'list-cards', page([rowedItem(), OTHER_CARD]))
    const mine = within(screen.getByTestId('mine'))
    pick(mine, '主干')
    fireEvent.click(mine.getByRole('button', { name: '提交' }))
    await answer(fake, 'submit-reply', {
      outcome: 'succeeded',
      body: { kind: 'invalidated', reason: 'archived' },
    })
    expect(mine.getByText('这次提问已经关掉：会话已归档。')).toBeTruthy()
    expect(
      within(screen.getByTestId('other')).queryByText('这次提问已经关掉：会话已归档。'),
    ).toBeNull()
  })

  it('C6 纸的上方不另写「在等你」一类的话；纸随卡变，没有卡时什么都不渲染', async () => {
    const { fake, hub } = setup()
    render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
    const second = inSession(questionItem('card-8'), SESSION)
    await answer(fake, 'list-cards', page([questionItem(), second, OTHER_CARD]))
    expect(region()!.firstElementChild?.className).toBe('hitl-paper')
    expect(within(region()!).queryByText(/在等你/)).toBeNull()
    expect(within(region()!).getAllByRole('article')).toHaveLength(2)
    fake.observations[0]!.frame()
    await answer(fake, 'list-cards', page([second]))
    expect(within(region()!).getAllByRole('article')).toHaveLength(1)
    fake.observations[0]!.frame()
    await answer(fake, 'list-cards', page([]))
    expect(region()).toBeNull()
  })

  it('C7 读不出：照实说读不出与原因，给「重试」，不当成没有卡', async () => {
    const { fake, hub } = setup()
    render(<SessionCards hub={hub} tenant={TENANT} session={SESSION} />)
    await answer(fake, 'list-cards', { outcome: 'basis-unavailable' })
    const shown = within(region()!)
    expect(
      shown.getByText('这个会话的问题读不出来：服务端暂时读不出需要的依据，稍后再试。'),
    ).toBeTruthy()
    fireEvent.click(shown.getByRole('button', { name: '重试' }))
    await answer(fake, 'list-cards', page([questionItem()]))
    expect(within(region()!).getByRole('article')).toBeTruthy()
  })
})

describe('导航上的张数', () => {
  it('B1 张数随列表变：0 张什么都不渲染', async () => {
    const { fake, hub } = setup()
    const view = render(<PendingBadge hub={hub} tenant={TENANT} />)
    await answer(fake, 'list-cards', page([questionItem(), extensionItem()]))
    expect(view.container.textContent).toBe('2')
    expect(view.container.querySelector('[data-count-pill]')?.textContent).toBe('2')
    expect(view.container.querySelector('[data-count-pill]')?.getAttribute('aria-label')).toBe(
      '2 张待你决定',
    )
    fake.observations[0]!.frame()
    await answer(fake, 'list-cards', page([]))
    expect(view.container.innerHTML).toBe('')
  })

  it('B2 超过 99 张显示「99+」', async () => {
    const { fake, hub } = setup()
    const view = render(<PendingBadge hub={hub} tenant={TENANT} />)
    const many = Array.from({ length: 100 }, (_, index) => questionItem(`card-${index}`))
    await answer(fake, 'list-cards', page(many))
    expect(view.container.textContent).toBe('99+')
  })

  it('B3 页面与张数读同一份：只取一次列表，只建一个观察', async () => {
    const { fake, hub } = setup()
    const view = render(
      <>
        <PendingBadge hub={hub} tenant={TENANT} />
        <DecisionsPage hub={hub} tenant={TENANT} />
      </>,
    )
    await answer(fake, 'list-cards', page([questionItem()]))
    expect(view.container.querySelector('[data-count-pill]')?.textContent).toBe('1')
    expect(count(fake, 'list-cards')).toBe(1)
    expect(fake.observations).toHaveLength(1)
  })

  it('B4 全部视图卸下之后停下观察', async () => {
    const { fake, hub } = setup()
    const view = render(<PendingBadge hub={hub} tenant={TENANT} />)
    await answer(fake, 'list-cards', page([]))
    view.unmount()
    expect(fake.observations[0]!.signal.aborted).toBe(true)
  })
})

const DECIDED_ONE = {
  outcome: 'succeeded',
  body: {
    kind: 'decided',
    decisionRef: {
      card: questionItem().card.ref,
      decisionId: 'd',
      submission: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
    },
    revision: '2',
    delivery: 'pending',
  },
}

it('C9 卡离开时焦点交给这一处的输入框，不落回页面', async () => {
  const { fake, hub } = setup()
  render(
    <div data-keyboard-region="main">
      <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
      <textarea aria-label="输入消息" />
    </div>,
  )
  await answer(fake, 'list-cards', page([questionItem()]))
  const composer = screen.getByRole('textbox', { name: '输入消息' })
  composer.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList
  const main = screen.getByRole('button', { name: '主干' })
  act(() => main.focus())
  fireEvent.click(main)
  await answer(fake, 'submit-reply', DECIDED_ONE)
  expect(region()).toBeNull()
  expect(document.activeElement).toBe(composer)
})

it('C10 纸比它所在的滚动区高、又被跟到纸底时，滚到纸顶：先看见题目；人自己滚到纸中间时不动', async () => {
  const observed: ResizeObserverCallback[] = []
  const was = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      observed.push(callback)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  try {
    const { fake, hub } = setup()
    render(
      <div data-testid="view" style={{ overflowY: 'auto' }}>
        <SessionCards hub={hub} tenant={TENANT} session={SESSION} />
      </div>,
    )
    await answer(fake, 'list-cards', page([questionItem()]))
    const view = screen.getByTestId('view')
    const paper = view.querySelector<HTMLElement>('.hitl-paper')!
    Object.defineProperty(view, 'clientHeight', { value: 178 })
    view.getBoundingClientRect = () => new DOMRect(0, 100, 720, 178)
    const at = (top: number) => {
      paper.getBoundingClientRect = () => new DOMRect(0, top, 640, 354)
      view.scrollTop = 500
      for (const callback of observed) callback([], {} as ResizeObserver)
    }
    at(100 + 178 - 354)
    await settle()
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
    expect(view.scrollTop).toBe(500 - 176)
    at(100 - 80)
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))))
    expect(view.scrollTop).toBe(500)
  } finally {
    globalThis.ResizeObserver = was
  }
})
