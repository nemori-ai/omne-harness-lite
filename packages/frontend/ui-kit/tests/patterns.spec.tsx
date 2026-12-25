// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { TraceHeader } from '../src/patterns/ai/trace.tsx'
import {
  ActionTooltip,
  Ago,
  CodeSurface,
  CountPill,
  Disclosure,
  DoneIcon,
  EmptyState,
  EntityChip,
  FactList,
  FactRow,
  GlideMenu,
  IconButton,
  ImpactPanel,
  InlineConfirm,
  InlineNotice,
  NoticeLine,
  PartialNotice,
  ReadBlock,
  LoadingIndicator,
  LoadingState,
  PageColumn,
  PageHeader,
  ProcessLine,
  ReceiptPill,
  RetryIcon,
  SaveReceipt,
  STATE_LABELS,
  StateWord,
  StatusMark,
  StatusPill,
  TooltipProvider,
  TraceRow,
  TraceRows,
  ValuePill,
  formatInstant,
  formatRelative,
  ConversationIcon,
} from '../src/index.ts'
import { CopyButton } from '../src/patterns/ai/copy-button.tsx'
import { Shimmer } from '../src/patterns/ai/shimmer.tsx'

beforeAll(() => {
  Object.assign(Element.prototype, {
    scrollIntoView: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})

afterEach(cleanup)

it('IconButton is named by its label and reports a click', () => {
  const onClick = vi.fn()
  render(
    <TooltipProvider>
      <IconButton label="删除" onClick={onClick}>
        <DoneIcon />
      </IconButton>
    </TooltipProvider>,
  )
  const button = screen.getByRole('button', { name: '删除' })
  expect(button.getAttribute('data-variant')).toBe('ghost')
  expect(button.getAttribute('data-size')).toBe('icon')
  fireEvent.click(button)
  expect(onClick).toHaveBeenCalledTimes(1)
})

it('IconButton rests in muted ink and takes the primary ink under the pointer, on focus and while open (I4)', () => {
  render(
    <TooltipProvider>
      <IconButton label="更多" className="host">
        <DoneIcon />
      </IconButton>
    </TooltipProvider>,
  )
  const classes = screen.getByRole('button', { name: '更多' }).className.split(' ')
  expect(classes).toContain('text-ink-muted')
  expect(classes).not.toContain('text-ink-primary')
  for (const state of ['hover', 'focus-visible', 'aria-expanded', 'aria-pressed'])
    expect(classes).toContain(`${state}:text-ink-primary`)
  expect(classes).toContain('host')
})

it('IconButton reads its key each time its tooltip opens and draws it in a key cap after the name', async () => {
  let keys: string | undefined = '⌘B'
  fireEvent.keyDown(window, { key: 'Tab' })
  render(
    <IconButton label="收起侧栏" shortcut={() => keys}>
      <DoneIcon aria-hidden="true" />
    </IconButton>,
  )
  const button = screen.getByRole('button', { name: '收起侧栏' })
  const shown = async () => {
    await act(async () => button.focus())
    await screen.findByRole('tooltip')
    const tip = document.querySelector('[data-slot="tooltip-content"]')
    const cap = tip?.querySelector('kbd.omne-keycap')?.textContent
    await act(async () => button.blur())
    await vi.waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    return [tip?.firstChild?.textContent, cap]
  }
  expect(await shown()).toEqual(['收起侧栏', '⌘B'])
  keys = '⌘⇧B'
  expect(await shown()).toEqual(['收起侧栏', '⌘⇧B'])
  keys = undefined
  expect(await shown()).toEqual(['收起侧栏', undefined])
})

it('ActionTooltip wraps an existing control without renaming it', () => {
  render(
    <ActionTooltip label="去哪里">
      <a href="/x">链接</a>
    </ActionTooltip>,
  )
  expect(screen.getByRole('link', { name: '链接' })).toBeTruthy()
})

it('CopyButton writes the value to the clipboard and says it was copied', async () => {
  const writeText = vi.fn(async () => undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<CopyButton value="abc" label="复制" copiedLabel="已复制" failedLabel="没有复制成" />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
  })
  expect(writeText).toHaveBeenCalledWith('abc')
  expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy()
})

it('CopyButton says it failed when the clipboard refuses', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async () => {
        throw new Error('no')
      },
    },
    configurable: true,
  })
  render(<CopyButton value="abc" label="复制" copiedLabel="已复制" failedLabel="复制失败" />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
  })
  expect(screen.getByRole('button', { name: '复制失败' })).toBeTruthy()
})

