// @vitest-environment happy-dom
import { serializeTable } from '@ai-markdown/core/components'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { pieceMark, PROSE_TRANSLATIONS, Prose } from '../src/index.ts'
import { codeFileName, saveFile } from '../src/prose/save-file.ts'
import { tableHtml, tableMarkdown } from '../src/prose/table.tsx'

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 50))
  })
}

async function renderProse(text: string, props: { unlinked?: boolean; ownWords?: boolean } = {}) {
  const view = render(<Prose text={text} {...props} />)
  await settle()
  return view
}

it('draws headings, lists, quotes and rules as their elements inside the prose root', async () => {
  const { container } = await renderProse(
    [
      '# 一级',
      '',
      '## 二级',
      '',
      '- 甲',
      '- 乙',
      '',
      '1. 一',
      '2. 二',
      '',
      '> 引文',
      '',
      '---',
    ].join('\n'),
  )
  const root = container.querySelector('.omne-prose')
  expect(root).not.toBeNull()
  expect(root?.querySelector('h1')?.textContent).toBe('一级')
  expect(root?.querySelector('h2')?.textContent).toBe('二级')
  expect([...(root?.querySelectorAll('ul > li') ?? [])].map(li => li.textContent)).toEqual([
    '甲',
    '乙',
  ])
  expect([...(root?.querySelectorAll('ol > li') ?? [])].map(li => li.textContent)).toEqual([
    '一',
    '二',
  ])
  expect(root?.querySelector('blockquote')?.textContent).toContain('引文')
  expect(root?.querySelector('hr')).not.toBeNull()
})

it('draws a table with its header and body cells', async () => {
  const { container } = await renderProse('| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |\n| 乙 | 2 |')
  expect([...container.querySelectorAll('th')].map(cell => cell.textContent)).toEqual([
    '名称',
    '值',
  ])
  expect([...container.querySelectorAll('td')].map(cell => cell.textContent)).toEqual([
    '甲',
    '1',
    '乙',
    '2',
  ])
})

it('a long table is drawn whole: its box sets no height to cut the rows at, so only the transcript scrolls it', async () => {
  const rows = Array.from({ length: 40 }, (_, index) => `| ${index + 1} | 做 |`).join('\n')
  const { container } = await renderProse(`| 项目 | 你的决定 |\n| --- | --- |\n${rows}`)
  const box = container.querySelector('.omne-table-scroll')
  expect(box).not.toBeNull()
  expect((box as HTMLElement | null)?.style.maxHeight).toBe('')
  expect(container.querySelector('table')?.parentElement).toBe(box)
  expect(container.querySelectorAll('td')).toHaveLength(80)
})

it('draws a fenced block as a code block carrying its language and its text', async () => {
  const { container } = await renderProse('```ts\nconst x = 1\n```')
  const block = container.querySelector('.omne-code')
  expect(block).not.toBeNull()
  expect(block?.getAttribute('data-language')).toBe('ts')
  expect(block?.textContent).toContain('const x = 1')
})

it('draws inline code, emphasis and strong text', async () => {
  const { container } = await renderProse('用 `npm test` 跑 **加粗** 与 *斜体*')
  expect(container.querySelector('code')?.textContent).toBe('npm test')
  expect(container.querySelector('strong')?.textContent).toBe('加粗')
  expect(container.querySelector('em')?.textContent).toBe('斜体')
})

it('opens a link in a new window with a safe rel', async () => {
  const { container } = await renderProse('见 [说明](https://example.com/doc)')
  const link = container.querySelector('a')
  expect(link?.getAttribute('href')).toBe('https://example.com/doc')
  expect(link?.getAttribute('target')).toBe('_blank')
  expect(link?.getAttribute('rel')).toBe('noreferrer noopener')
})

it('gives an omne:// address no in-app link of its own', async () => {
  const { container } = await renderProse('[会话](omne://conversation/abc)')
  expect(container.querySelector('a')).toBeNull()
  expect(container.textContent).toContain('会话')
})

