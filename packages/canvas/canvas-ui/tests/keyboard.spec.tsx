// @vitest-environment happy-dom
import { cleanup, fireEvent, within } from '@testing-library/react'
import type { CanvasBody } from '@omne-harness/canvas-protocol'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import {
  canvas,
  handle,
  item,
  NOTE,
  opened,
  page,
  pile,
  reread,
  screen,
  settle,
  type Opened,
} from './fixtures/canvas.tsx'

beforeAll(stubAnimation)
afterEach(cleanup)

/** Where Tab would land: only an element in the tab order may be focused here. */
function tabTo(element: HTMLElement): HTMLElement {
  expect(element.tabIndex).toBeGreaterThanOrEqual(0)
  element.focus()
  expect(document.activeElement).toBe(element)
  return element
}

function press(key: string, init: Partial<KeyboardEventInit> = {}): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
}

/** The one command a key sent, answered as done, and the sheet read as the server now has it. */
async function sent(world: Opened, operation: string, after: CanvasBody): Promise<unknown> {
  const call = await world.fake.next(operation)
  const { tenant: _, canvas: __, ...body } = call.body as Record<string, unknown>
  call.answer({ outcome: 'succeeded', body: { revision: 2 } })
  await settle()
  await reread(world, after)
  return body
}

const pileHandle = () =>
  within(screen.getByRole('group', { name: '周报' })).getAllByRole('button')[0]!

describe('everything a person does on the canvas, with the keyboard only', () => {
  it('moves, sizes, piles two, names the pile, takes one out, scatters, locks, unlocks and takes away', async () => {
    const a = item('a', { at: { x: 80, y: 80 }, rank: 1 })
    const b = item('b', { at: { x: 400, y: 80 }, rank: 2 })
    const world = await opened(canvas([a, b]))

    tabTo(handle('a'))
    press('ArrowRight')
    const moved = { ...a, at: { x: 88, y: 80 } }
    expect(await sent(world, 'arrange', canvas([moved, b]))).toEqual({
      items: [{ item: 'a', at: { x: 88, y: 80 }, top: true }],
    })

    tabTo(handle('a'))
    press('ArrowDown', { shiftKey: true })
    const sized = { ...moved, size: { width: 200, height: 128 } }
    expect(await sent(world, 'arrange', canvas([sized, b]))).toEqual({
      items: [{ item: 'a', at: { x: 88, y: 80 }, size: { width: 200, height: 128 }, top: true }],
    })

    tabTo(handle('a'))
    press(' ')
    tabTo(handle('b'))
    press(' ')
    expect(page('a').dataset['selected']).toBe('true')
    expect(page('b').dataset['selected']).toBe('true')
    press('g')
    const call = await world.fake.next('pile')
    const id = (call.body as { pile: string }).pile
    expect(id).toMatch(/^pile-/u)
    expect(call.body).toMatchObject({ items: ['b', 'a'] })
    call.answer({ outcome: 'succeeded', body: { revision: 3 } })
    await settle()
    const piled = (name: string | null) =>
      canvas(
        [
          { ...sized, pile: id },
          { ...b, pile: id },
        ],
        [pile(id, { name })],
      )
    await reread(world, piled(null))
    const unnamed = within(screen.getByRole('group', { name: '2 页的一叠' }))
    expect(document.activeElement).toBe(unnamed.getAllByRole('button')[0])

    tabTo(unnamed.getAllByRole('button')[0]!)
    press('F2')
    const field = screen.getByRole('textbox', { name: '一叠的名字' })
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: '周报' } })
    press('Enter')
    expect(await sent(world, 'arrange', piled('周报'))).toEqual({
      piles: [{ pile: id, name: '周报' }],
    })
    expect(document.activeElement).toBe(pileHandle())

    tabTo(pileHandle())
    press('Enter')
    expect(screen.getByRole('group', { name: '周报' }).dataset['state']).toBe('open')
    const leaf = screen.getByRole('group', { name: '周报' }).querySelector('[data-depth="1"]')!
    tabTo(within(leaf as HTMLElement).getByRole('button', { name: /更多操作/u }))
    press('o')
    const outOfPile = canvas([sized, { ...b, pile: id }], [pile(id, { name: '周报' })])
    expect(await sent(world, 'arrange', outOfPile)).toEqual({ items: [{ item: 'a', pile: null }] })
    expect(document.activeElement).toBe(handle('a'))

    tabTo(pileHandle())
    press('s')
    expect(await sent(world, 'scatter', canvas([sized, b]))).toEqual({ pile: id })

    tabTo(handle('a'))
    press('l')
    const locked = { ...sized, locked: true }
    expect(await sent(world, 'lock', canvas([locked, b]))).toEqual({ items: ['a'], locked: true })
    const mark = within(page('a')).getByRole('button', { name: '锁着，解开' })
    expect(document.activeElement).toBe(mark)

    tabTo(mark)
    expect(mark.getAttribute('aria-keyshortcuts')).toBe('L')
    press('l')
    expect(await sent(world, 'lock', canvas([sized, b]))).toEqual({ items: ['a'], locked: false })
    expect(document.activeElement).toBe(handle('a'))

    tabTo(handle('b'))
    press('Delete')
    expect(await sent(world, 'take', canvas([sized]))).toEqual({ items: ['b'] })
    expect(document.activeElement).toBe(handle('a'))
  })
})