it('Disclosure under reduced motion unfolds at once: only a fade within the feedback time', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  const { container } = render(<Disclosure label="详情">内部内容</Disclosure>)
  const expand = container.querySelector<HTMLElement>('[data-expand]')!
  expect(expand.style.transition).toBe(
    'opacity var(--omne-motion-feedback) var(--omne-motion-ease-enter)',
  )
  vi.unstubAllGlobals()
})

it('Disclosure folds and unfolds its content and keeps aria-expanded true to it', () => {
  render(<Disclosure label="详情">内部内容</Disclosure>)
  const trigger = screen.getByRole('button', { name: '详情' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(trigger.getAttribute('data-state')).toBe('open')
  expect(screen.getByText('内部内容')).toBeTruthy()
  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('EmptyState shows the icon of the thing on the paper, one sentence, a hint and an action', () => {
  const { container } = render(
    <EmptyState
      icon={ConversationIcon}
      title="还没有会话"
      hint="新建一个开始"
      action={<button type="button">新建</button>}
    />,
  )
  expect(
    container.querySelector('.empty-state > .empty-state-mark:first-child > svg'),
  ).not.toBeNull()
  expect(screen.getByText('还没有会话').className).toContain('empty-state-title')
  expect(screen.getByText('新建一个开始')).toBeTruthy()
  expect(screen.getByRole('button', { name: '新建' })).toBeTruthy()
})

it('InlineNotice carries its tone, title and body, and an alert role for a failure', () => {
  render(
    <InlineNotice tone="danger" title="保存失败">
      磁盘已满
    </InlineNotice>,
  )
  const notice = screen.getByRole('alert')
  expect(notice.getAttribute('data-tone')).toBe('danger')
  expect(notice.textContent).toContain('保存失败')
  expect(notice.textContent).toContain('磁盘已满')
  expect(screen.getByText('保存失败').className).toBe('')
})

it('InlineNotice draws a result not known in the neutral tone, as a status', () => {
  render(<InlineNotice tone="unknown">结果不明</InlineNotice>)
  render(<InlineNotice tone="neutral">中性</InlineNotice>)
  const [unknown, neutral] = screen.getAllByRole('status')
  expect(unknown?.getAttribute('data-tone')).toBe('neutral')
  expect(unknown?.className).toBe(neutral?.className)
  expect(unknown?.querySelector('svg')?.outerHTML).not.toBe(
    neutral?.querySelector('svg')?.outerHTML,
  )
})

it('InlineNotice puts what can be done beside the words, before nothing but the way to close it', () => {
  render(
    <InlineNotice
      title="没接通"
      detail="ECONNRESET"
      action={{ label: '重试', onClick: () => undefined }}
      onDismiss={() => undefined}
    >
      说明
    </InlineNotice>,
  )
  const parts = [...screen.getByRole('alert').children]
  expect(parts.map(part => part.getAttribute('aria-label') ?? part.textContent)).toEqual([
    '',
    expect.stringMatching(/^没接通.*说明/u),
    '重试',
    '关闭',
  ])
  expect(parts[1]?.textContent).toContain('详情')
})

it('NoticeLine tells a refusal in red and an unavailable read in caution as alerts, and an unknown result neutral as a status', () => {
  const onClick = vi.fn()
  render(
    <>
      <NoticeLine notice={{ kind: 'refused', text: '拒绝了' }} />
      <NoticeLine
        notice={{ kind: 'unavailable', text: '读不出' }}
        action={{ label: '重试', onClick }}
      />
      <NoticeLine notice={{ kind: 'unknown', text: '不知道' }} />
    </>,
  )
  expect(screen.getAllByRole('alert').map(each => each.getAttribute('data-tone'))).toEqual([
    'danger',
    'caution',
  ])
  expect(screen.getByRole('status').getAttribute('data-tone')).toBe('neutral')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onClick).toHaveBeenCalledTimes(1)
})

it('PartialNotice says in one sentence that a list may not be whole, and of what', () => {
  render(
    <>
      <PartialNotice />
      <PartialNotice what="接入点" />
    </>,
  )
  const lines = screen.getAllByRole('alert')
  expect(lines.map(line => line.textContent)).toEqual([
    '有的来源暂时读不到，列表可能不全。',
    '有的来源暂时读不到，接入点可能不全。',
  ])
  expect(lines.map(line => line.getAttribute('data-tone'))).toEqual(['caution', 'caution'])
})

it('NoticeLine keeps a code the server gave out of its sentence, folded under 详情', () => {
  render(
    <NoticeLine notice={{ kind: 'refused', text: '服务端没有收下这一份。', detail: 'x-code' }} />,
  )
  const line = screen.getByRole('alert')
  expect(line.querySelector('p')?.textContent).toBe('服务端没有收下这一份。')
  expect(screen.getByText('详情')).toBeTruthy()
  expect(line.querySelector('code')?.textContent).toBe('x-code')
})

it('ReadBlock draws one read in its block: 读取中 while out, the value, a domain refusal neutral without retry, 读不出 with its tone and 重试', () => {
  const onRetry = vi.fn()
  const draw = (value: string) => <p>{value}</p>
  const { rerender } = render(
    <ReadBlock read={{ kind: 'reading' }} onRetry={onRetry}>
      {draw}
    </ReadBlock>,
  )
  expect(screen.getByText('读取中')).toBeTruthy()
  expect(document.querySelector('p > div')).toBeNull()
  rerender(
    <ReadBlock read={{ kind: 'read', value: '三条' }} onRetry={onRetry}>
      {draw}
    </ReadBlock>,
  )
  expect(screen.getByText('三条')).toBeTruthy()
  rerender(
    <ReadBlock read={{ kind: 'refused', text: '看不到这条日程。' }} onRetry={onRetry}>
      {draw}
    </ReadBlock>,
  )
  const refused = screen.getByRole('status')
  expect([refused.getAttribute('data-tone'), refused.textContent]).toEqual([
    'neutral',
    '看不到这条日程。',
  ])
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  rerender(
    <ReadBlock
      read={{ kind: 'unreadable', tone: 'caution', text: '连不上服务端。' }}
      onRetry={onRetry}
    >
      {draw}
    </ReadBlock>,
  )
  const unreadable = screen.getByRole('alert')
  expect(unreadable.getAttribute('data-tone')).toBe('caution')
  expect(unreadable.textContent).toContain(`${STATE_LABELS.unreadable}：连不上服务端。`)
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
})

it('InlineNotice runs its action, dismisses, and shows its detail behind a disclosure', () => {
  const onClick = vi.fn()
  const onDismiss = vi.fn()
  render(
    <InlineNotice
      tone="info"
      action={{ label: '重试', onClick }}
      onDismiss={onDismiss}
      detail="code 7"
    >
      提示
    </InlineNotice>,
  )
  expect(screen.getByRole('status').getAttribute('data-tone')).toBe('info')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onClick).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  expect(onDismiss).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '详情' }))
  expect(screen.getByText('code 7')).toBeTruthy()
})