it('reads its own links as plain words when drawn inside a link', async () => {
  const { container } = await renderProse('见 [说明](https://example.com/doc)', { unlinked: true })
  expect(container.querySelector('a')).toBeNull()
  expect(container.textContent).toContain('说明')
})

it('keeps every character of a text given in three streaming steps', async () => {
  const parts = ['## 标题\n\n第一段文字，', '含有 **加', '粗** 与 `代码`。\n\n- 条目一\n- 条目二']
  const { container, rerender } = render(<Prose text={parts[0]!} isAnimating />)
  await settle()
  rerender(<Prose text={parts[0]! + parts[1]!} isAnimating />)
  await settle()
  rerender(<Prose text={parts.join('')} isAnimating />)
  await settle()
  rerender(<Prose text={parts.join('')} />)
  await vi.waitFor(() => expect(container.textContent).toContain('条目二'), { timeout: 5000 })
  const text = container.textContent ?? ''
  for (const piece of ['标题', '第一段文字，', '含有', '加粗', '代码', '条目一', '条目二']) {
    expect(text).toContain(piece)
  }
  expect(container.querySelector('strong')?.textContent).toBe('加粗')
  expect(container.querySelectorAll('li').length).toBe(2)
})

it('shows the words the owner typed as they are unless they are Markdown shaped', async () => {
  const { container } = await renderProse('一行\n两行  留白', { ownWords: true })
  expect(container.querySelector('.omne-prose')).toBeNull()
  expect(container.querySelector('span.whitespace-pre-wrap')?.textContent).toBe('一行\n两行  留白')
  cleanup()
  const markdown = await renderProse('# 标题', { ownWords: true })
  expect(markdown.container.querySelector('h1')?.textContent).toBe('标题')
})

it('names its Markdown controls in Chinese unless the caller gives its own words', async () => {
  const { container, rerender } = await renderProse('```ts\nconst x = 1\n```')
  const labels = () =>
    [...container.querySelectorAll('.omne-code button')].map(
      button => button.getAttribute('title') ?? button.getAttribute('aria-label'),
    )
  expect(labels()).toContain(PROSE_TRANSLATIONS.copyCode)
  rerender(
    <Prose
      text={'```ts\nconst x = 1\n```'}
      translations={{ ...PROSE_TRANSLATIONS, copyCode: 'Copy code' }}
    />,
  )
  await settle()
  expect(labels()).toContain('Copy code')
})

it('lets the owning view handle a link, while unlinked content remains inert', async () => {
  const calls: string[] = []
  const { container, rerender } = render(
    <Prose
      text="[report](https://example.org/report)"
      onLink={href => {
        calls.push(href)
        return true
      }}
    />,
  )
  await settle()
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  container.querySelector('a')?.dispatchEvent(event)
  expect(calls).toEqual(['https://example.org/report'])
  expect(event.defaultPrevented).toBe(true)
  rerender(
    <Prose
      text="[report](https://example.org/report)"
      onLink={href => {
        calls.push('second:' + href)
        return false
      }}
    />,
  )
  await settle()
  const forwarded = new MouseEvent('click', { bubbles: true, cancelable: true })
  container.querySelector('a')?.dispatchEvent(forwarded)
  expect(calls.at(-1)).toBe('second:https://example.org/report')
  expect(forwarded.defaultPrevented).toBe(false)
  rerender(
    <Prose
      text="[report](https://example.org/report)"
      unlinked
      onLink={href => {
        calls.push(href)
        return true
      }}
    />,
  )
  await settle()
  expect(container.querySelector('a')).toBeNull()
  expect(calls).toHaveLength(2)
})

