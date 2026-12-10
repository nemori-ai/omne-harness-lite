// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { Prose } from '../src/index.ts'
import { sizedSvg } from '../src/prose/diagram.tsx'
import { imageFileName, onTheWeb } from '../src/prose/image.tsx'
import { diagramLimits, inlineHeight, naturalSize } from '../src/prose/diagram-paper.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 50))
  })
}

it('opens a table whole in a full window layer that closes again', async () => {
  const { container } = render(<Prose text={'| 名称 | 状态 |\n| --- | --- |\n| 甲 | 完成 |'} />)
  await settle()
  fireEvent.click(
    within(container.querySelector<HTMLElement>('.omne-table-actions')!).getByRole('button', {
      name: '全屏',
    }),
  )
  const layer = await screen.findByRole('dialog', { name: '表格' })
  expect(within(layer).getByRole('table').textContent).toContain('甲完成')
  expect(within(layer).getByRole('button', { name: '复制表格' })).toBeTruthy()
  fireEvent.click(within(layer).getByRole('button', { name: '退出全屏' }))
  await settle()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('reads the drawn size of a diagram from its view box', () => {
  expect(naturalSize('<svg viewBox="-8 -8 194.9 585.8" width="100%"></svg>')).toEqual({
    width: 194.9,
    height: 585.8,
  })
  expect(naturalSize('<svg width="100%"></svg>')).toBeNull()
  expect(naturalSize('<svg viewBox="0 0 0 10"></svg>')).toBeNull()
})

it('draws a diagram in the reply at its own height, smaller only to fit the width or the cap', () => {
  expect(inlineHeight({ width: 200, height: 600 }, 500, 640, 1)).toBe(600)
  expect(inlineHeight({ width: 1000, height: 300 }, 500, 640, 1)).toBe(150)
  expect(inlineHeight({ width: 200, height: 1280 }, 500, 640, 1)).toBe(640)
  expect(inlineHeight({ width: 200, height: 600 }, 500, 2000, 1.25)).toBe(750)
})

it('zooms out no further than the fitted size or a tenth, and in to three times', () => {
  expect(diagramLimits(0.5)).toEqual({ min: 0.1, max: 3, free: true })
  expect(diagramLimits(0.05)).toEqual({ min: 0.05, max: 3, free: true })
})

it('writes the drawn size into a diagram before it is turned into a picture', () => {
  const sized = sizedSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="100%" style="max-width: 120px;"><g/></svg>',
    { width: 120, height: 80 },
  )
  const svg = new DOMParser().parseFromString(sized, 'image/svg+xml').documentElement
  expect(svg.getAttribute('width')).toBe('120')
  expect(svg.getAttribute('height')).toBe('80')
  expect(svg.getAttribute('style') ?? '').not.toContain('max-width')
})

it('shows a picture from the web as a gallery thumbnail named in Chinese, with a download beside it', async () => {
  const { container } = render(<Prose text="![流程](https://example.com/a/flow.png)" />)
  await settle()
  const image = container.querySelector<HTMLImageElement>('.omne-image img')!
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
  fireEvent.load(image)
  await settle()
  expect(container.querySelector('.aimd-image')?.getAttribute('data-status')).toBe('ready')
  expect(within(container).getByRole('button', { name: '看大图：流程' })).toBeTruthy()
  expect(within(container).getByRole('button', { name: '下载图片' })).toBeTruthy()
})

it('holds the place of a picture whose address is still being written with a box that says so', async () => {
  const { container } = render(
    <Prose text="前面一句。\n\n![流程](https://example.com/a/fl" isAnimating />,
  )
  await settle()
  const chip = container.querySelector('.omne-image .aimd-image-generating')
  expect(chip?.getAttribute('role')).toBe('status')
  expect(chip?.textContent).toContain('图片在生成')
  expect(container.querySelector('.omne-image img')).toBeNull()
})

it('says in Chinese that a picture could not be loaded', async () => {
  const { container } = render(<Prose text="![流程](https://example.com/missing.png)" />)
  await settle()
  fireEvent.error(container.querySelector<HTMLImageElement>('.omne-image img')!)
  await settle()
  expect(container.querySelector('.aimd-image-feedback')?.textContent).toContain('图片无法加载')
})

it('opens the picture in the browser when it cannot be fetched to be saved', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('blocked'))
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const { container } = render(<Prose text="![流程](https://example.com/a/flow.png)" />)
  await settle()
  fireEvent.click(within(container).getByRole('button', { name: '下载图片' }))
  await settle()
  expect(open).toHaveBeenCalledWith(
    'https://example.com/a/flow.png',
    '_blank',
    'noopener,noreferrer',
  )
})

