// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CallChildren, CallChildrenStore } from '../src/index.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const REFERENCE = '["tool-invocation",2,"call-1","admit-1"]'

afterEach(cleanup)

const refOf = (key: string) => ({
  storage: 'local',
  key,
  mediaType: 'image/png',
  bytes: '9',
  digest: `sha256:${key}`,
})
const item = (ordinal: number, state: string, media?: readonly object[]) => ({
  ordinal,
  tool: 'Models',
  command: 'generate',
  preview: `picture ${String(ordinal)}`,
  state,
  child: `child-${String(ordinal)}`,
  ...(media === undefined ? {} : { media }),
})

function storeOf(items: readonly object[]) {
  const list = vi.fn(async () => ({ outcome: 'succeeded', body: { items, next: null } }))
  return new CallChildrenStore({ 'list-call-children': list } as never, 60_000)
}

describe('the media of the positions under a call (C7)', () => {
  it('a single one stands under the rows as it is, drawn by its kind with the medium as content', async () => {
    const image = { kind: 'image', ref: refOf('a'), facts: { kind: 'image', widthPixels: 4 } }
    const store = storeOf([item(0, 'completed', [image]), item(1, 'running')])
    const draw = vi.fn((kind: string, content: unknown) => (
      <img alt={`${kind} ${(content as { ref: { key: string } }).ref.key}`} />
    ))
    render(<CallChildren store={store} tenant={TENANT} reference={REFERENCE} media={draw} />)
    expect(await screen.findByAltText('image a')).toBeTruthy()
    expect(draw.mock.calls).toEqual([['image', image]])
    const completed = document.querySelector('[data-child-state="completed"]')
    // The row stays one line of words; the picture stands under the rows, not in one.
    expect(completed?.querySelector('img')).toBeNull()
    expect(document.querySelector('.omne-process-row img')).toBeNull()
    expect(document.querySelector('.omne-process-row')?.textContent).toBe(
      '0Models generatepicture 0',
    )
    expect(document.querySelector('.omne-media-pile')).toBeNull()
  })

  it('several pile up under the rows: the top one shows whole and the rest are counted', async () => {
    const one = { kind: 'image', ref: refOf('a') }
    const two = { kind: 'image', ref: refOf('b') }
    render(
      <CallChildren
        store={storeOf([item(0, 'completed', [one]), item(1, 'completed', [two])])}
        tenant={TENANT}
        reference={REFERENCE}
        media={(kind, content) => (
          <img alt={`${kind} ${(content as { ref: { key: string } }).ref.key}`} />
        )}
      />,
    )
    await screen.findByRole('list', { name: '子调用' })
    const pile = document.querySelector('.omne-media-pile')
    expect(pile).not.toBeNull()
    expect(pile?.querySelectorAll('.omne-media-pile-card')).toHaveLength(2)
    expect(document.querySelector('.omne-media-pile-count')?.textContent).toBe('2')
    expect(document.querySelectorAll('ol .omne-process-row img')).toHaveLength(0)
  })

  it('draw nothing more without a drawing, or for a position that keeps none', async () => {
    const image = { kind: 'image', ref: refOf('a') }
    render(
      <CallChildren
        store={storeOf([item(0, 'completed', [image]), item(1, 'completed', [])])}
        tenant={TENANT}
        reference={REFERENCE}
      />,
    )
    await screen.findByRole('list', { name: '子调用' })
    expect(document.querySelectorAll('img')).toHaveLength(0)
  })
})