it('InlineNotice leads its action with the glyph it is given, and with none otherwise', () => {
  render(
    <InlineNotice action={{ label: '重试', onClick: vi.fn(), icon: RetryIcon }}>
      没读到
    </InlineNotice>,
  )
  const retry = screen.getByRole('button', { name: '重试' })
  expect(retry.querySelector('svg[data-icon="retry"]')?.getAttribute('aria-hidden')).toBe('true')
  cleanup()
  render(<InlineNotice action={{ label: '知道了', onClick: vi.fn() }}>已读</InlineNotice>)
  expect(screen.getByRole('button', { name: '知道了' }).querySelector('svg')).toBeNull()
})

it('LoadingIndicator is decorative and LoadingState names itself', () => {
  const { container } = render(<LoadingIndicator size="sm" />)
  const mark = container.querySelector('[data-loading-indicator]')
  expect(mark?.getAttribute('aria-hidden')).toBe('true')
  expect(mark?.getAttribute('data-size')).toBe('sm')
  cleanup()
  render(<LoadingState label="加载中" />)
  expect(screen.getByRole('status', { name: '加载中' })).toBeTruthy()
})

it('PageHeader shows title, description and actions; PageColumn is a plain block, not a landmark', () => {
  const { container } = render(
    <PageColumn>
      <PageHeader
        title="设置"
        description="管理账号"
        actions={<button type="button">保存</button>}
      />
    </PageColumn>,
  )
  expect(container.querySelector('div.page-column')).toBeTruthy()
  expect(screen.queryByRole('main')).toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: '设置' })).toBeTruthy()
  expect(screen.getByText('管理账号')).toBeTruthy()
  expect(screen.getByRole('button', { name: '保存' })).toBeTruthy()
})

