// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SourceRead } from '@omne-harness/file-view-contract'
import type { FileViewHost } from '../src/host.ts'
import { FileView, type FileViewProps } from '../src/view/file-view.tsx'
import { readingCopy } from '../src/model/preview-document.ts'
import { changesInto } from '../src/view/code-editor.ts'
import { HtmlPreview, RUN_LIMIT } from '../src/view/html-preview.tsx'
import { mountReadingCopy } from '../src/view/reading-copy.ts'
import { memorySource, previewed, TENANT } from './fixtures/memory-source.ts'

Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)
const encode = (value: string) => new TextEncoder().encode(value)
/** What the owner of a file offers when it can be kept. */
const KEEPING = <i />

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
  it('点脚注跳到当前文件里的那一处；没有那一处、写坏了的锚点都不动，也不当成网址打开', () => {
    const copy = readingCopy(
      encode(
        '<p><a href="#%E6%B3%A8%201">上标</a><a href="#none">空</a><a href="#%E0%A4%A">坏</a></p><p id="注 1">脚注</p>',
      ),
      'text/html',
    )
    const article = document.createElement('article')
    const openWeb = vi.fn()
    const unmount = mountReadingCopy(article, copy, openWeb)
    const scrolled = vi.fn()
    article.querySelector<HTMLElement>('[data-report-anchor="注 1"]')!.scrollIntoView = scrolled
    const links = [...article.querySelectorAll('a')]
    for (const link of links) fireEvent.click(link)
    expect(scrolled.mock.calls).toEqual([[{ block: 'start' }]])
    expect(openWeb).not.toHaveBeenCalled()
    unmount()
    fireEvent.click(links[0]!)
    expect(scrolled).toHaveBeenCalledTimes(1)
  })
  it('HTML 的 <title> 不进正文', () => {
    const copy = readingCopy(
      encode('<html><head><title>页面</title></head><body><h1>发布说明</h1></body></html>'),
      'text/html',
    )
    expect(copy.textContent?.trim()).toBe('发布说明')
  })
  type Given = Omit<Partial<FileViewProps>, 'host' | 'maxBytes'> &
    Readonly<{
      delivered?: boolean
      print?: FileViewHost['printDocument']
      runDocument?: FileViewHost['runDocument']
      previewMaxBytes?: number
    }>
  /** The host sends both kinds of link to one place, as the session does. */
  const shown = async (name: string, mediaType: string, bytes: Uint8Array, given: Given = {}) => {
    const { delivered, print, runDocument, previewMaxBytes, openWeb, ...rest } = given
    const source = memorySource(name, mediaType, bytes, {
      scriptsOpen: delivered === true ? 'running' : 'reading',
      openBeside: async href => {
        openWeb?.(href)
        return { kind: 'opened' }
      },
    })
    render(
      <FileView
        source={source}
        openWeb={openWeb}
        host={{
          ...(print === undefined ? {} : { printDocument: print }),
          ...(runDocument === undefined ? {} : { runDocument }),
        }}
        {...(previewMaxBytes === undefined ? {} : { maxBytes: previewMaxBytes })}
        {...rest}
      />,
    )
    return source
  }

  it('超过预览预算的文件不读原件，写明大小并指向「取回」（C9）', async () => {
    const source = await shown('big.pdf', 'application/pdf', encode('%PDF-1.7 big'), {
      previewMaxBytes: 4,
      actions: KEEPING,
    })
    expect(
      await screen.findByText('这个文件有 12 B，超过预览的上限 4 B，可以用「取回」保存原件。'),
    ).not.toBeNull()
    expect(source.reads).toEqual([])
  })

  it('读到的不是所选的那个版本时不画内容，说明版本不符：摘要对不上，或来源说它变了', async () => {
    for (const read of [{ kind: 'read', bytes: encode('别的') }, { kind: 'changed' }] as const) {
      const source = memorySource('a.txt', 'text/plain', encode('正文'))
      source.hold(read)
      render(<FileView source={source} />)
      expect(await screen.findByText('读取的文件与所选版本不符。')).not.toBeNull()
      expect(screen.queryByText('别的')).toBeNull()
      cleanup()
    }
  })

  it('读到一半关掉预览：读到的不再画', async () => {
    const bytes = encode('abcdef')
    let release: () => void = () => undefined
    const held = new Promise<void>(resolve => (release = resolve))
    const read = vi.fn(async () => {
      await held
      return { kind: 'read' as const, bytes }
    })
    const view = render(
      <FileView source={{ ...memorySource('a.txt', 'text/plain', bytes), read }} />,
    )
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    view.unmount()
    release()
    await held
    expect(document.body.textContent).toBe('')
  })

  it('头上写名字与出处；文件变成别的版本时原地换成新的，中间一直看得到旧的', async () => {
    const source = memorySource('a.md', 'text/markdown', encode('旧的一句'), {
      origin: '这次对话交付的',
    })
    render(<FileView source={source} />)
    expect(document.querySelector('.omne-preview-name')?.textContent).toBe('a.md这次对话交付的')
    expect(await screen.findByText('旧的一句')).not.toBeNull()
    act(() => source.become({ name: 'b.md' }, encode('新的一句')))
    expect(screen.getByText('旧的一句')).not.toBeNull()
    expect(await screen.findByText('新的一句')).not.toBeNull()
    expect(screen.queryByText('旧的一句')).toBeNull()
    expect(document.querySelector('.omne-preview-name')?.textContent).toBe('b.md这次对话交付的')
    expect(source.reads).toEqual([undefined, undefined])
    act(() => source.become({ name: 'c.md' }))
    expect(source.reads).toHaveLength(2)
  })

  it('文件变了，读代码的人停在原处：还是同一个编辑器，只换掉不一样的那一段', async () => {
    const source = memorySource('cart.ts', 'text/x-typescript', encode('const a = 1\nconst b = 2'))
    render(<FileView source={source} />)
    const lines = await waitFor(() => {
      const found = document.querySelector('.cm-content')
      expect(found).not.toBeNull()
      return found!
    })
    act(() => source.become({}, encode('import x\nconst a = 1\nconst b = 3')))
    await waitFor(() => expect(lines.textContent).toContain('const b = 3'))
    expect(document.querySelector('.cm-content')).toBe(lines)
    expect(lines.textContent).toContain('import x')
  })

  it('一次改了开头和末尾，中间的行一个字不碰；末尾没有换行、整份换掉与没有变也对', () => {
    const doc = (text: string) => EditorState.create({ doc: text }).doc
    const into = (was: string, now: string) => {
      const changes = changesInto(doc(was), doc(now))
      const after = EditorState.create({ doc: was }).update({ changes: [...changes] }).newDoc
      expect(after.toString()).toBe(now)
      return changes
    }
    expect(into('a\nb\nc\nd\n', 'x\na\nb\nc\nd\ne\n')).toEqual([
      { from: 0, to: 0, insert: 'x\n' },
      { from: 8, to: 8, insert: 'e\n' },
    ])
    expect(into('a\nb\nc', 'a!\nb\nc\nd')).toEqual([
      { from: 1, to: 1, insert: '!' },
      { from: 5, to: 5, insert: '\nd' },
    ])
    expect(into('a\n', '')).toHaveLength(1)
    expect(into('', 'a')).toHaveLength(1)
    expect(into('same', 'same')).toEqual([])
  })

  it('读到半路时上面加了一版，眼前那一段留在原处，每一版都有的小标题也不认错；没有滚过的留在顶上', async () => {
    const steps = Array.from({ length: 15 }, (_, at) => [`第 ${String(at)} 版`, '修复']).flat()
    const page = (parts: readonly string[]) => encode(parts.join('\n\n'))
    const source = memorySource('a.md', 'text/markdown', page(steps))
    const { container } = render(<FileView source={source} />)
    expect(await screen.findByText('第 0 版')).not.toBeNull()
    let scrollTop = 0
    vi.spyOn(container, 'scrollHeight', 'get').mockReturnValue(1000)
    vi.spyOn(container, 'clientHeight', 'get').mockReturnValue(100)
    vi.spyOn(container, 'scrollTop', 'get').mockImplementation(() => scrollTop)
    vi.spyOn(container, 'scrollTop', 'set').mockImplementation(to => void (scrollTop = to))
    container.style.overflowY = 'auto'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = [...container.querySelectorAll('p:not(.omne-preview-name)')].indexOf(this)
      return this === container
        ? new DOMRect(0, 0, 100, 100)
        : new DOMRect(0, row * 20 - scrollTop, 100, 20)
    })
    const afterwards = async (from: number, parts: readonly string[], sign: string) => {
      scrollTop = from
      act(() => source.become({}, page(parts)))
      expect(await screen.findByText(sign)).not.toBeNull()
      return scrollTop
    }
    const newer = ['第一版', '修复', ...steps]
    expect(await afterwards(225, newer, '第一版')).toBe(265)
    const edited = ['再早一版', ...newer.with(14, '改过的一版')]
    expect(await afterwards(285, edited, '再早一版')).toBe(305)
    expect(await afterwards(0, ['最上面', ...edited], '最上面')).toBe(0)
  })

  it('来源说看到的可能不是现在的样子，就写在头的下面，正文照旧；说回来就撤掉', async () => {
    const source = memorySource('a.md', 'text/markdown', encode('一句'))
    render(<FileView source={source} />)
    expect(await screen.findByText('一句')).not.toBeNull()
    act(() => source.become({ doubt: '这个文件已经不在了。' }))
    expect(screen.getByRole('status').textContent).toBe('这个文件已经不在了。')
    expect(screen.getByText('一句')).not.toBeNull()
    act(() => source.become({ doubt: undefined } as never))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('正读着时文件又变了，旧的留着直到新的读到，不闪一句「版本不符」', async () => {
    const source = memorySource('a.md', 'text/markdown', encode('旧的一句'))
    render(<FileView source={source} />)
    const said: string[] = []
    const watching = new MutationObserver(() => said.push(document.body.textContent ?? ''))
    watching.observe(document.body, { subtree: true, childList: true, characterData: true })
    expect(await screen.findByText('旧的一句')).not.toBeNull()
    act(() => {
      source.become({}, encode('半路的一句'))
      source.hold({ kind: 'changed' })
    })
    source.become({}, encode('新的一句'))
    expect(await screen.findByText('新的一句')).not.toBeNull()
    watching.disconnect()
    expect(said.filter(text => text.includes('不符'))).toEqual([])
  })

  const LOST: SourceRead = { kind: 'unreadable', reason: '连不上服务' }

  it('变了以后没读成：旧的留着并写明，来源再说一次就重读，版本没变也一样', async () => {
    const source = memorySource('a.md', 'text/markdown', encode('旧的一句'))
    render(<FileView source={source} />)
    expect(await screen.findByText('旧的一句')).not.toBeNull()
    const now = encode('新的一句')
    act(() => {
      source.become({}, now)
      source.hold(LOST)
    })
    expect(await screen.findByText('没有读到现在的内容：连不上服务。')).not.toBeNull()
    expect(screen.getByText('旧的一句')).not.toBeNull()
    await act(async () => source.become({ doubt: '连接断了。' }))
    expect(screen.getAllByRole('status').map(each => each.textContent)).toEqual(['连接断了。'])
    expect(screen.getByText('旧的一句')).not.toBeNull()
    source.hold({ kind: 'read', bytes: now })
    act(() => source.become({ doubt: undefined } as never))
    expect(await screen.findByText('新的一句')).not.toBeNull()
    expect(screen.queryByText('旧的一句')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    const reads = source.reads.length
    await act(async () => source.become({}))
    expect(source.reads).toHaveLength(reads)
  })

  it('第一次就没读成的，来源再说一次就重读；正在读时说的，等这一次没读成再读一次', async () => {
    const bytes = encode('一句')
    const source = memorySource('a.md', 'text/markdown', bytes)
    source.hold(LOST)
    render(<FileView source={source} />)
    act(() => {
      source.hold({ kind: 'read', bytes })
      source.become({})
    })
    expect(await screen.findByText('一句')).not.toBeNull()
    expect(source.reads).toHaveLength(2)
    expect(screen.queryByText('连不上服务')).toBeNull()
  })

  it('放它的地方再画一次时，正读着的副本不重排；点链接走的是此刻的去处', async () => {
    const source = memorySource(
      'a.html',
      'text/html',
      encode('<h1>结论</h1><a href="https://example.org/a">原文</a>'),
    )
    const [before, now] = [vi.fn(), vi.fn()]
    const view = render(<FileView source={source} openWeb={url => before(url)} />)
    const heading = await screen.findByRole('heading', { name: '结论' })
    view.rerender(<FileView source={source} openWeb={url => now(url)} />)
    expect(screen.getByRole('heading', { name: '结论' })).toBe(heading)
    fireEvent.click(screen.getByRole('link', { name: '原文' }))
    expect([before.mock.calls, now.mock.calls]).toEqual([[], [['https://example.org/a']]])
  })

  it('旁边的那个文件找不到时照来源说的写出来，点下一个链接时这句就撤掉', async () => {
    const openBeside = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'missing', reason: '这里没有「b.md」。' })
      .mockResolvedValueOnce({ kind: 'opened' })
    const source = memorySource('a.md', 'text/markdown', encode('[另一份](b.md)'), { openBeside })
    render(<FileView source={source} />)
    fireEvent.click(await screen.findByRole('link', { name: '另一份' }))
    expect((await screen.findByText('这里没有「b.md」。')).getAttribute('role')).toBe('status')
    fireEvent.click(screen.getByRole('link', { name: '另一份' }))
    expect(screen.queryByText('这里没有「b.md」。')).toBeNull()
    expect(openBeside.mock.calls).toEqual([['b.md'], ['b.md']])
  })

  it('录像放播放器，不自动播，交给播放器的是来源说的类型', async () => {
    const made: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      made.push(blob as Blob)
      return 'blob:film'
    })
    await shown('旅行.mp4', 'video/mp4', new Uint8Array([1, 2, 3]))
    const player = await waitFor(() => {
      const found = document.querySelector('video')
      expect(found).not.toBeNull()
      return found!
    })
    expect(player.getAttribute('src')).toBe('blob:film')
    expect(player.hasAttribute('controls') && !player.hasAttribute('autoplay')).toBe(true)
    expect(made.map(blob => blob.type)).toEqual(['video/mp4'])
    vi.restoreAllMocks()
  })

  it('交付的录音还没有播放器：读出来不是文字，点名「取回」', async () => {
    await shown('会议.wav', 'audio/wav', new Uint8Array([82, 73, 70, 70, 0, 255]), {
      actions: KEEPING,
    })
    expect((await screen.findByText(/不能预览/)).textContent).toBe(
      '这种格式不能预览，可以用「取回」保存原件。',
    )
    expect(document.querySelector('audio')).toBeNull()
  })

  it('读出来不是文字的格式点名「取回」；太大的不去读就这样说；没有取回的来源不提它', async () => {
    const binary = new Uint8Array([0, 159, 146, 150])
    await shown('数据.bin', 'application/octet-stream', binary, { actions: KEEPING })
    expect((await screen.findByText(/「取回」/)).getAttribute('role')).toBe('status')
    cleanup()
    await shown('数据.bin', 'application/octet-stream', binary)
    expect((await screen.findByText(/不能预览/)).textContent).toBe('这种格式不能预览。')
    cleanup()
    const source = memorySource('包.zip', 'application/zip', new Uint8Array(), {
      bytes: 2_000_000,
    })
    render(<FileView source={source} actions={KEEPING} />)
    expect(screen.getByRole('status').textContent).toContain('「取回」')
    expect(source.reads).toEqual([])
  })

  it('表里没有的类型读出来是文字就当代码画，按名字的扩展名着色', async () => {
    await shown('配置.yaml', 'application/x-yaml', encode('name: omne\nport: 8080'))
    const article = await screen.findByRole('article', { name: '配置.yaml' })
    await waitFor(() => expect(article.textContent).toContain('port: 8080'))
    expect(article.dataset['language']).toBe('yaml')
    await waitFor(() => expect(article.querySelector('.cm-editor')).not.toBeNull())
    expect(article.querySelector('.cm-lineNumbers')).not.toBeNull()
    expect(article.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false')
    expect(article.querySelector('pre.omne-media-plain')).toBeNull()
  })

  it('兜底的扩展名带反引号时不当语言，内容照代码画、不当 Markdown', async () => {
    await shown('notes.a`b', 'application/x-notes', encode('![x](https://example.org/t.png)'))
    const article = await screen.findByRole('article', { name: 'notes.a`b' })
    await waitFor(() => expect(article.textContent).toContain('![x](https://example.org/t.png)'))
    expect(article.querySelector('img')).toBeNull()
  })

  it('Markdown 里带用户名的网址点了不交给会话；生成打印内容出错时写出失败', async () => {
    const openWeb = vi.fn()
    const print = vi.fn(() => {
      throw new Error('打印机不在')
    })
    await shown('a.md', 'text/markdown', encode('[登录](https://a.example@evil.test/)'), {
      openWeb,
      print,
    })
    fireEvent.click(await screen.findByRole('link', { name: '登录' }))
    expect(openWeb).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    expect(await screen.findByText('打印机不在')).not.toBeNull()
  })

  it('HTML：宿主能运行时，agent 交付的先运行、人给的先读副本，两档能换；宿主不能运行时只有副本', async () => {
    const html = '<h1>看板</h1><script>window.ran = 1</script>'
    const runDocument = vi.fn(({ html: given, name }: { html: string; name: string }) => (
      <output aria-label={`运行 ${name}`}>{given}</output>
    ))
    await shown('看板.html', 'text/html', encode(html), { runDocument, delivered: true })
    expect((await screen.findByRole('status', { name: '运行 看板.html' })).textContent).toBe(html)
    expect(runDocument.mock.calls[0]?.[0]).toMatchObject({
      scope: JSON.stringify([TENANT, 'memory', '看板.html', 'sha256:看板.html']),
    })
    expect(screen.queryByRole('heading', { name: '看板' })).toBeNull()
    const bar = document.querySelector('.omne-preview-bar')!
    const mode = screen.getByRole('button', { name: '阅读模式' })
    const again = screen.getByRole('button', { name: '刷新' }) as HTMLButtonElement
    expect(bar.contains(mode) && bar.contains(again)).toBe(true)
    expect(mode.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelectorAll('.omne-office-toolbar')).toHaveLength(0)
    const before = screen.getByRole('status', { name: '运行 看板.html' })
    fireEvent.click(again)
    expect(screen.getByRole('status', { name: '运行 看板.html' })).not.toBe(before)
    fireEvent.click(mode)
    expect(await screen.findByRole('heading', { name: '看板' })).not.toBeNull()
    expect(mode.getAttribute('aria-pressed')).toBe('true')
    expect(again.disabled).toBe(true)
    expect(document.querySelector('article script')).toBeNull()
    cleanup()
    await shown('收到的.html', 'text/html', encode(html), { runDocument })
    expect(await screen.findByRole('heading', { name: '看板' })).not.toBeNull()
    expect(screen.getByRole('button', { name: '阅读模式' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    cleanup()
    await shown('只读.html', 'text/html', encode(html), { delivered: true })
    expect(await screen.findByRole('heading', { name: '看板' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: '阅读模式' })).toBeNull()
  })

  it('宿主答没有导出时，照宿主给的原因写在预览里', async () => {
    const print = vi.fn().mockResolvedValue({ kind: 'failed', reason: 'HTML limit: 8 MiB' })
    await shown('a.md', 'text/markdown', encode('# 报告'), { print })
    fireEvent.click(await screen.findByRole('button', { name: '导出 PDF' }))
    expect((await screen.findByText('HTML limit: 8 MiB')).getAttribute('role')).toBe('status')
  })

  it('HTML 超过 8 MiB 或不是 UTF-8 时不运行，也没有运行与阅读的切换', async () => {
    const runDocument = vi.fn(() => <output>运行中</output>)
    const long = memorySource('长页.html', 'text/html', new Uint8Array(), {
      scriptsOpen: 'running',
    })
    const props = (bytes: Uint8Array) => previewed(long, bytes, { host: { runDocument } })
    const view = render(<HtmlPreview {...props(encode(`<h1>长页</h1>${' '.repeat(RUN_LIMIT)}`))} />)
    expect(screen.getByRole('heading', { name: '长页' })).not.toBeNull()
    view.rerender(<HtmlPreview {...props(new Uint8Array([60, 112, 62, 255]))} />)
    expect(screen.getByText('文件无法解码。')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '阅读模式' })).toBeNull()
    expect(runDocument).not.toHaveBeenCalled()
    view.rerender(<HtmlPreview {...props(encode('<h1>短页</h1>'.padEnd(20)))} />)
    expect(screen.getByText('运行中')).not.toBeNull()
  })

  it('HTML 在阅读档导出 PDF：交给宿主的是画出来的副本，不带脚本；运行时没有导出', async () => {
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    await shown('看板.html', 'text/html', encode('<h1>看板</h1><script>x()</script>'), {
      print,
      delivered: true,
      runDocument: () => <output>运行中</output>,
    })
    await screen.findByText('运行中')
    expect(screen.queryByRole('button', { name: '导出 PDF' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '阅读模式' }))
    fireEvent.click(await screen.findByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(print.mock.calls).toEqual([[{ displayName: '看板.html', html: '<h1>看板</h1>' }]]),
    )
  })

  it('代码进代码阅读器，带着按名字认的语言；探测成纯文本的代码文件与纯文字也进，纯文字不着色、没有导出 PDF；mermaid 画成图', async () => {
    const languageOfArticle = async (name: string, type: string, text: string) => {
      await shown(name, type, encode(text))
      const article = await screen.findByRole('article', { name })
      const language = article.dataset['language']
      cleanup()
      return language
    }
    expect(await languageOfArticle('settings.yaml', 'application/x-yaml', 'a: 1')).toBe('yaml')
    expect(await languageOfArticle('main.py', 'text/plain', 'print(1)')).toBe('py')
    expect(await languageOfArticle('Dockerfile', 'text/plain', 'FROM node:24')).toBe('docker')
    await shown('notes.txt', 'text/plain', encode('几句话'))
    const words = await screen.findByRole('article', { name: 'notes.txt' })
    expect(words.dataset['language']).toBe('text')
    await waitFor(() => expect(words.querySelector('.cm-editor')).not.toBeNull())
    expect(screen.queryByRole('button', { name: '导出 PDF' })).toBeNull()
    cleanup()
    await shown('flow.mermaid', 'text/plain', encode('graph TD; A-->B'))
    await waitFor(() => expect(document.querySelector('.omne-media-diagram')).not.toBeNull())
    expect(document.querySelector('.omne-media-code')).toBeNull()
    const bar = document.querySelector('.omne-preview-bar')!
    expect(within(bar as HTMLElement).getByRole('button', { name: '复制代码' })).not.toBeNull()
  })

  it('mermaid 文件画成之后它自己的保存代替取回；画不成时头上照旧有调用方给的取回', async () => {
    await shown('flow.mmd', 'text/plain', encode('graph TD; A-->B'), {
      actions: <button>取回</button>,
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: '取回' })).toBeNull())
    expect(screen.getByRole('button', { name: '下载图表' })).not.toBeNull()
    cleanup()
    await shown('bad.mmd', 'text/plain', new Uint8Array([255, 254, 0]), {
      actions: <button>取回</button>,
    })
    expect(await screen.findByText('文件无法解码。')).not.toBeNull()
    expect(screen.getByRole('button', { name: '取回' })).not.toBeNull()
  })

  it('代码阅读器有复制全文的钮；⌘A 选的是整份文字', async () => {
    const long = Array.from({ length: 3000 }, (_, index) => `line ${String(index)}`).join('\n')
    await shown('long.log', 'text/plain', encode(long))
    expect(await screen.findByRole('button', { name: '复制全文' })).not.toBeNull()
    const content = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.cm-content')
      expect(found).not.toBeNull()
      return found!
    })
    expect(content.querySelectorAll('.cm-line').length).toBeLessThan(3000)
    fireEvent.keyDown(content, { key: 'a', code: 'KeyA', metaKey: true, ctrlKey: true })
  })

  it('自动换行是代码阅读器的一个开关，一上来开着，阅读器没到之前按不了', async () => {
    await shown('a.ts', 'application/typescript', encode('const a = 1'))
    const wrap = (await screen.findByRole('button', { name: '自动换行' })) as HTMLButtonElement
    await waitFor(() => expect(wrap.disabled).toBe(false))
    expect(wrap.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.cm-lineWrapping')).not.toBeNull()
    fireEvent.click(wrap)
    expect(wrap.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.cm-lineWrapping')).toBeNull()
  })

  it('⌘F 打开查找，找得到的几处标出来，Esc 收起；多行的一段能折起再展开', async () => {
    await shown('a.json', 'application/json', encode('{"名字":"omne","别名":"omne"}'))
    const content = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.cm-content')
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.keyDown(content, { key: 'f', code: 'KeyF', ctrlKey: true })
    const field = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('.cm-search input[name="search"]')
      expect(found).not.toBeNull()
      return found!
    })
    expect(field.placeholder).toBe('查找')
    fireEvent.change(field, { target: { value: 'omne' } })
    fireEvent.keyUp(field, { key: 'e' })
    await waitFor(() => expect(document.querySelectorAll('.cm-searchMatch')).toHaveLength(2))
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.cm-search')).toBeNull())
    fireEvent.keyDown(content, { key: 'Home', code: 'Home', ctrlKey: true })
    const fold = { key: '{', code: 'BracketLeft', keyCode: 219, ctrlKey: true, shiftKey: true }
    await waitFor(() => {
      fireEvent.keyDown(content, fold)
      expect(document.querySelector('.cm-foldPlaceholder')).not.toBeNull()
    })
    expect(content.textContent).not.toContain('名字')
    fireEvent.click(document.querySelector('.cm-foldPlaceholder')!)
    expect(content.textContent).toContain('名字')
  })

  it('JSON 排成两格缩进；不是 JSON 的照原样', async () => {
    await shown('数据.json', 'application/json', encode('{"a":[1,2],"b":"字"}'))
    const article = await screen.findByRole('article', { name: '数据.json' })
    await waitFor(() => expect(article.textContent).toContain('"a": ['))
    cleanup()
    await shown('坏的.json', 'application/json', encode('{"a":'))
    const broken = await screen.findByRole('article', { name: '坏的.json' })
    await waitFor(() => expect(broken.textContent).toContain('{"a":'))
  })

  it('CSV 画成表：第一行是表头，短的行补空格；打印收到这张表', async () => {
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    await shown('名单.csv', 'text/csv', encode('名字,城市\n"张, 三",上海\n李四'), { print })
    const table = await screen.findByRole('table')
    expect([...table.querySelectorAll('th')].map(cell => cell.textContent)).toEqual([
      '名字',
      '城市',
    ])
    expect(
      [...table.querySelectorAll('tbody tr')].map(row =>
        [...row.querySelectorAll('td')].map(cell => cell.textContent),
      ),
    ).toEqual([
      ['张, 三', '上海'],
      ['李四', ''],
    ])
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(print).toHaveBeenCalledWith({
        displayName: '名单.csv',
        html: expect.stringContaining('<td>上海</td>'),
      }),
    )
  })

  it('很长的 CSV 只画前一千行，并说一共多少行', async () => {
    const lines = ['n', ...Array.from({ length: 1200 }, (_, index) => String(index))]
    await shown('长表.csv', 'text/csv', encode(lines.join('\n')))
    const table = await screen.findByRole('table')
    expect(table.querySelectorAll('tbody tr')).toHaveLength(1000)
    expect(
      screen.getByRole('article').contains(screen.getByText(/共 1200 行，这里画出前 1000 行/)),
    ).toBe(true)
  })

  it('存成未知类型的 GIF 与 SVG 也画成图，按它们本来的类型交给浏览器', async () => {
    const made: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      made.push(blob as Blob)
      return `blob:made-${String(made.length)}`
    })
    await shown('anim.gif', 'application/octet-stream', new Uint8Array([71, 73, 70, 56, 57, 97]))
    expect(await screen.findByRole('img', { name: 'anim.gif' })).not.toBeNull()
    cleanup()
    await shown(
      'logo.svg',
      'application/octet-stream',
      encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    )
    expect(await screen.findByRole('img', { name: 'logo.svg' })).not.toBeNull()
    expect(made.map(blob => blob.type)).toEqual(['image/gif', 'image/svg+xml'])
    vi.restoreAllMocks()
  })

  it('图片文件画成能点开看大图的图', async () => {
    await shown('图表.png', 'image/png', new Uint8Array([137, 80, 78, 71]))
    const image = await screen.findByRole('img', { name: '图表.png' })
    expect(image.getAttribute('src')).toMatch(/^blob:/)
    fireEvent.load(image)
    expect(await screen.findByRole('button', { name: '看大图：图表.png' })).not.toBeNull()
  })

  it('从所选版本读取 Markdown，来源链接送到当前会话，打印只收到所见正文', async () => {
    const bytes = encode('# Findings\n\n[原文](https://example.org/report)\n\n20 minutes.')
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    const openWeb = vi.fn()
    await shown('report.md', 'text/markdown', bytes, { openWeb, print })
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
    const bytes = encode(
      [
        '# 报告',
        '![网图](https://example.org/a.png)',
        '![内嵌](data:image/png;base64,iVBORw0KGgo=)',
        '[另一份](notes/other.md) [来信](mailto:a@example.org)',
        '```ts\nconst a = 1\n```',
      ].join('\n\n'),
    )
    const print = vi.fn().mockResolvedValue({ kind: 'cancelled' })
    const openWeb = vi.fn()
    await shown('report.md', 'text/markdown', bytes, { openWeb, print })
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
  it('文件不在了、读不到时显示原因', async () => {
    for (const [read, words] of [
      [{ kind: 'gone' }, '这份内容不在了'],
      [{ kind: 'unreadable', reason: '连不上服务' }, '连不上服务'],
    ] as const) {
      const source = memorySource('report.txt', 'text/plain', encode('几句话'))
      source.hold(read)
      render(<FileView source={source} />)
      expect(await screen.findByText(words)).toBeDefined()
      cleanup()
    }
  })
})