it('copies a code block with the shared copy button, which says so in its own place either way', async () => {
  const writeText = vi.fn(async (_text: string) => undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const { container } = await renderProse('```ts\nconst x = 1\n```')
  const copy = () =>
    within(container.querySelector<HTMLElement>('.omne-code')!).getByRole('button', {
      name: /复制/u,
    })
  await act(async () => {
    fireEvent.click(copy())
  })
  expect(writeText).toHaveBeenCalledWith('const x = 1\n')
  expect(copy().getAttribute('aria-label')).toBe(PROSE_TRANSLATIONS.copied)
  cleanup()
  writeText.mockRejectedValueOnce(new Error('Write permission denied.'))
  const refused = await renderProse('```ts\nconst y = 2\n```')
  const button = within(refused.container.querySelector<HTMLElement>('.omne-code')!).getByRole(
    'button',
    { name: PROSE_TRANSLATIONS.copyCode },
  )
  await act(async () => {
    fireEvent.click(button)
  })
  expect(button.getAttribute('aria-label')).toBe(PROSE_TRANSLATIONS.copyFailed)
})

it('draws math written with $, \\[ \\] and \\( \\), and leaves prices as words', async () => {
  const { container } = await renderProse(
    '公式 $E = mc^2$ 与 \\(a^2+b^2=c^2\\)，行内 \\[ x \\]。\n\n\\[\n\\frac{1}{3}\n\\]\n\n每月 $20，团队版 $45。',
  )
  expect(container.querySelectorAll('.katex')).toHaveLength(4)
  expect(container.querySelectorAll('.katex-display')).toHaveLength(1)
  expect(container.textContent).toContain('每月 $20，团队版 $45。')
})

it.each([
  ['javascript:', '[点](javascript:alert(1))'],
  ['mixed case', '[点](JaVaScRiPt:alert(1))'],
  ['an entity', '[点](&#106;avascript:alert(1))'],
  ['data:', '[点](data:text/html;base64,PHNjcmlwdD4=)'],
  ['vbscript:', '[点](vbscript:msgbox(1))'],
  ['file:', '[点](file:///etc/passwd)'],
  ['a reference', '[点][r]\n\n[r]: javascript:alert(1)'],
  ['raw HTML', '<a href="javascript:alert(1)">点</a>'],
])('draws a link to %s as its words, not as a link', async (_name, text) => {
  const { container } = await renderProse(text)
  expect(container.querySelector('a')).toBeNull()
  expect(container.textContent).toContain('点')
})

it('drops scripts, frames, handlers and inline styles written as HTML', async () => {
  const { container } = await renderProse(
    [
      '<script>window.hit = 1</script>正文',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="https://example.com/a.png" onerror="window.hit = 1">',
      '<div style="position:fixed;inset:0">盖住</div>',
    ].join('\n\n'),
  )
  expect(container.querySelector('script, iframe')).toBeNull()
  expect(container.innerHTML).not.toMatch(/onerror|position:\s*fixed/u)
  expect(container.textContent).toContain('正文')
})

it('fetches only pictures on the web, without a referrer; any other picture shows its words', async () => {
  const { container } = await renderProse(
    '![远程](https://example.com/a.png)\n\n![脚本](javascript:alert(1))\n\n![内嵌](data:image/png;base64,iVBORw0KGgo=)\n\n<img src="x" alt="相对">',
  )
  const images = [...container.querySelectorAll('img')]
  expect(images.map(image => image.getAttribute('src'))).toEqual(['https://example.com/a.png'])
  expect(images[0]?.getAttribute('referrerpolicy')).toBe('no-referrer')
  for (const words of ['脚本', '内嵌', '相对']) expect(container.textContent).toContain(words)
})

it('never shows an unfinished mark while words still arrive', async () => {
  const { container, rerender } = render(<Prose text="含有 **加" isAnimating />)
  await settle()
  expect(container.textContent).toContain('加')
  expect(container.textContent).not.toContain('**')
  rerender(<Prose text="见 [说明](https://exa" isAnimating />)
  await settle()
  expect(container.textContent).toContain('说明')
  expect(container.textContent).not.toMatch(/[[\]()]/u)
})

it('calls a fence without a language plain text, and downloads a block under its language', async () => {
  const saved: string[] = []
  const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download)
  })
  const { container } = await renderProse('```\n纯文字\n```\n\n```python\nprint(1)\n```')
  const [plain, python] = [...container.querySelectorAll<HTMLElement>('.omne-code')]
  expect(plain?.dataset['language']).toBe('text')
  expect(python?.dataset['language']).toBe('python')
  await act(async () => {
    fireEvent.click(within(python!).getByRole('button', { name: PROSE_TRANSLATIONS.downloadFile }))
  })
  expect(saved).toEqual(['code.py'])
  created.mockRestore()
  clicked.mockRestore()
})