it('SaveReceipt says saved once there is a time, and nothing before it', () => {
  const { rerender } = render(<SaveReceipt at={undefined} />)
  expect(screen.queryByTestId('save-receipt')).toBeNull()
  rerender(<SaveReceipt at={1} />)
  expect(screen.getByTestId('save-receipt').textContent).toContain('已保存')
})

it('SaveReceipt is the lightest receipt: the receipt class, no tone of its own, one check; the word is only its name', () => {
  render(<SaveReceipt at={1} />)
  const receipt = screen.getByTestId('save-receipt')
  expect(receipt.classList.contains('omne-save-receipt')).toBe(true)
  expect(receipt.querySelector('[data-tone]')).toBeNull()
  expect(receipt.querySelectorAll('svg')).toHaveLength(1)
  expect(receipt.textContent).toBe('已保存')
  expect(within(receipt).getByText('已保存').classList.contains('sr-only')).toBe(true)
})

it('FactList renders its terms and values as a definition list', () => {
  render(
    <FactList aria-label="事实">
      <FactRow term="名称">甲</FactRow>
      <FactRow term="状态">好</FactRow>
    </FactList>,
  )
  expect(screen.getAllByRole('term').map(term => term.textContent)).toEqual(['名称', '状态'])
  expect(screen.getAllByRole('definition').map(value => value.textContent)).toEqual(['甲', '好'])
})

it('CodeSurface shows the format name and the text, with a copy control when asked', () => {
  const { container } = render(
    <CodeSurface
      name="json"
      text='{"a":1}'
      copy={{ label: '复制', copiedLabel: '已复制', failedLabel: '失败' }}
    />,
  )
  expect(screen.getByText('json')).toBeTruthy()
  expect(container.querySelector('pre')?.textContent).toBe('{"a":1}')
  expect(screen.getByRole('button', { name: '复制' })).toBeTruthy()
})

it('CodeSurface past its height fades out and unfolds in place, never scrolling inside; a tail keeps the newest lines', () => {
  const spy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900)
  const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(288)
  const { container } = render(<CodeSurface name="结果" text={'一行\n'.repeat(80)} />)
  const pre = container.querySelector('pre')!
  expect(pre.getAttribute('data-capped')).toBe('true')
  const more = screen.getByRole('button', { name: '看全部' })
  expect(more.getAttribute('aria-controls')).toBe(pre.id)
  fireEvent.click(more)
  expect(pre.getAttribute('data-whole')).toBe('true')
  expect(pre.hasAttribute('data-capped')).toBe(false)
  expect(screen.getByRole('button', { name: '收起' }).getAttribute('aria-expanded')).toBe('true')
  cleanup()
  const tail = render(<CodeSurface name="输出" text={'一行\n'.repeat(80)} tail />)
  const output = tail.container.querySelector('pre')!
  expect(output.getAttribute('data-tail')).toBe('true')
  expect(output.getAttribute('data-capped')).toBe('true')
  spy.mockRestore()
  client.mockRestore()
  cleanup()
  render(<CodeSurface name="短" text="一行" />)
  expect(screen.queryByRole('button', { name: '看全部' })).toBeNull()
})

