// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  offeredSources,
  SourceBoard,
  type Source,
  type SourceClient,
} from '../src/model/sources.ts'
import { callCells } from '../src/view/call-cells.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { deferred, fakeCall, flush, GRACE, SESSION, TENANT_TEXT } from './fixtures/fake-call.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const TENANT = readTenantText(TENANT_TEXT)!
const PLACE = { tenant: TENANT_TEXT, session: SESSION }
const SCREEN: Source = { source: 'desktop.screen', label: '共享屏幕', default: false, on: false }
const CAMERA: Source = { source: 'desktop.camera', label: '摄像头', default: true, on: true }
const CLASH: Source = { source: 'desktop.clash', conflict: true }

type Asked = { operation: string; body: unknown }

function sourceClient(listed: readonly Source[]) {
  const asked: Asked[] = []
  const switches: ReturnType<typeof deferred<{ outcome: string; body?: Source }>>[] = []
  let now = listed
  const client: SourceClient = {
    sources: async body => {
      asked.push({ operation: 'sources', body })
      return { outcome: 'succeeded', body: { sources: now } }
    },
    switch: body => {
      asked.push({ operation: 'switch', body })
      const answer = deferred<{ outcome: string; body?: Source }>()
      switches.push(answer)
      return answer.promise as never
    },
  }
  return { client, asked, switches, relist: (next: readonly Source[]) => void (now = next) }
}

function cellsWith(listed: readonly Source[]) {
  const call = fakeCall()
  const sources = sourceClient(listed)
  const board = new SourceBoard(sources.client, TENANT, SESSION)
  const cells = callCells({
    device: () => call.device,
    board: () => board,
    run: { running: () => false, stop: () => undefined },
    graceMs: GRACE,
    now: call.clock.now,
  })
  render(
    <>
      <cells.Entry {...PLACE} />
      <cells.Sources {...PLACE} at="bar" />
    </>,
  )
  return { call, sources, board }
}

/** The names the buttons in a place are reached by, in order. */
const buttonNames = (place: Element | null) =>
  [...(place?.querySelectorAll('button') ?? [])].map(
    button => button.getAttribute('aria-label') ?? button.textContent,
  )

const settle = () =>
  act(async () => {
    await flush()
  })

async function connect(call: ReturnType<typeof fakeCall>) {
  await settle()
  call.peers.at(-1)?.gathered()
  await settle()
  await act(async () => {
    call.last('offer')!.answer({ outcome: 'succeeded', body: { leg: 'L1', state: 'ready' } })
    await flush()
  })
  await act(async () => {
    call.watches[0]!.frame({ kind: 'answer', answer: 'v=0 answer' })
    await flush()
  })
}

describe('before a call', () => {
  it('shows nothing beside 通话 where the session has no sources, and the offer names none: each keeps its default', async () => {
    const { call } = cellsWith([])
    await settle()
    const entry = screen.getByRole('button', { name: '通话' }).parentElement
    expect([buttonNames(entry), entry?.textContent]).toEqual([['通话'], ''])
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await settle()
    call.peers.at(-1)?.gathered()
    await settle()
    expect('sources' in (call.last('offer')!.body as object)).toEqual(false)
  })

  it('beside 通话 names what the next call opens, each source as its default; the offer opens what is chosen', async () => {
    const { call, board, sources } = cellsWith([CAMERA, SCREEN, CLASH])
    await settle()
    const shown = screen.getByRole('button', { name: '摄像头' }).textContent
    act(() => board.choose('desktop.screen', true))
    act(() => board.choose('desktop.camera', false))
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await settle()
    call.peers.at(-1)?.gathered()
    await settle()
    expect([
      shown,
      sources.asked[0],
      (call.last('offer')!.body as { sources: unknown }).sources,
    ]).toEqual([
      '摄像头',
      { operation: 'sources', body: { tenant: TENANT, session: SESSION } },
      ['desktop.screen'],
    ])
  })

  it('the trigger beside 通话 names what is chosen, and says 输入来源 while nothing is', async () => {
    const { board } = cellsWith([CAMERA, SCREEN])
    await settle()
    const trigger = () => buttonNames(screen.getByRole('button', { name: '通话' }).parentElement)
    const seen = [trigger()]
    act(() => board.choose('desktop.screen', true))
    seen.push(trigger())
    act(() => board.choose('desktop.camera', false))
    act(() => board.choose('desktop.screen', false))
    seen.push(trigger())
    expect(seen).toEqual([
      ['摄像头', '通话'],
      ['摄像头、共享屏幕', '通话'],
      ['输入来源', '通话'],
    ])
  })

  it('a board never read names no sources, so each keeps its own default', () => {
    expect(offeredSources({ kind: 'unread' })).toEqual(undefined)
  })
})

