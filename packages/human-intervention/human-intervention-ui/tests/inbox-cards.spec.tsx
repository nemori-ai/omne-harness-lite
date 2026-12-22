// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import { CardsHub, DecisionsPage, InboxCards } from '../src/index.ts'
import { page, rowedItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_0123456789abcdef'
const OTHER_SESSION = 'ses_fedcba9876543210'
const LABEL = '等你决定'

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

const MINE = rowedItem('card-1')
const OTHERS = inSession(rowedItem('card-7'), OTHER_SESSION)

function setup() {
  const fake = createFakeClient()
  return { fake, hub: new CardsHub({ client: fake.client, newId: () => 'reply-1' }) }
}

const NAMES = {
  read: async () =>
    new Map<string, string | null>([
      [SESSION, '发布计划'],
      [OTHER_SESSION, '整理周报'],
    ]),
}
const TITLES = { get: () => NAMES, subscribe: () => () => undefined }

const section = () => screen.queryByRole('region', { name: LABEL })

const decided = {
  outcome: 'succeeded',
  body: {
    kind: 'decided',
    decisionRef: {
      card: MINE.card.ref,
      decisionId: 'd',
      submission: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
    },
    revision: '4',
    delivery: 'pending',
  },
}

async function submitIn(scope: ReturnType<typeof within>, fake: FakeClient) {
  fireEvent.click(scope.getByRole('radio', { name: '主干' }))
  fireEvent.click(scope.getByRole('button', { name: '提交' }))
  return fake.next('submit-reply')
}

describe('通知页里的「等你决定」', () => {
  it('I1 两个会话各一张卡：摊开第一段，另一段收成一行写它问什么，按「去回答」换它摊开', async () => {
    const { fake, hub } = setup()
    render(<InboxCards hub={hub} tenant={TENANT} titles={TITLES} />)
    await answer(fake, 'list-cards', page([MINE, OTHERS]))
    const shown = section()!
    expect(shown.className).toBe('hitl-inbox')
    expect(shown.getAttribute('data-omne-part')).toBe('human-intervention.inbox')
    expect([shown.firstElementChild?.tagName, shown.firstElementChild?.textContent]).toEqual([
      'H3',
      '等你决定 2',
    ])
    const groups = () =>
      within(shown)
        .getAllByRole('region')
        .map(group => [
          group.getAttribute('aria-label'),
          within(group).getAllByRole('article').length,
        ])
    const folded = () =>
      [...shown.querySelectorAll('.hitl-folded > p')].map(line => line.textContent)
    expect(groups()).toEqual([['发布计划', 1]])
    expect(folded()).toEqual(['用哪个分支发布？整理周报'])
    fireEvent.click(within(shown).getByRole('button', { name: '去回答' }))
    expect(groups()).toEqual([['整理周报', 1]])
    expect(folded()).toEqual(['用哪个分支发布？发布计划'])
  })

  it('I2 没有卡：整栏什么都不画，没有标题', async () => {
    const { fake, hub } = setup()
    const view = render(<InboxCards hub={hub} tenant={TENANT} />)
    await answer(fake, 'list-cards', page([]))
    expect(view.container.innerHTML).toBe('')
  })

  it('I3 还没读出、租户读不懂：什么都不画；租户读不懂时不发请求', async () => {
    const { fake, hub } = setup()
    const loading = render(<InboxCards hub={hub} tenant={TENANT} />)
    expect(loading.container.innerHTML).toBe('')
    loading.unmount()
    const other = setup()
    const bad = render(<InboxCards hub={other.hub} tenant="not-a-tenant" />)
    await settle()
    expect(bad.container.innerHTML).toBe('')
    expect(other.fake.calls).toEqual([])
    expect(fake.calls.map(call => call.operation)).toEqual(['list-cards'])
  })

  it('I4 读不出：一行提示带「重试」，不画整页的空状态', async () => {
    const { fake, hub } = setup()
    render(<InboxCards hub={hub} tenant={TENANT} />)
    await answer(fake, 'list-cards', { outcome: 'basis-unavailable' })
    const shown = section()!
    expect([shown.firstElementChild?.tagName, shown.firstElementChild?.textContent]).toEqual([
      'H3',
      '等你决定',
    ])
    expect(
      within(shown).getByText('要你决定的事读不出来：服务端暂时读不出需要的依据，稍后再试。'),
    ).toBeTruthy()
    fireEvent.click(within(shown).getByRole('button', { name: '重试' }))
    await answer(fake, 'list-cards', page([]))
    expect(section()).toBeNull()
  })

  it('I5 在这一栏答：请求体与在「待你决定」页答同一张卡的整值相等', async () => {
    const inbox = setup()
    render(
      <div data-testid="inbox">
        <InboxCards hub={inbox.hub} tenant={TENANT} />
      </div>,
    )
    await answer(inbox.fake, 'list-cards', page([MINE]))
    const fromInbox = await submitIn(within(screen.getByTestId('inbox')), inbox.fake)
    cleanup()
    const decisions = setup()
    render(
      <div data-testid="page">
        <DecisionsPage hub={decisions.hub} tenant={TENANT} />
      </div>,
    )
    await answer(decisions.fake, 'list-cards', page([MINE]))
    const fromPage = await submitIn(within(screen.getByTestId('page')), decisions.fake)
    expect(fromInbox.body).toEqual(fromPage.body)
  })

  it('I6 与「待你决定」页同一份存放：这一栏答成，两处都没有了这张卡；一个列表一个观察', async () => {
    const { fake, hub } = setup()
    render(
      <>
        <div data-testid="inbox">
          <InboxCards hub={hub} tenant={TENANT} />
        </div>
        <div data-testid="page">
          <DecisionsPage hub={hub} tenant={TENANT} />
        </div>
      </>,
    )
    await answer(fake, 'list-cards', page([MINE, OTHERS]))
    const inInbox = within(screen.getByTestId('inbox'))
    const mine = within(inInbox.getAllByRole('region', { name: '会话' })[0]!)
    ;(await submitIn(mine, fake)).answer(decided)
    await settle()
    const inPage = within(screen.getByTestId('page'))
    expect(inInbox.queryAllByRole('region', { name: '会话' })).toHaveLength(1)
    expect(inPage.queryAllByRole('region', { name: '会话' })).toHaveLength(1)
    expect(inInbox.getAllByRole('article')).toHaveLength(1)
    await answer(fake, 'list-cards', page([OTHERS]))
    expect(fake.calls.map(call => call.operation)).toEqual([
      'list-cards',
      'submit-reply',
      'list-cards',
    ])
    expect(fake.observations).toHaveLength(1)
  })
})