it('offers to copy and download a plain table', async () => {
  const { container } = await renderProse('| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |')
  const actions = container.querySelector<HTMLElement>('.omne-table-actions')
  expect(actions).not.toBeNull()
  expect(within(actions!).getByRole('button', { name: PROSE_TRANSLATIONS.copyTable })).toBeTruthy()
  expect(
    within(actions!).getByRole('button', { name: PROSE_TRANSLATIONS.downloadTable }),
  ).toBeTruthy()
})

it('writes a table as Markdown with its pipes and line breaks kept inside the cells', () => {
  expect(
    tableMarkdown([
      ['名称', '值'],
      ['a|b', '一\n二'],
    ]),
  ).toBe('| 名称 | 值 |\n| --- | --- |\n| a\\|b | 一 二 |')
})

it('writes a table as HTML with its text escaped, so it pastes as a table', () => {
  expect(
    tableHtml([
      ['名称', '值'],
      ['<a>', 'x & "y"'],
    ]),
  ).toBe(
    '<table><thead><tr><th>名称</th><th>值</th></tr></thead>' +
      '<tbody><tr><td>&lt;a&gt;</td><td>x &amp; &quot;y&quot;</td></tr></tbody></table>',
  )
})

it('copies a table as both plain text and HTML where the clipboard takes both', async () => {
  const written: Record<string, string>[] = []
  class Item {
    constructor(readonly parts: Record<string, Blob>) {}
  }
  vi.stubGlobal('ClipboardItem', Item)
  const write = vi.fn(async (items: Item[]) => {
    for (const item of items)
      written.push(
        Object.fromEntries(
          await Promise.all(
            Object.entries(item.parts).map(async ([type, blob]) => [type, await blob.text()]),
          ),
        ),
      )
  })
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ write } as unknown as Clipboard)
  const { container } = await renderProse('| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |')
  const actions = container.querySelector<HTMLElement>('.omne-table-actions')!
  fireEvent.pointerDown(
    within(actions).getByRole('button', { name: PROSE_TRANSLATIONS.copyTable }),
    {
      button: 0,
      ctrlKey: false,
    },
  )
  await act(async () => {
    fireEvent.click(
      await within(document.body).findByRole('menuitem', {
        name: PROSE_TRANSLATIONS.copyTableAsTsv,
      }),
    )
  })
  await settle()
  expect(written).toEqual([
    {
      'text/plain': serializeTable(
        [
          ['名称', '值'],
          ['甲', '1'],
        ],
        '\t',
      ),
      'text/html': tableHtml([
        ['名称', '值'],
        ['甲', '1'],
      ]),
    },
  ])
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('leaves the table button unfocused after a menu closed by the pointer, and focused after one closed by a key', async () => {
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({
    writeText: async () => undefined,
  } as unknown as Clipboard)
  const { container } = await renderProse('| 名称 | 值 |\n| --- | --- |\n| 甲 | 1 |')
  const actions = container.querySelector<HTMLElement>('.omne-table-actions')!
  const button = () => within(actions).getAllByRole('button')[0]!
  const open = () => fireEvent.pointerDown(button(), { button: 0, ctrlKey: false })
  const item = () =>
    within(document.body).findByRole('menuitem', { name: PROSE_TRANSLATIONS.copyTableAsTsv })

  open()
  const picked = await item()
  await act(async () => {
    fireEvent.pointerDown(picked, { button: 0 })
    fireEvent.click(picked)
  })
  await settle()
  expect(within(document.body).queryByRole('menu')).toBeNull()
  expect(document.activeElement).not.toBe(button())

  open()
  const shown = await item()
  await act(async () => {
    fireEvent.keyDown(shown, { key: 'Escape' })
  })
  await settle()
  expect(within(document.body).queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(button())
  vi.restoreAllMocks()
})

it('starts a saved CSV with a byte order mark, so a spreadsheet reads its Chinese', async () => {
  let saved: Blob | undefined
  const created = vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
    saved = blob as Blob
    return 'blob:x'
  })
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  saveFile('名称,值', 'table.csv', 'text/csv')
  expect(await saved?.text()).toBe('\uFEFF名称,值')
  saveFile('# 标题', 'table.md', 'text/markdown')
  expect(await saved?.text()).toBe('# 标题')
  created.mockRestore()
  clicked.mockRestore()
})

