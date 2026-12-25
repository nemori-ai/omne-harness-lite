// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OfficeView } from '../src/model/office-preview.ts'
import type { PrintDocument } from '../src/host.ts'
import { wordPageMarkup } from '../src/model/preview-document.ts'
import { OfficePreview } from '../src/view/office-preview.tsx'
import { WordReader } from '../src/view/word-reader.tsx'
import { memorySource, previewed } from './fixtures/memory-source.ts'
import { docxFixture } from './fixtures/office.ts'

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PAGE = `<div class="docx-wrapper"><section class="docx"><h1 id="结论">结论</h1><p>
<a href="https://example.org/a">原文</a> <a href="#结论">到结论</a> <a href="#%E0%A4%A">坏锚点</a>
<a href="季度复盘.docx">另一份</a></p></section></div>`
const view: Extract<OfficeView, { kind: 'word' }> = {
  kind: 'word',
  pages: wordPageMarkup(PAGE),
  styles: '.docx{color:red}</style><script>',
}

let resized: () => void = () => undefined
let visible = true
let hostWidth = 1032

beforeEach(() => {
  visible = true
  hostWidth = 1032
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(told: () => void) {
        resized = told
      }
      observe() {}
      disconnect() {}
    },
  )
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The page the frame would load: what `srcdoc` says, read into a document the reader can reach. */
function loaded(frame: HTMLIFrameElement): Document {
  const page = new DOMParser().parseFromString(frame.srcdoc, 'text/html')
  const paper = page.querySelector<HTMLElement>('section.docx')!
  Object.defineProperty(paper, 'offsetWidth', { value: 800 })
  Object.defineProperty(frame, 'contentDocument', { value: page, configurable: true })
  Object.defineProperty(frame, 'clientWidth', { get: () => hostWidth, configurable: true })
  Object.defineProperty(frame, 'checkVisibility', { value: () => visible, configurable: true })
  fireEvent.load(frame)
  return page
}
const zoomOf = (page: Document) =>
  page.querySelector<HTMLElement>('.docx-wrapper')!.style.getPropertyValue('zoom')

it('draws a Word document in a frame of its own that runs no script and reaches no network', async () => {
  const report = docxFixture()
  render(<OfficePreview {...previewed(memorySource('报告.docx', WORD, report), report)} />)
  const frame = (await screen.findByTitle('报告.docx')) as HTMLIFrameElement
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
  const page = new DOMParser().parseFromString(frame.srcdoc, 'text/html')
  expect(
    page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'),
  ).toBe(
    "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  )
  expect(page.body.textContent).toContain('Office fixture report')
  expect(screen.queryByRole('button', { name: '导出 PDF' })).toBeNull()
})

it('fits the width of the page until a size is chosen, and leaves the size alone while it is hidden', async () => {
  render(<WordReader view={view} name="报告.docx" />)
  const page = loaded(screen.getByTitle('报告.docx') as HTMLIFrameElement)
  await waitFor(() => expect(zoomOf(page)).toBe('1.25'))
  hostWidth = 432
  resized()
  expect(zoomOf(page)).toBe('0.5')
  visible = false
  hostWidth = 0
  resized()
  expect(zoomOf(page)).toBe('0.5')
  visible = true
  for (const [label, zoom] of [
    ['100%', '1'],
    ['125%', '1.25'],
  ] as const) {
    fireEvent.keyDown(screen.getByRole('combobox', { name: '文档缩放' }), { key: 'Enter' })
    fireEvent.keyDown(await screen.findByRole('option', { name: label }), { key: 'Enter' })
    await waitFor(() => expect(zoomOf(page)).toBe(zoom))
  }
})

it('hands a web link to the host, goes to an anchor inside, and follows no link to another file', async () => {
  const openWeb = vi.fn()
  render(<WordReader view={view} name="报告.docx" openWeb={openWeb} />)
  const page = loaded(screen.getByTitle('报告.docx') as HTMLIFrameElement)
  const heading = page.querySelector<HTMLElement>('h1')!
  const scrolled = vi.fn()
  heading.scrollIntoView = scrolled
  await waitFor(() => expect(zoomOf(page)).not.toBe(''))
  const followed = [...page.querySelectorAll('a[href]')].map(link => {
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    return [link.textContent, click.defaultPrevented]
  })
  expect(followed.map(([text]) => text)).toContain('原文')
  expect(followed.every(([, kept]) => kept)).toBe(true)
  expect(openWeb.mock.calls).toEqual([['https://example.org/a']])
  expect(scrolled).toHaveBeenCalledTimes(1)
})

it('exports the pages with their own styles, which cannot close the style they stand in', async () => {
  const print = vi.fn<PrintDocument>(async () => ({ kind: 'saved' as const }))
  render(<WordReader view={view} name="报告.docx" print={print} />)
  fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
  const [{ html, displayName }] = print.mock.calls[0]!
  expect(displayName).toBe('报告.docx')
  expect(html).toContain(view.pages)
  expect(html).toContain('.docx{color:red}\\3c /style>\\3c script>')
  expect(html).toContain('break-after:page')
  expect(html).not.toContain('Content-Security-Policy')
})