it('names a saved picture after the last part of its address', () => {
  expect(imageFileName('https://example.com/a/%E5%9B%BE.png?x=1')).toBe('图.png')
  expect(imageFileName('https://example.com/')).toBe('image')
  expect(onTheWeb('https://example.com/a.png')).toBe(true)
  expect(onTheWeb('data:image/png;base64,AAAA')).toBe(false)
})

it('holds a place for a picture whose address is still being written', async () => {
  const { container } = render(
    <Prose text={'前文\n\n![一张图](https://example.com/a'} isAnimating />,
  )
  const place = await screen.findByRole('status', {}, { timeout: 5000 })
  expect(place.textContent).toBe('图片在生成')
  expect(place.getAttribute('title')).toBe('一张图')
  expect(container.querySelector('.omne-image-actions')).toBeNull()
})

it('leaves the conversation where it was when the preview hands focus back to the picture it opened from', async () => {
  const { container } = render(
    <div data-testid="scroller" style={{ overflowY: 'auto' }}>
      <Prose text={'![一](https://example.com/1.png)\n\n![二](https://example.com/2.png)'} />
    </div>,
  )
  await settle()
  for (const image of container.querySelectorAll<HTMLImageElement>('.omne-image img'))
    fireEvent.load(image)
  await settle()
  const scroller = screen.getByTestId('scroller')
  vi.spyOn(scroller, 'scrollHeight', 'get').mockReturnValue(4000)
  vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(800)
  scroller.scrollTop = 2534
  const focus = HTMLElement.prototype.focus
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options,
  ) {
    focus.call(this, options)
    if (this.classList.contains('aimd-image-trigger') && options?.preventScroll !== true)
      scroller.scrollTop = 2218
  })
  fireEvent.click(within(container).getByRole('button', { name: '看大图：一' }))
  await settle()
  const preview = document.querySelector<HTMLElement>('dialog.aimd-image-preview')!
  fireEvent.click(preview.querySelector<HTMLElement>('.aimd-image-preview-switch-next')!)
  await settle()
  fireEvent.click(preview.querySelector<HTMLElement>('.aimd-image-preview-mask')!)
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 400))
  })
  expect(document.activeElement?.classList.contains('aimd-image-trigger')).toBe(true)
  expect(scroller.scrollTop).toBe(2534)
})

it('draws a picture written into the text itself only where that is asked for, and never one that is a drawing', async () => {
  const text =
    '![内嵌](data:image/png;base64,iVBORw0KGgo=)\n\n![矢量](data:image/svg+xml;base64,PHN2Zy8+)'
  const plain = render(<Prose text={text} />)
  await settle()
  expect(plain.container.querySelector('img')).toBeNull()
  const asked = render(<Prose text={text} embeddedImages />)
  await settle()
  const images = [...asked.container.querySelectorAll('img')]
  expect(images.map(image => image.getAttribute('alt'))).toEqual(['内嵌'])
  expect(images[0]?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
  expect(asked.container.textContent).toContain('矢量')
  expect(imageFileName('data:image/png;base64,iVBORw0KGgo=')).toBe('image.png')
  expect(imageFileName('data:image/jpeg;base64,AAAA')).toBe('image.jpg')
})