describe('a locked page', () => {
  const locked = item('a', { locked: true })

  it('has the lock mark and no handle to drag or size it; the keyboard does not move it', async () => {
    const world = await opened(canvas([locked]))
    expect(page('a').querySelector('[data-slot="paper-handle"], [data-corner]')).toBeNull()
    const mark = tabTo(within(page('a')).getByRole('button', { name: '锁着，解开' }))
    press('ArrowRight')
    press('ArrowDown', { shiftKey: true })
    await settle()
    expect(world.fake.calls.filter(call => call.operation === 'arrange')).toEqual([])
    fireEvent.click(mark)
    const unlock = await world.fake.next('lock')
    expect(unlock.body).toMatchObject({ items: ['a'], locked: false })
  })

  it('a page not locked is locked from its menu, the key written beside it', async () => {
    await opened(canvas([item('a')]))
    const more = within(page('a')).getByRole('button', { name: '便签的更多操作' })
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    const lock = await screen.findByRole('menuitem', { name: /锁上/u })
    expect(lock.getAttribute('aria-keyshortcuts')).toBe('L')
    expect(lock.textContent).toContain('L')
  })
})

describe('a pile renamed from its menu with the pointer', () => {
  it('keeps the name written when the field loses the focus, and Escape drops it', async () => {
    const world = await opened(canvas([item('a', { pile: 'p' })], [pile('p')]))
    tabTo(within(screen.getByRole('group', { name: '1 页的一叠' })).getAllByRole('button')[0]!)
    press('F2')
    fireEvent.change(screen.getByRole('textbox', { name: '一叠的名字' }), {
      target: { value: '周报材料' },
    })
    fireEvent.blur(screen.getByRole('textbox', { name: '一叠的名字' }))
    expect(await sent(world, 'arrange', canvas([item('a', { pile: 'p' })], [pile('p')]))).toEqual({
      piles: [{ pile: 'p', name: '周报材料' }],
    })
    tabTo(within(screen.getByRole('group', { name: '1 页的一叠' })).getAllByRole('button')[0]!)
    press('F2')
    fireEvent.change(screen.getByRole('textbox', { name: '一叠的名字' }), {
      target: { value: '不要' },
    })
    press('Escape')
    await settle()
    expect(screen.queryByRole('textbox', { name: '一叠的名字' })).toBeNull()
    expect(document.activeElement).toBe(
      within(screen.getByRole('group', { name: '1 页的一叠' })).getAllByRole('button')[0],
    )
    expect(world.fake.calls.filter(call => call.operation === 'arrange')).toHaveLength(1)
  })

  it('puts the focus in the name field, and the closing menu does not take it back', async () => {
    const one = item('a', { pile: 'p' })
    const two = item('b', { pile: 'p', rank: 2 })
    await opened(canvas([one, two], [pile('p')]))
    const more = screen.getByRole('button', { name: '2 页的一叠的更多操作' })
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: /改名/u }))
    await new Promise(resolve => setTimeout(resolve, 50))
    const field = screen.getByRole('textbox', { name: '一叠的名字' })
    expect(document.activeElement).toBe(field)
  })
})

describe('the accessible name of a handle', () => {
  it('says the kind and what the page reads, and no identifier, of its own or of the reference', async () => {
    await opened(canvas([item('a', { reference: { kind: NOTE, ref: '周报的便签' } })]))
    const named = within(page('a')).getAllByRole('button')[0]!
    expect(named.getAttribute('aria-label')).toBeNull()
    expect(within(page('a')).getByRole('button', { name: '挪动便签 便签' })).toBe(named)
  })
})