it('names a saved code file by the language Shiki knows it as', () => {
  expect(
    [
      'typescript',
      'TS',
      'bash',
      'c#',
      'kotlin',
      'yml',
      'powershell',
      'dockerfile',
      'mermaid',
      'text',
      'foo',
      '',
    ].map(codeFileName),
  ).toEqual([
    'code.ts',
    'code.ts',
    'code.sh',
    'code.cs',
    'code.kt',
    'code.yml',
    'code.ps1',
    'Dockerfile',
    'code.mmd',
    'code.txt',
    'code.txt',
    'code.txt',
  ])
})

it('keeps an address within the page as it was written, for the owning view to read', async () => {
  const calls: string[] = []
  const { container } = render(
    <Prose
      text="[报告](#omne-file/sha256%3Aone/report.pdf)"
      onLink={href => {
        calls.push(href)
        return true
      }}
    />,
  )
  await settle()
  const link = container.querySelector('a')
  expect(link?.getAttribute('href')).toBe('#omne-file/sha256%3Aone/report.pdf')
  fireEvent.click(link!)
  expect(calls).toEqual(['#omne-file/sha256%3Aone/report.pdf'])
})

it('jumps between a footnote and its reference inside the reply, not in a new window', async () => {
  const { container } = await renderProse('正文[^1]\n\n[^1]: 注释')
  const reference = container.querySelector<HTMLAnchorElement>('sup a')
  const target = reference?.getAttribute('href')?.slice(1) ?? ''
  expect(reference?.hasAttribute('target')).toBe(false)
  expect(container.querySelector(`[id="${target}"]`)?.textContent).toContain('注释')
})

function scrolledTo(): string[] {
  const seen: string[] = []
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
    this: HTMLElement,
  ) {
    seen.push((this.textContent ?? '').trim())
  })
  return seen
}

it('jumps to a section of the reply from a contents link, written as a slug or as the title', async () => {
  const seen = scrolledTo()
  const calls: string[] = []
  const { container } = render(
    <Prose
      text={[
        '- [清晨](#清晨让计划轻一点)',
        '- [午后](#午后：给专注留出空间)',
        '- [Part Two](#part-two)',
        '',
        '## 清晨：让计划轻一点',
        '',
        '## 午后：给专注留出空间',
        '',
        '## Part Two!',
      ].join('\n')}
      onLink={href => {
        calls.push(href)
        return true
      }}
    />,
  )
  await settle()
  const links = [...container.querySelectorAll('a')]
  expect(links.map(link => link.getAttribute('target'))).toEqual([null, null, null])
  for (const link of links) fireEvent.click(link)
  expect(seen).toEqual(['清晨：让计划轻一点', '午后：给专注留出空间', 'Part Two!'])
  expect(calls).toEqual([])
  vi.restoreAllMocks()
})

it('goes from a footnote mark to its note and back, without leaving the reply', async () => {
  const seen = scrolledTo()
  const { container } = await renderProse('正文[^1]\n\n[^1]: 注释')
  const mark = container.querySelector<HTMLAnchorElement>('sup a')!
  const back = [...container.querySelectorAll('a')].at(-1)!
  const opened = new MouseEvent('click', { bubbles: true, cancelable: true })
  mark.dispatchEvent(opened)
  back.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  expect(opened.defaultPrevented).toBe(true)
  expect(seen).toEqual(['注释 ↩', '1'])
  vi.restoreAllMocks()
})