it('ProcessLine is one line that unfolds in place; its actions at its end and its note under it stay outside the fold', () => {
  render(
    <ProcessLine
      name="Shell"
      word="处理中"
      end={<button type="button">这个调用</button>}
      note={<p>已请求</p>}
      data-omne-part="x.line"
    >
      正文
    </ProcessLine>,
  )
  const line = screen.getByRole('button', { name: /Shell/ })
  expect(line.getAttribute('aria-expanded')).toBe('false')
  const action = screen.getByRole('button', { name: '这个调用' })
  expect(action.closest('.omne-process-end')).not.toBeNull()
  expect(action.closest('[aria-hidden="true"]')).toBeNull()
  expect(line.closest('.omne-process')?.getAttribute('data-omne-part')).toBe('x.line')
  expect(screen.getByText('已请求').closest('[aria-hidden="true"]')).toBeNull()
  fireEvent.click(line)
  expect(line.getAttribute('aria-expanded')).toBe('true')
})

it('Ago shows an age in words and keeps the instant on the element', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const now = Date.parse(at) + 5 * 60_000
  render(<Ago at={at} now={now} />)
  const time = screen.getByText('5 分钟前')
  expect(time.tagName).toBe('TIME')
  expect(time.getAttribute('datetime')).toBe(at)
  expect(time.getAttribute('title')).toBe(formatInstant(at))
})

it('a moment written again and again builds its formats once for each set of options', () => {
  const Real = Intl.DateTimeFormat
  let built = 0
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (
    ...args: ConstructorParameters<typeof Intl.DateTimeFormat>
  ) {
    built += 1
    return new Real(...args)
  } as typeof Intl.DateTimeFormat)
  try {
    const at = '2026-01-01T15:04:00.000Z'
    const base = Date.parse('2026-06-01T00:00:00.000Z')
    const write = () => [
      formatInstant(at),
      formatInstant(at, 'h12'),
      formatInstant(at, 'h23'),
      formatRelative('2026-02-01T00:00:00.000Z', base),
      formatRelative('2024-02-01T00:00:00.000Z', base),
    ]
    const first = write()
    const once = built
    for (let round = 0; round < 10; round += 1) {
      expect(write()).toEqual(first)
      render(<Ago at={at} now={base} />)
    }
    expect(built).toBe(once)
  } finally {
    vi.restoreAllMocks()
  }
})

it('a moment is written as a format built for it would write it, for each hour cycle and year', () => {
  const at = '2026-01-01T15:04:00.000Z'
  const instant = Date.parse(at)
  const clock = (hourCycle: 'h12' | 'h23') =>
    new Intl.DateTimeFormat('zh-CN', { hour: 'numeric', minute: '2-digit', hourCycle }).format(
      instant,
    )
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' }).format(instant)
  formatInstant(at, 'h23')
  expect(formatInstant(at, 'h12')).toBe(`${date} ${clock('h12')}`)
  expect(formatInstant(at, 'h23')).toBe(`${date} ${clock('h23')}`)
  const base = Date.parse('2026-06-01T00:00:00.000Z')
  const month = (iso: string, year: boolean) =>
    new Intl.DateTimeFormat('zh-CN', {
      month: 'short',
      day: 'numeric',
      ...(year ? { year: 'numeric' } : {}),
    }).format(Date.parse(iso))
  formatRelative('2026-02-01T00:00:00.000Z', base)
  expect(formatRelative('2024-02-01T00:00:00.000Z', base)).toBe(
    month('2024-02-01T00:00:00.000Z', true),
  )
  expect(formatRelative('2026-02-01T00:00:00.000Z', base)).toBe(
    month('2026-02-01T00:00:00.000Z', false),
  )
})

it('Ago shows an unreadable instant exactly as given', () => {
  render(<Ago at="不是时间" now={0} />)
  expect(screen.getByText('不是时间').tagName).toBe('SPAN')
})

it.each([
  [10, '刚刚'],
  [120, '2 分钟前'],
  [3 * 3600, '3 小时前'],
  [4 * 86400, '4 天前'],
])('formatRelative words %i seconds as %s', (seconds, words) => {
  const base = Date.parse('2026-06-01T00:00:00.000Z')
  expect(formatRelative(new Date(base - seconds * 1000).toISOString(), base)).toBe(words)
})

