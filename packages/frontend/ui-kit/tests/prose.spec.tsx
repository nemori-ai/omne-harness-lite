// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PROSE_TRANSLATIONS, Prose } from '../src/index.ts'
import { tableMarkdown } from '../src/prose/table.tsx'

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
  await settle()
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