it('draws a settled reply whole at once, with nothing paced', async () => {
  const { container } = render(<Prose text={'第一段。\n\n第二段。\n\n- 条目'} />)
  expect(container.textContent).toContain('第二段。')
  expect(container.querySelector('li')?.textContent).toBe('条目')
})

it('paces a streaming reply but only ever shows words that have arrived', async () => {
  const words = '平滑流只显已经到达的字，按到达的节奏连续地显出来。'.repeat(6)
  const behind: boolean[] = []
  const { container, rerender } = render(<Prose text={words.slice(0, 4)} isAnimating />)
  for (let end = 20; end <= words.length; end += 20) {
    rerender(<Prose text={words.slice(0, end)} isAnimating />)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 16))
    })
    behind.push((container.textContent ?? '').length < end)
    expect(words.startsWith(container.textContent ?? '')).toBe(true)
  }
  expect(behind).toContain(true)
  rerender(<Prose text={words} />)
  await vi.waitFor(() => expect(container.textContent).toBe(words), { timeout: 5000 })
})

it('shows each word as it arrives when the system asks for less motion', async () => {
  const media = vi.spyOn(window, 'matchMedia').mockImplementation(
    query =>
      ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  )
  const { container, rerender } = render(<Prose text="第一句" isAnimating />)
  rerender(<Prose text="第一句，第二句，第三句" isAnimating />)
  expect(container.textContent).toBe('第一句，第二句，第三句')
  media.mockRestore()
})

function tallCode(): () => void {
  const scroll = vi
    .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'PRE' || this.tagName === 'CODE' ? 900 : 0
    })
  const client = vi
    .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'PRE' && this.dataset['whole'] !== 'true' ? 288 : 900
    })
  return () => {
    scroll.mockRestore()
    client.mockRestore()
  }
}

const LONG_CODE = Array.from({ length: 40 }, (_, at) => `const line${at} = ${at}`).join('\n')

it('caps a long code block from the top while it is written, the same as once it is closed', async () => {
  const restore = tallCode()
  const { container, rerender } = render(
    <Prose text={'```ts\n' + LONG_CODE.slice(0, 200)} isAnimating />,
  )
  rerender(<Prose text={'```ts\n' + LONG_CODE} isAnimating />)
  await settle()
  const pre = () => container.querySelector<HTMLPreElement>('.omne-code pre')!
  expect(container.querySelector('.omne-code-status')).not.toBeNull()
  expect(pre().dataset['capped']).toBe('true')
  fireEvent.click(container.querySelector<HTMLElement>('.omne-code-expand')!)
  expect(pre().dataset['whole']).toBe('true')
  fireEvent.click(within(container).getByRole('button', { name: '收起' }))
  await settle()
  expect(pre().dataset['capped']).toBe('true')
  restore()
})

it('keeps the newest lines of a capped block in view while it is written, opened whole it stays put, and closed it shows its start again', async () => {
  const restore = tallCode()
  const { container, rerender } = render(
    <Prose text={'```ts\n' + LONG_CODE.slice(0, 200)} isAnimating />,
  )
  rerender(<Prose text={'```ts\n' + LONG_CODE} isAnimating />)
  await settle()
  const pre = () => container.querySelector<HTMLPreElement>('.omne-code pre')!
  const moved = () => pre().querySelector('code')!.style.translate
  const toEnd = `0 ${288 - 900}px`
  expect(pre().dataset['following']).toBe('true')
  expect(moved()).toBe(toEnd)

  fireEvent.click(container.querySelector<HTMLElement>('.omne-code-expand')!)
  await settle()
  expect(pre().dataset['following']).toBeUndefined()
  expect(moved()).toBe('')
  fireEvent.click(within(container).getByRole('button', { name: '收起' }))
  await settle()
  expect(pre().dataset['following']).toBe('true')
  expect(moved()).toBe(toEnd)

  rerender(<Prose text={'```ts\n' + LONG_CODE + '\n```\n\n后面还有一句。'} isAnimating />)
  await vi.waitFor(() => expect(pre().dataset['following']).toBeUndefined(), { timeout: 5000 })
  expect(pre().dataset['capped']).toBe('true')
  expect(moved()).toBe('')
  restore()
})

