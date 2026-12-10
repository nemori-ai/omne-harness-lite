// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FilePreview } from '../src/view/preview/file-preview.tsx'
import { readingCopy } from '../src/model/preview-document.ts'
import { mountReadingCopy } from '../src/view/preview/reading-copy.ts'
import { fakeMedia, TENANT } from './fixtures/fake-media.ts'

afterEach(cleanup)
const encode = (value: string) => new TextEncoder().encode(value)

describe('会话文件阅读副本', () => {
  it('正文保留标题、表格、引文与脚注，移除文档可执行内容和网络资源', () => {
    const copy = readingCopy(
      encode(
        '<h1 id="result">结论</h1><table><tr><td>20 分钟</td></tr></table><a href="https://example.org/paper">来源</a><img src="https://example.org/chart" alt="图 1"><form><input></form><script>example()</script>',
      ),
      'text/html',
    )
    expect(copy.querySelector('h1')?.dataset['reportAnchor']).toBe('result')
    expect(copy.querySelector('td')?.textContent).toBe('20 分钟')
    expect(copy.querySelector('a')?.getAttribute('href')).toBe('https://example.org/paper')
    expect(copy.textContent).toContain('图 1')
    expect(copy.querySelector('img, form, input, script')).toBeNull()
  })
  it('Markdown 里到别的文件的相对链接留着，点了交给会话按名字找；外链只许 http 与 https', () => {
    const copy = readingCopy(
      encode(
        '[报告](季度复盘.docx) [子目录](out/图.png) [本机](file:///etc/passwd) [他站](//evil.example/x) [脚本](javascript:alert(1)) [原文](https://example.org/a)',
      ),
      'text/markdown',
    )
    expect([...copy.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual([
      encodeURI('季度复盘.docx'),
      encodeURI('out/图.png'),
      null,
      null,
      null,
      'https://example.org/a',
    ])
    const article = document.createElement('article')
    const openWeb = vi.fn()
    mountReadingCopy(article, copy, openWeb)
    for (const link of article.querySelectorAll('a')) fireEvent.click(link)
    expect(openWeb.mock.calls).toEqual([
      [encodeURI('季度复盘.docx')],
      [encodeURI('out/图.png')],
      ['https://example.org/a'],
    ])
  })
  it('HTML 的 <title> 不进正文', () => {
    const copy = readingCopy(
      encode('<html><head><title>页面</title></head><body><h1>发布说明</h1></body></html>'),
      'text/html',
    )
    expect(copy.textContent?.trim()).toBe('发布说明')
  })
  it('不能预览的格式点名「取回」', () => {
    const service = fakeMedia()
    render(
      <FilePreview
        client={service.client}
        tenant={TENANT}
        medium={{
          mediaType: 'application/octet-stream',
          storage: 'memory',
          key: 'b',
          digest: 'd',
          bytes: '1',
        }}
        name="数据.bin"
      />,
    )
    expect(screen.getByRole('status').textContent).toContain('「取回」')
  })
  it('从所选版本读取 Markdown，来源链接送到当前会话，打印只收到所见正文', async () => {
    const service = fakeMedia(256)
    const bytes = encode('# Findings\n\n[原文](https://example.org/report)\n\n20 minutes.')
    const medium = {
      mediaType: 'text/markdown',
      storage: 'memory',
      key: 'v1',
      digest: 'sha256:v1',
      bytes: String(bytes.length),
    }
    service.stored.set(medium.key, { mediaType: medium.mediaType, bytes })
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    const openWeb = vi.fn()
    render(
      <FilePreview
        client={service.client}
        tenant={TENANT}
        medium={medium}
        name="report.md"
        openWeb={openWeb}
        print={print}
      />,
    )
    await screen.findByRole('heading', { name: 'Findings' })
    fireEvent.click(screen.getByRole('link', { name: '原文' }))
    expect(openWeb).toHaveBeenCalledWith('https://example.org/report')
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(print).toHaveBeenCalledWith({
        displayName: 'report.md',
        html: expect.stringContaining('20 minutes.'),
      }),
    )
    expect(screen.queryByText('PDF 已保存')).toBeNull()
  })
  it('Markdown 画成回复里的样子：网络图与内嵌图都画，相对链接交给会话，别的协议点了不动；打印的那份不带界面上的钮', async () => {
    const service = fakeMedia(512)
    const bytes = encode(
      [
        '# 报告',
        '![网图](https://example.org/a.png)',
        '![内嵌](data:image/png;base64,iVBORw0KGgo=)',
        '[另一份](notes/other.md) [来信](mailto:a@example.org)',
        '```ts\nconst a = 1\n```',
      ].join('\n\n'),
    )
    const medium = {
      mediaType: 'text/markdown',
      storage: 'memory',
      key: 'v2',
      digest: 'sha256:v2',
      bytes: String(bytes.length),
    }
    service.stored.set(medium.key, { mediaType: medium.mediaType, bytes })
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    const openWeb = vi.fn()
    render(
      <FilePreview
        client={service.client}
        tenant={TENANT}
        medium={medium}
        name="report.md"
        openWeb={openWeb}
        print={print}
      />,
    )
    await screen.findByRole('heading', { name: '报告' })
    const article = screen.getByRole('article', { name: 'report.md' })
    expect(article.querySelector('.omne-prose')).not.toBeNull()
    expect([...article.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual([
      'https://example.org/a.png',
      'data:image/png;base64,iVBORw0KGgo=',
    ])
    fireEvent.click(screen.getByRole('link', { name: '另一份' }))
    fireEvent.click(screen.getByRole('link', { name: '来信' }))
    expect(openWeb.mock.calls).toEqual([['notes/other.md']])
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() => expect(print).toHaveBeenCalled())
    const [printed] = print.mock.calls[0] as [{ html: string }]
    const { html } = printed
    expect(html).toContain('const a = 1')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('https://example.org/a.png')
  })
  it('旧引用失效时显示原因', async () => {
    const service = fakeMedia()
    render(
      <FilePreview
        client={service.client}
        tenant={TENANT}
        medium={{
          mediaType: 'text/plain',
          storage: 'memory',
          key: 'gone',
          digest: 'd',
          bytes: '0',
        }}
        name="report.txt"
      />,
    )
    expect(await screen.findByText('这份内容不在了')).toBeDefined()
  })
})