it('formatRelative and Ago take the words from the caller when given', () => {
  const words = {
    justNow: 'just now',
    minutes: (count: number) => `${count} min ago`,
    hours: (count: number) => `${count} h ago`,
    days: (count: number) => `${count} d ago`,
  }
  const base = Date.parse('2026-06-01T00:00:00.000Z')
  const before = (seconds: number) => new Date(base - seconds * 1000).toISOString()
  expect(formatRelative(before(10), base, words)).toBe('just now')
  expect(formatRelative(before(120), base, words)).toBe('2 min ago')
  expect(formatRelative(before(3 * 3600), base, words)).toBe('3 h ago')
  expect(formatRelative(before(4 * 86400), base, words)).toBe('4 d ago')
  render(<Ago at={before(300)} now={base} words={words} />)
  expect(screen.getByText('5 min ago').tagName).toBe('TIME')
})

it('formatRelative gives a dash for no instant or an unreadable one', () => {
  expect(formatRelative(null, 0)).toBe('—')
  expect(formatRelative('x', 0)).toBe('—')
})

it('StateWord says the shared word, or the caller words for a named fact', () => {
  const { container } = render(<StateWord state="saved" />)
  const word = container.querySelector('[data-state-word]')
  expect(word?.textContent).toBe('已保存')
  expect(word?.getAttribute('data-fact')).toBe('done')
  cleanup()
  render(<StateWord state="saved" labels={{ ...STATE_LABELS, saved: 'Saved' }} />)
  expect(screen.getByText('Saved')).toBeTruthy()
  cleanup()
  render(<StateWord fact="failed">出错了</StateWord>)
  expect(screen.getByText('出错了').getAttribute('data-tone')).toBe('danger')
})

it('the table says a session being set up, a frozen one, output still being written, a call in the background and a refused one, each neutral', () => {
  const added = ['initializing', 'frozen', 'outputOpen', 'background', 'refused'] as const
  const said = added.map(state => {
    const { container } = render(<StateWord state={state} />)
    const word = container.querySelector('[data-state-word]')
    const seen = [word?.textContent, word?.getAttribute('data-tone')]
    cleanup()
    return seen
  })
  expect(said).toEqual([
    ['正在初始化', 'neutral'],
    ['已冻结', 'neutral'],
    ['输出还在写', 'neutral'],
    ['在后台', 'neutral'],
    ['被拒', 'neutral'],
  ])
})

it('StatusPill carries its fact and tone and the word', () => {
  const { container } = render(
    <StatusPill fact="waiting" token="待批">
      等待中
    </StatusPill>,
  )
  const pill = container.querySelector('[data-status-pill]')
  expect(pill?.getAttribute('data-fact')).toBe('waiting')
  expect(pill?.textContent).toContain('等待中')
  expect(pill?.textContent).toContain('待批')
})

it('CountPill writes a count in one look, capped at 99+, named when asked', () => {
  const { container } = render(
    <>
      <CountPill count={3} />
      <CountPill count={100} label="100 张等你回答" />
    </>,
  )
  const pills = [...container.querySelectorAll('[data-count-pill]')]
  expect(pills.map(pill => pill.textContent)).toEqual(['3', '99+'])
  expect(pills[0]?.hasAttribute('aria-label')).toBe(false)
  expect(pills[1]?.getAttribute('aria-label')).toBe('100 张等你回答')
})

it('CountPill is amber for what waits on an answer and neutral for a count that waits on no one', () => {
  const { container } = render(
    <>
      <CountPill count={2} />
      <CountPill count={5} tone="neutral" />
    </>,
  )
  const pills = [...container.querySelectorAll('[data-count-pill]')]
  expect(pills.map(pill => pill.getAttribute('data-tone'))).toEqual(['waiting', 'neutral'])
})

it('StatusMark draws a different mark for each phase', () => {
  const { container } = render(
    <>
      <StatusMark phase="running" tone="info" />
      <StatusMark phase="settled" tone="good" icon={DoneIcon} />
      <StatusMark phase="pending" tone="neutral" />
    </>,
  )
  expect(container.querySelectorAll('[data-loading-indicator]').length).toBe(1)
  expect(container.querySelectorAll('svg[data-icon="done"]').length).toBe(1)
  expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThanOrEqual(3)
})

it('ValuePill and ReceiptPill show their words and tones', () => {
  const { container } = render(
    <>
      <ValuePill tone="good" mono>
        42
      </ValuePill>
      <ReceiptPill tone="unknown" meta="#7">
        结果未知
      </ReceiptPill>
    </>,
  )
  expect(screen.getByText('42').className).toContain('font-mono')
  const receipt = container.querySelector('[data-receipt-pill]')
  expect(receipt?.getAttribute('data-outcome')).toBe('unknown')
  expect(receipt?.textContent).toContain('结果未知')
  expect(receipt?.textContent).toContain('#7')
})

