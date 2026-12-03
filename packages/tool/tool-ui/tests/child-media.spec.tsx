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
  it('stand under the position that keeps them, each drawn by its kind with the medium as content', async () => {
    const image = { kind: 'image', ref: refOf('a'), facts: { kind: 'image', widthPixels: 4 } }
    const store = storeOf([item(0, 'completed', [image]), item(1, 'running')])
    const draw = vi.fn((kind: string, content: unknown) => (
      <img alt={`${kind} ${(content as { ref: { key: string } }).ref.key}`} />
    ))
    render(<CallChildren store={store} tenant={TENANT} reference={REFERENCE} media={draw} />)
    expect(await screen.findByAltText('image a')).toBeTruthy()
    expect(draw.mock.calls).toEqual([['image', image]])
    const completed = document.querySelector('[data-child-state="completed"]')
    expect(completed?.querySelector('img')).not.toBeNull()
    // The row stays one line of words; the image stands under it, not in it.
    expect(completed?.querySelector('.omne-process-row img')).toBeNull()
    expect(completed?.querySelector('.omne-process-row')?.textContent).toBe(
      '0Models generatepicture 0',
    )
    expect(document.querySelector('[data-child-state="running"] img')).toBeNull()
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