it('keeps what a reader set on a block while its message was written when the finished message is drawn anew, and sets it on no other', async () => {
  const restore = tallCode()
  const first = Array.from({ length: 30 }, (_, at) => `let kept${at} = ${at}`).join('\n')
  const second = Array.from({ length: 30 }, (_, at) => `let other${at} = ${at}`).join('\n')
  const text = '```ts\n' + first + '\n```\n\n一句。\n\n```ts\n' + second
  const whole = (from: HTMLElement) =>
    [...from.querySelectorAll<HTMLPreElement>('.omne-code pre')].map(pre => pre.dataset['whole'])
  const live = render(<Prose text={text.slice(0, 200)} isAnimating />)
  live.rerender(<Prose text={text} isAnimating />)
  await vi.waitFor(
    () => expect(live.container.querySelectorAll('.omne-code-expand')).toHaveLength(2),
    { timeout: 5000 },
  )
  const wrapped = (from: HTMLElement) =>
    [...from.querySelectorAll<HTMLPreElement>('.omne-code pre')].map(pre => pre.dataset['wrap'])
  fireEvent.click(live.container.querySelectorAll<HTMLElement>('.omne-code-expand')[0]!)
  fireEvent.click(
    within(live.container).getAllByRole('button', { name: PROSE_TRANSLATIONS.wrapLines })[1]!,
  )
  await settle()
  expect(whole(live.container)).toEqual(['true', undefined])
  expect(wrapped(live.container)).toEqual([undefined, 'true'])
  live.unmount()

  const settled = render(<Prose text={text + '\n```'} />)
  await settle()
  expect(whole(settled.container)).toEqual(['true', undefined])
  expect(wrapped(settled.container)).toEqual([undefined, 'true'])
  settled.unmount()

  const again = render(<Prose text={text + '\n```'} />)
  await settle()
  expect(whole(again.container)).toEqual([undefined, undefined])
  expect(wrapped(again.container)).toEqual([undefined, undefined])
  restore()
})

it('brings a code block back into view when it is folded, and moves nothing when it is opened', async () => {
  const restore = tallCode()
  const brought: unknown[] = []
  const into = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
    this: Element,
    how?: unknown,
  ) {
    brought.push([this.tagName, how])
  })
  const { container } = await renderProse('```ts\n' + LONG_CODE + '\n```')
  fireEvent.click(container.querySelector<HTMLElement>('.omne-code-expand')!)
  await settle()
  expect(brought).toEqual([])
  fireEvent.click(within(container).getByRole('button', { name: '收起' }))
  await settle()
  expect(brought).toEqual([['FIGURE', { block: 'nearest' }]])
  into.mockRestore()
  restore()
})

