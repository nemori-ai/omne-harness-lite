// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import { fitSlide, slideStep, SlideReader } from '../src/view/preview/slide-reader.tsx'
import { readOffice } from '../src/model/office-preview.ts'
import { pptxFixture } from './fixtures/office.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
it('seed 20261130: 2000 generated aspect ratios fit the workspace without distortion', () => {
  const next = random(20261130)
  for (let i = 0; i < 2000; i++) {
    const [width, height, boxWidth, boxHeight] = Array.from({ length: 4 }, () => 1 + next() * 10000)
    const fit = fitSlide(width!, height!, boxWidth!, boxHeight!)!
    expect(fit.width).toBeLessThanOrEqual(boxWidth! + 1e-8)
    expect(fit.height).toBeLessThanOrEqual(boxHeight! + 1e-8)
    expect(fit.width / fit.height).toBeCloseTo(width! / height!, 8)
    expect(
      Math.min(Math.abs(fit.width - boxWidth!), Math.abs(fit.height - boxHeight!)),
    ).toBeLessThan(1e-8)
  }
  expect(fitSlide(0, 100, 100, 100)).toBeUndefined()
  expect(fitSlide(100, 100, 0, 100)).toBeUndefined()
})
it('seed 9517: 500 sequences of 100 page actions stay bounded and reach both ends', () => {
  const next = random(9517),
    keys = ['PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'x']
  for (let sample = 0; sample < 500; sample++) {
    const count = 1 + Math.floor(next() * 500)
    let at = Math.floor(next() * count)
    for (let action = 0; action < 100; action++) {
      const before = at,
        key = keys[Math.floor(next() * keys.length)]!
      at = slideStep(at, count, key)
      expect(at).toBeGreaterThanOrEqual(0)
      expect(at).toBeLessThan(count)
      if (key === 'Home') expect(at).toBe(0)
      if (key === 'End') expect(at).toBe(count - 1)
      if (key === 'x') expect(at).toBe(before)
    }
    expect(slideStep(0, count, 'PageUp')).toBe(0)
    expect(slideStep(count - 1, count, 'PageDown')).toBe(count - 1)
  }
})
it('reads a real PowerPoint, selects its thumbnails and uses page keys on the canvas', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const view = await readOffice(
    await pptxFixture(),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  )
  if (view.kind !== 'slides') throw new Error('Expected real slide images')
  function Harness() {
    const [chosen, select] = useState(0),
      article = useRef<HTMLElement>(null)
    return (
      <SlideReader
        slides={view.kind === 'slides' ? view.slides : []}
        chosen={chosen}
        select={select}
        article={article}
        name="真实演示文稿"
      />
    )
  }
  render(<Harness />)
  expect(screen.getByRole('radio', { name: '第 1 页' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('radio', { name: '第 2 页' }))
  expect(screen.getByRole('img', { name: '幻灯片 2' }).getAttribute('src')).toBe(view.slides[1])
  expect(screen.getByRole('button', { name: '下一页' })).toHaveProperty('disabled', true)
  fireEvent.keyDown(screen.getByRole('article'), { key: 'Home' })
  expect(screen.getByRole('img', { name: '幻灯片 1' }).getAttribute('src')).toBe(view.slides[0])
  fireEvent.keyDown(screen.getByRole('article'), { key: 'PageDown' })
  expect(screen.getByRole('radio', { name: '第 2 页' }).getAttribute('aria-checked')).toBe('true')
})

it('owns only canvas wheel gestures and keeps one page for a continuous pixel stream', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const slides = ['one', 'two', 'three'].map(
    text =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`)}`,
  )
  function Harness() {
    const [chosen, select] = useState(0),
      article = useRef<HTMLElement>(null)
    return (
      <SlideReader slides={slides} chosen={chosen} select={select} article={article} name="wheel" />
    )
  }
  render(<Harness />)
  const wheel = (target: Element, time: number, extra: WheelEventInit = {}) => {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 120,
      ...extra,
    })
    Object.defineProperty(event, 'timeStamp', { value: time })
    // Happy DOM's WheelEvent omits modifier fields; Chromium receives them natively.
    Object.defineProperties(event, {
      ctrlKey: { value: extra.ctrlKey ?? false },
      metaKey: { value: extra.metaKey ?? false },
    })
    fireEvent(target, event)
    return event
  }
  const canvas = screen.getByRole('article')
  expect(wheel(canvas, 0).defaultPrevented).toBe(true)
  expect(screen.getByRole('img', { name: '幻灯片 2' })).toBeTruthy()
  for (const time of [10, 30, 60, 110, 200]) wheel(canvas, time)
  expect(screen.getByRole('img', { name: '幻灯片 2' })).toBeTruthy()
  expect(wheel(screen.getByRole('radio', { name: '第 1 页' }), 500).defaultPrevented).toBe(false)
  expect(wheel(canvas, 600, { deltaX: 200 }).defaultPrevented).toBe(false)
  expect(wheel(canvas, 700, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(wheel(canvas, 800, { metaKey: true }).defaultPrevented).toBe(false)
  wheel(canvas, 1000)
  expect(screen.getByRole('img', { name: '幻灯片 3' })).toBeTruthy()
  wheel(canvas, 1300)
  expect(screen.getByRole('img', { name: '幻灯片 3' })).toBeTruthy()
})