it('ReceiptPill says a refusal with the refusing mark in the ending tone, never as accepted', () => {
  const { container } = render(
    <>
      <ReceiptPill tone="declined">已拒绝</ReceiptPill>
      <ReceiptPill tone="cancelled">已取消</ReceiptPill>
      <ReceiptPill tone="accepted">已接受</ReceiptPill>
    </>,
  )
  const [declined, cancelled, accepted] = [...container.querySelectorAll('[data-receipt-pill]')]
  expect(declined?.getAttribute('data-outcome')).toBe('declined')
  expect(declined?.getAttribute('data-tone')).toBe(cancelled?.getAttribute('data-tone'))
  expect(declined?.getAttribute('data-tone')).not.toBe(accepted?.getAttribute('data-tone'))
  expect(declined?.querySelector('svg')?.getAttribute('data-icon')).toBe('close')
  expect(accepted?.querySelector('svg')?.getAttribute('data-icon')).toBe('done')
})

it('EntityChip is a link, a button or plain by what it is given, and removes on request', () => {
  const onClick = vi.fn()
  const onRemove = vi.fn()
  const { container } = render(
    <>
      <EntityChip kind="contact" label="王" href="/c/1" />
      <EntityChip
        kind="matter"
        label="事项"
        onClick={onClick}
        onRemove={onRemove}
        removeLabel="移除事项"
      />
    </>,
  )
  expect(screen.getByRole('link', { name: '王' }).getAttribute('href')).toBe('/c/1')
  fireEvent.click(screen.getByRole('button', { name: '事项' }))
  expect(onClick).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '移除事项' }))
  expect(onRemove).toHaveBeenCalledTimes(1)
  expect(container.querySelectorAll('[data-entity-chip]').length).toBe(2)
})

it('Shimmer marks itself only while active', () => {
  const { rerender } = render(<Shimmer active>想一想</Shimmer>)
  expect(screen.getByText('想一想').className).toContain('omne-shimmer')
  rerender(<Shimmer active={false}>想一想</Shimmer>)
  expect(screen.getByText('想一想').className).not.toContain('omne-shimmer')
})

it('Trace header folds its rows and each row tells its status', () => {
  const onToggle = vi.fn()
  render(
    <>
      <TraceHeader
        state="settled"
        label="过程"
        expanded={false}
        controls="rows"
        onToggle={onToggle}
      />
      <TraceRows>
        <TraceRow status="done" statusLabel="已完成" verb="读取文件" chip="a.txt" meter="2 秒" />
        <TraceRow status="failed" statusLabel="失败" verb="写入文件" />
      </TraceRows>
    </>,
  )
  const header = screen.getByRole('button', { name: '过程' })
  expect(header.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(header)
  expect(onToggle).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('listitem').length).toBe(2)
  expect(screen.getByText('已完成')).toBeTruthy()
  expect(screen.getByText('读取文件')).toBeTruthy()
  expect(screen.getByText('a.txt')).toBeTruthy()
})

it('InlineConfirm arms on the first press and commits only on the second', () => {
  const onConfirm = vi.fn()
  render(
    <TooltipProvider>
      <InlineConfirm
        tone="danger"
        confirmLabel="确认删除"
        consequence="不可恢复"
        onConfirm={onConfirm}
      >
        删除
      </InlineConfirm>
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(onConfirm).not.toHaveBeenCalled()
  expect(screen.getByText('不可恢复')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  expect(onConfirm).toHaveBeenCalledTimes(1)
})

it('InlineConfirm backs out with its cancel label and with Escape', () => {
  const onConfirm = vi.fn()
  render(
    <TooltipProvider>
      <InlineConfirm tone="default" confirmLabel="确定" cancelLabel="算了" onConfirm={onConfirm}>
        执行
      </InlineConfirm>
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '执行' }))
  fireEvent.click(screen.getByRole('button', { name: '算了' }))
  expect(screen.getByRole('button', { name: '执行' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '执行' }))
  fireEvent.keyDown(screen.getByRole('button', { name: '确定' }), { key: 'Escape' })
  expect(screen.getByRole('button', { name: '执行' })).toBeTruthy()
  expect(onConfirm).not.toHaveBeenCalled()
})

