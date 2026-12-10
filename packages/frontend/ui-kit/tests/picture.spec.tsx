// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { Picture, PictureGroup, Prose, type PictureOriginal } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function settle(ms = 50): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
}

const thumbnailOf = (container: HTMLElement): HTMLImageElement =>
  container.querySelector<HTMLImageElement>('.aimd-image img')!

const shownIn = (preview: HTMLElement): HTMLImageElement =>
  preview.querySelector<HTMLImageElement>('.aimd-image-preview-img')!

const previewOf = (): HTMLElement =>
  document.querySelector<HTMLElement>('dialog.aimd-image-preview')!

async function opened(container: HTMLElement, name: string): Promise<HTMLElement> {
  fireEvent.load(thumbnailOf(container))
  await settle()
  fireEvent.click(within(container).getByRole('button', { name }))
  await settle()
  return previewOf()
}

it('holds the place of a picture until it has loaded, and only then can it be opened', async () => {
  const { container } = render(<Picture src="blob:small" alt="草图" />)
  const frame = container.querySelector('.aimd-image')!
  expect(frame.getAttribute('data-status')).toBe('loading')
  expect(within(container).getByRole('status').textContent).toBe('图片在载入')
  expect(within(container).queryByRole('button', { name: '看大图：草图' })).toBeNull()
  fireEvent.load(thumbnailOf(container))
  await settle()
  expect(frame.getAttribute('data-status')).toBe('ready')
  expect(within(container).queryByRole('status')).toBeNull()
  expect(within(container).getByRole('button', { name: '看大图：草图' })).toBeTruthy()
})

it('says so when the picture cannot be loaded, and offers no preview of it', async () => {
  const { container } = render(<Picture src="blob:gone" alt="" />)
  fireEvent.error(thumbnailOf(container))
  await settle()
  expect(within(container).getByRole('alert').textContent).toBe('图片无法加载')
  expect(container.querySelector<HTMLButtonElement>('.aimd-image-trigger')?.disabled).toBe(true)
})

it('opens a preview named after the picture, with the tools off until the picture in it has loaded', async () => {
  const { container } = render(<Picture src="blob:small" alt="草图" />)
  const preview = await opened(container, '看大图：草图')
  expect(preview.getAttribute('aria-label')).toBe('草图')
  const shown = preview.querySelector<HTMLImageElement>('.aimd-image-preview-img')!
  expect(shown.getAttribute('src')).toBe('blob:small')
  const zoomIn = within(preview).getByRole('button', { name: '放大' }) as HTMLButtonElement
  expect(zoomIn.disabled).toBe(true)
  fireEvent.load(shown)
  await settle()
  expect(zoomIn.disabled).toBe(false)
  expect(
    (within(preview).getByRole('button', { name: '缩小' }) as HTMLButtonElement).disabled,
  ).toBe(true)
  expect(within(preview).getByRole('group', { name: '缩放图片' }).children).toHaveLength(6)
})

it('closes from the close button and hands the focus back to the picture without scrolling', async () => {
  const { container } = render(<Picture src="blob:small" alt="" />)
  const preview = await opened(container, '看大图')
  expect(preview.getAttribute('aria-label')).toBe('图片预览')
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  fireEvent.click(within(preview).getByRole('button', { name: '关闭预览' }))
  await settle(400)
  expect(document.querySelector('dialog.aimd-image-preview')).toBeNull()
  expect(document.activeElement?.classList.contains('aimd-image-trigger')).toBe(true)
  expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
})

it('tells its owner when the preview opens, shows the original once it is given, and keeps the zoom', async () => {
  const onOpen = vi.fn()
  const draw = (original?: PictureOriginal) => (
    <Picture
      src="blob:small"
      alt="草图"
      original={original}
      size={{ width: 1600, height: 900 }}
      onOpen={onOpen}
    />
  )
  const view = render(draw())
  const preview = await opened(view.container, '看大图：草图')
  expect(onOpen).toHaveBeenCalledTimes(1)
  const standIn = preview.querySelector<HTMLImageElement>('.aimd-image-preview-img')!
  expect(standIn.getAttribute('src')).toBe('blob:small')
  expect(standIn.style.aspectRatio).toBe('1600 / 900')
  fireEvent.load(standIn)
  await settle()
  fireEvent.click(within(preview).getByRole('button', { name: '放大' }))
  await settle()
  const zoomed = standIn.style.transform
  expect(zoomed).toContain('1.5')
  view.rerender(draw({ kind: 'reading' }))
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('blob:small')
  view.rerender(draw({ kind: 'shown', url: 'blob:whole' }))
  expect(preview.querySelector('.aimd-image-preview-img')?.getAttribute('src')).toBe('blob:small')
  fireEvent.load(preview.querySelector<HTMLImageElement>('img[hidden]')!)
  const whole = preview.querySelector<HTMLImageElement>('.aimd-image-preview-img')!
  expect(whole.getAttribute('src')).toBe('blob:whole')
  expect(whole.style.aspectRatio).toBe('')
  expect(whole.style.transform).toBe(zoomed)
  expect(thumbnailOf(view.container).getAttribute('src')).toBe('blob:small')
})

