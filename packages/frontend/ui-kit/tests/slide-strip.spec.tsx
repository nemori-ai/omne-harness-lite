// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, it } from 'vitest'

import { SlideStrip } from '../src/index.ts'

afterEach(cleanup)

it('holds each child as one item of a named strip and hands its element to the ref', () => {
  const ref = createRef<HTMLElement>()
  render(
    <SlideStrip ref={ref} role="tablist" label="已打开的预览" className="mine" at={1}>
      <button key="a" role="tab">
        甲
      </button>
      <button key="b" role="tab">
        乙
      </button>
    </SlideStrip>,
  )
  const strip = screen.getByRole('tablist', { name: '已打开的预览' })
  expect(ref.current).toBe(strip)
  expect(strip.classList.contains('omne-slide-strip') && strip.classList.contains('mine')).toBe(
    true,
  )
  const items = [...strip.querySelectorAll('.omne-slide-strip-item')]
  expect(items.map(item => item.textContent)).toEqual(['甲', '乙'])
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  const wrapper = strip.querySelector<HTMLElement>('.swiper-wrapper')
  expect(wrapper?.dataset['moreBefore']).toBe('false')
  expect(strip.hasAttribute('data-more-before')).toBe(false)
})

it('keeps in sight what the caller finds within the strip, when it is another than before', () => {
  const strips: Element[] = []
  const second = (strip: HTMLElement) => {
    strips.push(strip)
    return strip.querySelectorAll('button')[1] ?? null
  }
  const drawn = (at: (strip: HTMLElement) => Element | null) => (
    <SlideStrip label="页签" at={at}>
      <div>
        <button>甲</button>
        <button>乙</button>
      </div>
    </SlideStrip>
  )
  const view = render(drawn(second))
  expect(strips).toEqual([view.container.querySelector('.omne-slide-strip')])
  view.rerender(drawn(second))
  expect(strips).toHaveLength(1)
  view.rerender(drawn(strip => second(strip)))
  expect(strips).toHaveLength(2)
})