describe('in a call', () => {
  it('has a switch for each source; one that clashes cannot be switched and says so', async () => {
    const { call, sources } = cellsWith([CAMERA, SCREEN, CLASH])
    await settle()
    sources.relist([{ ...CAMERA, on: true }, SCREEN, CLASH])
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await connect(call)
    const switches = screen.getAllByRole('switch')
    expect(
      switches.map(node => [
        node.closest('label')?.textContent,
        node.getAttribute('aria-checked'),
        node.hasAttribute('disabled'),
      ]),
    ).toEqual([
      ['摄像头', 'true', false],
      ['共享屏幕', 'false', false],
      ['有一项来源两份内容不同，没有启用', 'false', true],
    ])
  })

  it('switches one at once on the leg; a switch that did not land goes back and says why', async () => {
    const { call, sources } = cellsWith([SCREEN])
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await connect(call)
    fireEvent.click(screen.getByRole('switch'))
    const pressed = screen.getByRole('switch').getAttribute('aria-checked')
    await act(async () => {
      sources.switches[0]!.resolve({ outcome: 'succeeded', body: { ...SCREEN, on: true } })
      await flush()
    })
    const landed = screen.getByRole('switch').getAttribute('aria-checked')
    fireEvent.click(screen.getByRole('switch'))
    await act(async () => {
      sources.switches[1]!.resolve({ outcome: 'not-found' })
      await flush()
    })
    expect([
      sources.asked.filter(asked => asked.operation === 'switch').map(asked => asked.body),
      pressed,
      landed,
      screen.getByRole('switch').getAttribute('aria-checked'),
      screen.getByRole('alert').textContent,
    ]).toEqual([
      [
        { tenant: TENANT, session: SESSION, leg: 'L1', source: 'desktop.screen', on: true },
        { tenant: TENANT, session: SESSION, leg: 'L1', source: 'desktop.screen', on: false },
      ],
      'true',
      'true',
      'true',
      '这一项现在不在这通通话里。',
    ])
  })
})

describe('a switch answered with what the source is now', () => {
  it('a source that came to clash while switching is listed as clashing, off, and cannot be switched; the others stay', async () => {
    const { call, sources } = cellsWith([CAMERA, SCREEN])
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await connect(call)
    fireEvent.click(screen.getAllByRole('switch')[1]!)
    await act(async () => {
      sources.switches[0]!.resolve({
        outcome: 'succeeded',
        body: { source: 'desktop.screen', conflict: true },
      })
      await flush()
    })
    expect(
      screen
        .getAllByRole('switch')
        .map(node => [
          node.closest('label')?.textContent,
          node.getAttribute('aria-checked'),
          node.hasAttribute('disabled'),
        ]),
    ).toEqual([
      ['摄像头', 'true', false],
      ['有一项来源两份内容不同，没有启用', 'false', true],
    ])
  })
})

describe('without a board of sources', () => {
  it('draws the entry and every cell once, idle and in a call, without reading the board over and over', async () => {
    const call = fakeCall()
    const cells = callCells({
      device: () => call.device,
      board: () => null,
      run: { running: () => false, stop: () => undefined },
      graceMs: GRACE,
      now: call.clock.now,
    })
    const view = render(
      <>
        <cells.Entry {...PLACE} />
        <cells.Status {...PLACE} at="bar" />
        <cells.Sources {...PLACE} at="bar" />
        <cells.Waits {...PLACE} at="bar" />
        <cells.Mute {...PLACE} at="bar" />
        <cells.HangUp {...PLACE} at="bar" />
      </>,
    )
    const idle = buttonNames(view.container)
    fireEvent.click(screen.getByRole('button', { name: '通话' }))
    await connect(call)
    expect([idle, buttonNames(view.container), screen.queryAllByRole('switch')]).toEqual([
      ['通话'],
      ['静音', '挂断'],
      [],
    ])
  })
})