it('keeps the thumbnail in the preview and says why when the original cannot be read', async () => {
  const draw = (original?: PictureOriginal) => (
    <Picture src="blob:small" alt="草图" original={original} />
  )
  const view = render(draw())
  const preview = await opened(view.container, '看大图：草图')
  view.rerender(draw({ kind: 'unreadable', reason: '对象不在了' }))
  const lost = preview.querySelector('.omne-picture-lost')
  expect(lost?.getAttribute('role')).toBe('status')
  expect(lost?.textContent).toBe('原图读不出来：对象不在了')
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('blob:small')
})

it('draws what it is given beside the picture once the picture is ready', async () => {
  const { container } = render(
    <Picture src="blob:small" alt="草图">
      <button type="button">取回</button>
    </Picture>,
  )
  expect(container.querySelector('.omne-image-actions')?.textContent).toBe('取回')
  expect(
    render(<Picture src="blob:small" alt="" />).container.querySelector('.omne-image-actions'),
  ).toBeNull()
  expect(screen.getAllByRole('button', { name: '取回' })).toHaveLength(1)
})

it('joins the pictures of one group into a gallery, in the order they stand on the page', async () => {
  const { container } = render(
    <PictureGroup>
      <Picture src="blob:one" alt="一" />
      <Picture src="blob:two" alt="二" original={{ kind: 'shown', url: 'blob:two-whole' }} />
    </PictureGroup>,
  )
  for (const image of container.querySelectorAll<HTMLImageElement>('.aimd-image img'))
    fireEvent.load(image)
  await settle()
  fireEvent.click(within(container).getByRole('button', { name: '看大图：二' }))
  await settle()
  const preview = previewOf()
  expect(preview.querySelector('.aimd-image-preview-progress')?.textContent).toBe('2 / 2')
  fireEvent.load(preview.querySelector<HTMLImageElement>('img[hidden]')!)
  expect(shownIn(preview).getAttribute('src')).toBe('blob:two-whole')
  const next = within(preview).getByRole('button', { name: '下一张' }) as HTMLButtonElement
  expect(next.disabled).toBe(true)
  fireEvent.keyDown(preview, { key: 'ArrowLeft' })
  await settle()
  expect(preview.getAttribute('aria-label')).toBe('一')
  expect(shownIn(preview).getAttribute('src')).toBe('blob:one')
  expect(preview.querySelector('.aimd-image-preview-progress')?.textContent).toBe('1 / 2')
  fireEvent.click(within(preview).getByRole('button', { name: '下一张' }))
  await settle()
  expect(shownIn(preview).getAttribute('src')).toBe('blob:two-whole')
})

it('keeps pictures outside a group apart: each opens alone, with no way to another', async () => {
  const { container } = render(
    <>
      <Picture src="blob:one" alt="一" />
      <Picture src="blob:two" alt="二" />
    </>,
  )
  for (const image of container.querySelectorAll<HTMLImageElement>('.aimd-image img'))
    fireEvent.load(image)
  await settle()
  fireEvent.click(within(container).getByRole('button', { name: '看大图：一' }))
  await settle()
  const preview = previewOf()
  expect(preview.querySelector('.aimd-image-preview-progress')).toBeNull()
  expect(within(preview).queryByRole('button', { name: '下一张' })).toBeNull()
})

it('is no button inside a link or a button: the press belongs to what holds it', async () => {
  const { container } = render(
    <a href="https://example.com/">
      <Picture src="blob:small" alt="草图" />
    </a>,
  )
  fireEvent.load(thumbnailOf(container))
  await settle()
  expect(container.querySelector('button')).toBeNull()
  expect(within(container).getByRole('img', { name: '草图' })).toBeTruthy()
})

