// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HumanInterventionCardItem } from '@omne-harness/human-intervention-protocol'
import type { KeyRender, RenderDrawer, RenderPutter } from '@omne-harness/shell-contract'
import { Component, type ReactNode } from 'react'
import { CardsHub, DecisionsPage } from '../src/index.ts'
import { releaseDetail } from '../src/cordis.ts'
import { DetailHost } from '../src/view/release-detail.tsx'
import { page, questionItem, releaseItem } from './fixtures/cards.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const KIND = 'test.release@1'

beforeAll(stubAnimation)
afterEach(cleanup)

type GuardProps = Readonly<{ fallback: () => ReactNode; children: ReactNode }>

class Guard extends Component<GuardProps, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback() : this.props.children
  }
}

function Put(props: { put: () => ReactNode }): ReactNode {
  return props.put()
}

/** A shell that keeps what the contract asks of one: a drawing that throws falls back to the generic one. */
function testShell(): RenderPutter & RenderDrawer {
  const drawings = new Map<string, KeyRender<string>>()
  return {
    putDrawing: (point, key, render) => {
      drawings.set(`${point}:${key}`, render as KeyRender<string>)
      return () => undefined
    },
    drawnAt: (point, key, subject, generic, frame = drawn => drawn) => {
      const render = drawings.get(`${point}:${key}`)
      if (render === undefined) return generic()
      const put = () => frame(render({ scope: TENANT, subject: subject as string, generic }))
      return (
        <Guard fallback={generic}>
          <Put put={put} />
        </Guard>
      )
    },
  }
}

type Drawing = 'draws' | 'none' | 'throws' | 'throws-at-once' | 'other-version'

function shellDrawing(drawing: Drawing) {
  const shell = testShell()
  const key = drawing === 'other-version' ? 'test.release@2' : KIND
  const Throwing = (): never => {
    throw new Error('the value does not parse')
  }
  if (drawing !== 'none')
    releaseDetail.put(shell, key, ({ subject }) => {
      if (drawing === 'throws-at-once') throw new Error('at once')
      if (drawing === 'throws') return <Throwing />
      return <p>{`工具的画法：${(JSON.parse(subject) as { title: string }).title}`}</p>
    })
  return shell
}

const rows = [
  { label: '收件人', value: '你' },
  { label: '标签', value: ['a', 'b'] },
]
type Detail = NonNullable<
  Extract<HumanInterventionCardItem['card']['question'], { kind: 'release' }>['detail']
>
const DETAILS: Readonly<Record<string, Detail | undefined>> = {
  none: undefined,
  rows: { state: 'given', rows },
  typed: { state: 'given', rows, typed: { kind: KIND, value: '{"title":"T"}' } },
  unavailable: { state: 'unavailable' },
}

function withDetail(detail: Detail | undefined): HumanInterventionCardItem {
  const item = releaseItem()
  const question = item.card.question
  if (question.kind !== 'release') throw new Error('release fixture')
  const { detail: _dropped, ...rest } = question
  return {
    ...item,
    card: { ...item.card, question: detail === undefined ? rest : { ...rest, detail } },
  } as HumanInterventionCardItem
}

const shown = (detail: Detail | undefined, drawing: Drawing) =>
  shownItem(withDetail(detail), drawing)

async function shownItem(item: HumanInterventionCardItem, drawing: Drawing) {
  const fake = createFakeClient()
  render(
    <DetailHost.Provider value={shellDrawing(drawing)}>
      <DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />
    </DetailHost.Provider>,
  )
  const call = await fake.next('list-cards')
  call.answer(page([item]))
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  return within(screen.getByRole('article'))
}

const looksAt = (card: Awaited<ReturnType<typeof shown>>) => ({
  arguments: card.queryByRole('button', { name: '详情' }) !== null,
  missing: card.queryByText('工具没能给出这次调用的详情') !== null,
  rows: card.queryByText('收件人') !== null,
  drawn: card.queryByText('工具的画法：T') !== null,
  broken: card.queryByText('这一块读不出') !== null,
})

