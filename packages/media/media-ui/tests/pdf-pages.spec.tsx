// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PdfPages } from '../src/view/preview/pdf-pages.tsx'

const opened = vi.hoisted(() => [] as unknown[])
vi.mock('unpdf/pdfjs', () => ({
  getDocument: (options: unknown) => (
    opened.push(options),
    {
      promise: Promise.resolve({ numPages: 3, getPage: () => new Promise(() => undefined) }),
      destroy: () => Promise.resolve(),
    }
  ),
}))
afterEach(cleanup)

it('pages a PDF like the slide reader: one centred group, the next arrow turned forward, paging keys', async () => {
  render(<PdfPages bytes={new Uint8Array([1])} />)
  expect((await screen.findByRole('navigation', { name: 'PDF 分页' })).textContent).toBe(
    '第 1 / 3 页',
  )
  const next = screen.getByRole('button', { name: '下一页' })
  expect(next.querySelector('svg')?.classList.contains('omne-media-forward')).toBe(true)
  expect(
    screen.getByRole('button', { name: '上一页' }).querySelector('.omne-media-forward'),
  ).toBeNull()
  fireEvent.click(next)
  expect(screen.getByRole('navigation').textContent).toBe('第 2 / 3 页')
  const page = screen.getByRole('img', { name: 'PDF 第 2 页' })
  fireEvent.keyDown(page, { key: 'End' })
  expect(screen.getByRole('navigation').textContent).toBe('第 3 / 3 页')
  fireEvent.keyDown(screen.getByRole('img'), { key: 'ArrowLeft' })
  expect(screen.getByRole('navigation').textContent).toBe('第 2 / 3 页')
})

it("hands pdf.js the host's character maps and standard fonts, for a PDF whose fonts are not embedded", async () => {
  opened.length = 0
  const data = { cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/' }
  render(<PdfPages bytes={new Uint8Array([1])} data={data} />)
  await screen.findByRole('navigation', { name: 'PDF 分页' })
  expect(opened).toEqual([expect.objectContaining(data)])
})