it('reads the picture in the preview the way it read the one on the page', async () => {
  const { container } = render(
    <Picture src="https://example.com/a.png" alt="" referrerPolicy="no-referrer" loading="lazy" />,
  )
  expect(thumbnailOf(container).getAttribute('loading')).toBe('lazy')
  const preview = await opened(container, '看大图')
  expect(preview.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')
})

it('a picture that is a link in a reply stays a link, and one of two replies is no gallery with the other', async () => {
  const { container } = render(
    <>
      <Prose text="[![徽章](https://example.com/badge.png)](https://example.com/)" />
      <Prose text="![另一篇](https://example.com/other.png)" />
    </>,
  )
  await settle()
  for (const image of container.querySelectorAll<HTMLImageElement>('.aimd-image img'))
    fireEvent.load(image)
  await settle()
  expect(within(container).queryByRole('button', { name: '看大图：徽章' })).toBeNull()
  expect(container.querySelector('a img')?.getAttribute('alt')).toBe('徽章')
  fireEvent.click(within(container).getByRole('button', { name: '看大图：另一篇' }))
  await settle()
  expect(previewOf().querySelector('.aimd-image-preview-progress')).toBeNull()
})

it('keeps the thumbnail and says so when the original was read but cannot be drawn', async () => {
  const draw = (original?: PictureOriginal) => (
    <Picture src="blob:small" alt="草图" original={original} />
  )
  const view = render(draw())
  const preview = await opened(view.container, '看大图：草图')
  fireEvent.load(shownIn(preview))
  view.rerender(draw({ kind: 'shown', url: 'blob:heic' }))
  fireEvent.error(preview.querySelector<HTMLImageElement>('img[hidden]')!)
  await settle()
  expect(shownIn(preview).getAttribute('src')).toBe('blob:small')
  expect(preview.querySelector('.omne-picture-lost')?.textContent).toBe(
    '原图读不出来：图片无法加载',
  )
  expect(
    (within(preview).getByRole('button', { name: '放大' }) as HTMLButtonElement).disabled,
  ).toBe(false)
})

it('loads the next picture of a group again even when it has the address of the one before', async () => {
  const { container } = render(
    <PictureGroup>
      <Picture src="blob:same" alt="一" />
      <Picture src="blob:same" alt="二" />
    </PictureGroup>,
  )
  for (const image of container.querySelectorAll<HTMLImageElement>('.aimd-image img'))
    fireEvent.load(image)
  await settle()
  fireEvent.click(within(container).getByRole('button', { name: '看大图：一' }))
  await settle()
  const preview = previewOf()
  const first = shownIn(preview)
  fireEvent.load(first)
  fireEvent.click(within(preview).getByRole('button', { name: '下一张' }))
  await settle()
  const second = shownIn(preview)
  expect(second).not.toBe(first)
  fireEvent.load(second)
  await settle()
  expect(second.style.visibility).toBe('visible')
})

it('keeps the keys, presses and wheel of the preview from what holds the picture', async () => {
  const heard = vi.fn()
  const { container } = render(
    <div onKeyDown={heard} onKeyUp={heard} onClick={heard} onWheel={heard} onPointerDown={heard}>
      <Picture src="blob:small" alt="草图" />
    </div>,
  )
  fireEvent.load(thumbnailOf(container))
  await settle()
  const trigger = within(container).getByRole('button', { name: '看大图：草图' })
  fireEvent.click(trigger)
  await settle()
  heard.mockClear()
  const preview = previewOf()
  fireEvent.keyDown(preview, { key: 'Backspace' })
  fireEvent.keyUp(preview, { key: 'Backspace' })
  fireEvent.wheel(shownIn(preview), { deltaX: 40 })
  fireEvent.pointerDown(shownIn(preview))
  fireEvent.click(within(preview).getByRole('button', { name: '放大' }))
  expect(heard).not.toHaveBeenCalled()
})

it('writes no words while it loads or fails when asked to stay quiet, and still says which it is', async () => {
  const { container } = render(<Picture src="blob:small" alt="草图" quiet />)
  const frame = container.querySelector('.aimd-image')!
  expect(frame.getAttribute('data-status')).toBe('loading')
  expect(within(container).queryByRole('status')).toBeNull()
  fireEvent.error(thumbnailOf(container))
  await settle()
  expect(frame.getAttribute('data-status')).toBe('error')
  expect(within(container).queryByRole('alert')).toBeNull()
})