describe('the detail part of a release card, by what the server holds and what the client can draw', () => {
  it.each([
    ['none', 'draws', { arguments: true, missing: false, rows: false, drawn: false }],
    ['none', 'none', { arguments: true, missing: false, rows: false, drawn: false }],
    ['rows', 'draws', { arguments: false, missing: false, rows: true, drawn: false }],
    ['rows', 'none', { arguments: false, missing: false, rows: true, drawn: false }],
    ['typed', 'draws', { arguments: false, missing: false, rows: false, drawn: true }],
    ['typed', 'none', { arguments: false, missing: false, rows: true, drawn: false }],
    ['unavailable', 'draws', { arguments: true, missing: true, rows: false, drawn: false }],
    ['unavailable', 'none', { arguments: true, missing: true, rows: false, drawn: false }],
  ] as const)('with the detail %s and a client that %s', async (held, drawing, expected) => {
    const card = await shown(DETAILS[held], drawing)
    expect(looksAt(card)).toEqual({ ...expected, broken: false })
  })

  it.each(['throws', 'throws-at-once', 'other-version'] as const)(
    'draws the rows when the view of the kind %s',
    async drawing => {
      const card = await shown(DETAILS.typed, drawing)
      expect(looksAt(card)).toEqual({
        arguments: false,
        missing: false,
        rows: true,
        drawn: false,
        broken: false,
      })
    },
  )

  it('lets the person switch from the view of the kind to the rows and back with a segmented control', async () => {
    const card = await shown(DETAILS.typed, 'draws')
    const faces = within(card.getByRole('group', { name: '详情怎样显示' }))
    expect(faces.getByRole('button', { name: '预览' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(faces.getByRole('button', { name: '条目' }))
    expect(looksAt(card)).toMatchObject({ rows: true, drawn: false })
    expect(faces.getByRole('button', { name: '条目' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(faces.getByRole('button', { name: '预览' }))
    expect(looksAt(card)).toMatchObject({ rows: false, drawn: true })
  })

  it('offers no switch where only the rows can be drawn', async () => {
    const card = await shown(DETAILS.typed, 'none')
    expect(card.queryByRole('group', { name: '详情怎样显示' })).toBeNull()
  })

  it.each(['draws', 'none'] as const)(
    'P0 puts the detail part on the detail when the client %s',
    async drawing => {
      await shown(DETAILS.typed, drawing)
      const on = document.querySelectorAll(
        '[data-omne-part="human-intervention.paper.card.detail"]',
      )
      expect(on).toHaveLength(1)
      expect(on[0]?.classList.contains('hitl-detail')).toBe(true)
    },
  )

  it('draws the rows of a typed detail where no shell hosts the views of kinds', async () => {
    const fake = createFakeClient()
    render(<DecisionsPage hub={new CardsHub({ client: fake.client })} tenant={TENANT} />)
    const call = await fake.next('list-cards')
    call.answer(page([withDetail(DETAILS.typed)]))
    await act(async () => {
      for (let round = 0; round < 5; round += 1) await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(looksAt(within(screen.getByRole('article')))).toMatchObject({
      rows: true,
      drawn: false,
    })
  })

  it('lists the items of a row that holds a list', async () => {
    const card = await shown(DETAILS.rows, 'none')
    expect(card.getAllByRole('listitem').map(item => item.textContent)).toEqual(['a', 'b'])
  })
})

function askingWith(detail: Extract<Detail, { state: 'given' }> | undefined) {
  const item = questionItem()
  const question = item.card.question
  if (question.kind !== 'question') throw new Error('question fixture')
  const asked = detail === undefined ? question : { ...question, detail }
  return { ...item, card: { ...item.card, question: asked } } as HumanInterventionCardItem
}

describe('the detail of an inquiry card, drawn by the means a release card uses', () => {
  it.each([
    ['none', 'draws', { rows: false, drawn: false }],
    ['rows', 'none', { rows: true, drawn: false }],
    ['typed', 'draws', { rows: false, drawn: true }],
    ['typed', 'none', { rows: true, drawn: false }],
  ] as const)('with the detail %s and a client that %s', async (held, drawing, expected) => {
    const given = DETAILS[held]
    if (given?.state === 'unavailable') throw new Error('an inquiry card has no such detail')
    const card = await shownItem(askingWith(given), drawing)
    expect(looksAt(card)).toMatchObject({ ...expected, broken: false })
  })
})