it('InlineConfirm opens on cancel when it cannot be undone, and on the commit when it can', () => {
  const onConfirm = vi.fn()
  render(
    <TooltipProvider>
      <InlineConfirm tone="danger" confirmLabel="确认移除" onConfirm={onConfirm}>
        移除
      </InlineConfirm>
      <InlineConfirm tone="default" undoable confirmLabel="确认停用" onConfirm={onConfirm}>
        停用
      </InlineConfirm>
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '移除' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(screen.getByRole('button', { name: '停用' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '确认停用' }))
  expect(onConfirm).not.toHaveBeenCalled()
})

it('InlineConfirm says cancel in Chinese unless the caller says otherwise', () => {
  render(
    <TooltipProvider>
      <InlineConfirm tone="default" confirmLabel="确定" onConfirm={() => undefined}>
        执行
      </InlineConfirm>
    </TooltipProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '执行' }))
  expect(screen.getByRole('button', { name: '取消' })).toBeTruthy()
})

it('ImpactPanel lists what changes and what stays, and confirms or cancels', async () => {
  const onConfirm = vi.fn()
  const onOpenChange = vi.fn()
  render(
    <ImpactPanel
      open
      onOpenChange={onOpenChange}
      title="删除会话"
      description="删除后不可恢复"
      affected={
        <ul>
          <li>三条消息</li>
        </ul>
      }
      kept="附件仍在"
      confirmLabel="删除"
      tone="danger"
      onConfirm={onConfirm}
    />,
  )
  const dialog = await screen.findByRole('dialog', { name: '删除会话' })
  expect(dialog.getAttribute('data-tone')).toBe('danger')
  expect(screen.getByRole('heading', { name: '会改变什么' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '会保留什么' })).toBeTruthy()
  expect(screen.getByText('三条消息')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(onConfirm).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

it('GlideMenu shows the selected block for the selected row, and takes it away when none is selected', () => {
  const rows = (selected: string | null) => (
    <GlideMenu>
      <div data-glide-row data-selected={selected === 'a'}>
        甲
      </div>
      <div data-glide-row data-selected={selected === 'b'}>
        乙
      </div>
    </GlideMenu>
  )
  const { container, rerender } = render(rows('a'))
  const block = (): Element | null => container.querySelector('[data-glide-highlight="selected"]')
  expect(block()?.getAttribute('data-shown')).toBe('true')
  rerender(rows('b'))
  expect(block()?.getAttribute('data-shown')).toBe('true')
  rerender(rows(null))
  expect(block()?.getAttribute('data-shown')).toBe('false')
})

it('GlideMenu moves its hover block onto the row the pointer or focus reaches and hides it on leaving', () => {
  const { container } = render(
    <GlideMenu>
      <button type="button" data-glide-row>
        甲
      </button>
    </GlideMenu>,
  )
  const hover = (): HTMLElement | null =>
    container.querySelector<HTMLElement>('[data-glide-highlight=""]')
  expect(hover()?.style.opacity).toBe('0')
  fireEvent.pointerOver(screen.getByRole('button', { name: '甲' }))
  expect(hover()?.style.opacity).toBe('1')
  fireEvent.pointerLeave(container.firstElementChild as Element)
  expect(hover()?.style.opacity).toBe('0')
})

it('ReadBlock given no reason says one plain sentence with 重试; LoadingState can keep its words for the ear only', () => {
  const onRetry = vi.fn()
  render(<ReadBlock read={{ kind: 'unreadable', tone: 'caution' }} onRetry={onRetry} />)
  expect(screen.getByRole('alert').textContent).toContain('读不出来。')
  expect(screen.getByRole('alert').textContent).not.toContain('：')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
  cleanup()
  render(<LoadingState labelShown={false} label="正在读取日程" />)
  const quiet = screen.getByRole('status', { name: '正在读取日程' })
  expect(within(quiet).getByText('正在读取日程').classList.contains('sr-only')).toBe(true)
  cleanup()
  render(<LoadingState />)
  expect(screen.getByRole('status', { name: '加载中' })).toBeTruthy()
})