it('wraps the lines of a code block on asking and unwraps them again, from a button before the download', async () => {
  const { container } = await renderProse('```ts\nconst a = 1\n```')
  const pre = container.querySelector<HTMLPreElement>('.omne-code pre')!
  const actions = container.querySelector<HTMLElement>('.omne-code-actions')!
  const wrap = within(actions).getByRole('button', { name: PROSE_TRANSLATIONS.wrapLines })
  expect(actions.querySelector('button')).toBe(wrap)
  expect(wrap.getAttribute('aria-pressed')).toBe('false')
  expect(pre.dataset['wrap']).toBeUndefined()
  fireEvent.click(wrap)
  expect(pre.dataset['wrap']).toBe('true')
  const unwrap = within(actions).getByRole('button', { name: PROSE_TRANSLATIONS.unwrapLines })
  expect(unwrap.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(unwrap)
  expect(pre.dataset['wrap']).toBeUndefined()
})

it('marks a code block still being written with the activity mark before its language, gone once it is closed', async () => {
  const { container, rerender } = render(<Prose text={'```ts\nconst a = 1'} isAnimating />)
  await settle()
  const status = () => container.querySelector('.omne-code-header .omne-code-status')
  expect(status()?.getAttribute('role')).toBe('status')
  expect(status()?.querySelector('[data-loading-indicator]')?.getAttribute('data-active')).toBe(
    'true',
  )
  expect(status()?.querySelector('.sr-only')?.textContent).toBe('还在生成')
  expect(status()?.nextElementSibling?.textContent).toBe('ts')
  rerender(<Prose text={'```ts\nconst a = 1\n```\n\n后面还有一句。'} isAnimating />)
  await vi.waitFor(() => expect(status()).toBeNull(), { timeout: 5000 })
})

it('caps a finished code block with a fade and opens it whole in place', async () => {
  const restore = tallCode()
  const { container } = render(
    <Prose text={'```ts\n' + LONG_CODE + '\n```\n\n后面还有一句。'} isAnimating />,
  )
  await settle()
  const pre = () => container.querySelector<HTMLPreElement>('.omne-code pre')!
  expect(pre().dataset['tail']).toBeUndefined()
  expect(pre().dataset['capped']).toBe('true')
  const expand = container.querySelector<HTMLButtonElement>('.omne-code-expand')!
  expect(expand.textContent).toBe('看全部')
  expect(expand.getAttribute('aria-controls')).toBe(pre().id)
  const toggle = within(container.querySelector<HTMLElement>('.omne-code-actions')!).getByRole(
    'button',
    { name: '看全部' },
  )
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(expand)
  expect(pre().dataset['whole']).toBe('true')
  expect(pre().dataset['capped']).toBeUndefined()
  expect(container.querySelector('.omne-code-expand')).toBeNull()
  const fold = within(container.querySelector<HTMLElement>('.omne-code-actions')!).getByRole(
    'button',
    { name: '收起' },
  )
  expect(fold.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(fold)
  expect(pre().dataset['capped']).toBe('true')
  expect(container.querySelector('.omne-code-expand')?.textContent).toBe('看全部')
  restore()
})

it('stays capped while more code arrives, though the block reports no overflow', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === 'PRE' ? 288 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === 'PRE' ? 288 : 0
  })
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 900))
  const { container, rerender } = render(
    <Prose text={'```ts\n' + LONG_CODE.slice(0, 300)} isAnimating />,
  )
  const seen: (string | undefined)[] = []
  for (const end of [400, 500, 600, 700]) {
    rerender(<Prose text={'```ts\n' + LONG_CODE.slice(0, end)} isAnimating />)
    await settle()
    seen.push(container.querySelector<HTMLPreElement>('.omne-code pre')?.dataset['capped'])
  }
  expect(seen).toEqual(['true', 'true', 'true', 'true'])
  vi.restoreAllMocks()
})

it('marks a code block wider than its room, so the bar under it stays outside the fade', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === 'PRE' ? 1200 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === 'PRE' ? 500 : 0
  })
  const { container } = render(
    <Prose text={'```ts\nconst wide = "' + 'x'.repeat(200) + '"\n```'} />,
  )
  await settle()
  expect(container.querySelector<HTMLPreElement>('.omne-code pre')?.dataset['wide']).toBe('true')
  vi.restoreAllMocks()
})

it('draws a piece where its mark stands in the text, and a mark of none as the link it is', async () => {
  const { container } = render(
    <Prose
      text={`看 ${pieceMark(0)} **对吗**，再看 ${pieceMark(1)} [别处](https://a.example)`}
      pieces={[<button key="a">第一样</button>, <em key="b">第二样</em>]}
    />,
  )
  const link = await within(container).findByRole('link', { name: '别处' })
  expect(link.getAttribute('href')).toBe('https://a.example')
  expect(within(container).getByRole('button').textContent).toBe('第一样')
  expect(container.textContent?.trim()).toBe('看 第一样 对吗，再看 第二样 别处')
})
