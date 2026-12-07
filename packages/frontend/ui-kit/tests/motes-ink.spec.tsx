// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { FIGURE_SIZE, InkMotes, OutOfTouch } from '../src/index.ts'
import { MotesBody } from '../src/ink/motes.ts'

afterEach(cleanup)

it('墨点画在和形一样大的一块里，读屏不读，不算一个形', () => {
  const view = render(<InkMotes doing="thinking" listening carried={false} />)
  const motes = view.container.querySelector<HTMLElement>('[data-ink-motes]')
  expect(motes?.getAttribute('aria-hidden')).toBe('true')
  expect(motes?.style.width).toBe(`${FIGURE_SIZE}px`)
  expect(motes?.style.height).toBe(`${FIGURE_SIZE}px`)
  expect(motes?.querySelector('canvas')).not.toBeNull()
  expect(view.container.querySelector('[data-figure-ink]')).toBeNull()
  view.rerender(<InkMotes doing="idle" carried />)
  expect(view.container.querySelectorAll('[data-ink-motes]')).toHaveLength(1)
  view.unmount()
})

it('听不到服务端时，墨点不知道那件事还在不在做：当闲着画，不重点', () => {
  const told = vi.spyOn(MotesBody.prototype, 'setDoing')
  const view = render(
    <OutOfTouch.Provider value={false}>
      <InkMotes doing="thinking" />
    </OutOfTouch.Provider>,
  )
  expect(told).toHaveBeenLastCalledWith('working')
  view.rerender(
    <OutOfTouch.Provider value>
      <InkMotes doing="thinking" />
    </OutOfTouch.Provider>,
  )
  expect(told).toHaveBeenLastCalledWith('idle')
  view.unmount()
})
