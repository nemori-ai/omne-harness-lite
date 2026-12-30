// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { fakeGate } from './support/fake-modules.tsx'
import { CHAT, chatPage, setup } from './support/shell-setup.tsx'

const BOXES: Record<string, readonly [number, number, number, number]> = {
  'shell-float': [0, 0, 1000, 800],
  'shell-float-item': [920, 720, 56, 56],
  covered: [900, 700, 80, 40],
  later: [900, 600, 80, 40],
}
let frames: (() => void)[] = []
let told = new Map<Element, () => void>()
let measured = 0

beforeEach(() => {
  frames = []
  told = new Map()
  measured = 0
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  // As in a browser, an observer tells the size of a thing as soon as it starts to watch it.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly own = new Set<Element>()
      constructor(readonly hear: (of: readonly { target: Element }[]) => void) {}
      observe(target: Element) {
        this.own.add(target)
        const tell = () => this.own.has(target) && this.hear([{ target }])
        told.set(target, () => void tell())
        queueMicrotask(tell)
      }
      unobserve(target: Element) {
        this.own.delete(target)
      }
      disconnect() {
        this.own.clear()
      }
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const name = [...this.classList].find(item => item in BOXES)
    if (name === 'covered') measured += 1
    const [left, top, width, height] = BOXES[name ?? ''] ?? [0, 0, 0, 0]
    return new DOMRect(left, top, width, height)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Runs the frames asked for, a few rounds of them; what is still asked for after that never ends. */
async function rounds(count: number): Promise<number> {
  let ran = 0
  for (let round = 0; round < count; round += 1)
    await act(async () => {
      for (const run of frames.splice(0)) {
        ran += 1
        run()
      }
      await new Promise(done => setTimeout(done, 0))
    })
  return ran
}

async function covered() {
  const t = await setup({
    login: 'signed-in',
    modules: [
      fakeGate(),
      chatPage,
      defineUiModule({
        name: 'pet',
        needs: {},
        apply: shell => shell.contribute('float', { id: 'pet', order: 0, render: () => <i /> }),
      }),
    ],
  })
  await t.provide(CHAT)
  const button = document.createElement('button')
  button.className = 'covered'
  const text = document.createElement('p')
  await act(async () => void document.querySelector('.app-shell')!.append(button, text))
  await rounds(10)
  return { button, text }
}

it('随身入口让开压住的控件，让开之后不再要帧', async () => {
  await covered()
  const item = document.querySelector<HTMLElement>('.shell-float-item')!
  expect(Number.parseFloat(item.style.bottom)).toBeGreaterThan(100)
  expect(await rounds(10)).toBe(0)
})

it('来了一个控件只量一次；压着的控件自己变了大小才再量', async () => {
  const { button } = await covered()
  const later = document.createElement('button')
  later.className = 'later'
  await act(async () => void document.querySelector('.app-shell')!.append(later))
  expect(await rounds(10)).toBe(1)
  told.get(button)!()
  expect(await rounds(10)).toBe(0)
  const was = BOXES['covered']!
  BOXES['covered'] = [900, 660, 80, 80]
  told.get(button)!()
  BOXES['covered'] = was
  expect(await rounds(10)).toBe(1)
})

it('页面里只有字在变时不量；多出或少掉控件、露出或收起一块时才量', async () => {
  const { button, text } = await covered()
  measured = 0
  for (let i = 0; i < 5; i += 1) {
    text.append(document.createElement('span'))
    await rounds(2)
  }
  expect(measured).toBe(0)
  text.hidden = true
  await rounds(3)
  expect(measured).toBeGreaterThan(0)
  const item = document.querySelector<HTMLElement>('.shell-float-item')!
  button.remove()
  await rounds(3)
  expect(Number.parseFloat(item.style.bottom)).toBeLessThan(100)
})

it('只改窗口高度时跟着控件走：重新量一次，停手之后不再要帧', async () => {
  await covered()
  const layer = document.querySelector('.shell-float')!
  const item = document.querySelector<HTMLElement>('.shell-float-item')!
  const before = item.style.bottom
  const measures = vi.spyOn(document, 'querySelectorAll')
  const resize = async (height: number) => {
    measures.mockClear()
    BOXES['shell-float'] = [0, 0, 1000, height]
    BOXES['covered'] = [900, height - 100, 80, 40]
    await act(async () => told.get(layer)!())
  }
  for (const height of [600, 800]) {
    await resize(height)
    expect(item.style.bottom).toBe(before)
    expect(await rounds(10)).toBe(0)
    expect(measures).toHaveBeenCalledTimes(1)
  }
})
