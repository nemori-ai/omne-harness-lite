// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, type Item } from '../src/model/conversation.ts'
import type { SessionWorkspaces } from '../src/model/session-workspaces.ts'
import { ToldFilesOpened, type ToldFileOpener } from '../src/view/others-changed.tsx'
import { ItemView } from '../src/view/parts.tsx'
import './fixtures/dom.ts'
import { assistantEntry, userEntry } from './fixtures/frames.ts'
import { change, file, taken, told } from './fixtures/told-entries.ts'

afterEach(cleanup)

const itemsOf = (entries: readonly WireEntry[]): readonly Item[] =>
  conversationItems(mergeHistory(EMPTY_CONTENT, entries), false)
const shown = (entries: readonly WireEntry[]): string => {
  const { container } = render(
    <>
      {itemsOf(entries)
        .filter(({ kind }) => kind === 'others-changed')
        .map(item => (
          <ItemView key={item.key} item={item} />
        ))}
    </>,
  )
  return container.textContent ?? ''
}

describe('agent 感知到别人改了什么', () => {
  it('画在它取走提醒的地方，写谁、哪个文件、第几行，不出提醒的原文', () => {
    const entries = [
      userEntry('1', '1', '加一个优惠券'),
      ...told(10, 'oc_1', [change('c1', [file('src/cart.ts')])]),
      assistantEntry('12', '12', '好'),
      taken(13, 'oc_1'),
    ]
    expect(itemsOf(entries).map(({ kind }) => kind)).toEqual([
      'message',
      'message',
      'others-changed',
    ])
    expect(shown(entries)).toBe('agent 感知到：你改了 src/cart.ts 第 10 行')
    expect(document.body.textContent).not.toContain('The words')
  })

  it('它还没取走时不画；同一处改动再送一次也只画一次', () => {
    const first = told(10, 'oc_1', [change('c1', [file('a.ts')])])
    expect(shown(first)).toBe('')
    cleanup()
    const again = [
      ...first,
      taken(13, 'oc_1'),
      taken(20, 'oc_1'),
      ...told(30, 'oc_2', [change('c1', [file('a.ts')]), change('c2', [file('b.ts')])]),
      taken(33, 'oc_2'),
    ]
    const items = itemsOf(again).filter(({ kind }) => kind === 'others-changed')
    expect(items).toHaveLength(2)
    expect(shown(again)).toBe(
      'agent 感知到：你改了 a.ts 第 10 行agent 感知到：你改了 b.ts 第 10 行',
    )
  })

  it('一处改动分两次告诉它，后说的那个文件也画出来', () => {
    const entries = [
      ...told(10, 'oc_1', [change('c1', [file('a.ts')])]),
      taken(13, 'oc_1'),
      ...told(20, 'oc_2', [change('c1', [file('b.ts')])]),
      taken(23, 'oc_2'),
    ]
    expect(shown(entries)).toBe(
      'agent 感知到：你改了 a.ts 第 10 行agent 感知到：你改了 b.ts 第 10 行',
    )
  })

  it.each([
    [{ by: { kind: 'unknown' } }, file('a.ts', null), 'a.ts 变了'],
    [{ by: { kind: 'agent', session: 's' } }, file('a.ts'), '另一个会话改了 a.ts 第 10 行'],
    [{ by: { kind: 'participant' } }, file('a.ts', null), '另一位参与者改了 a.ts'],
    [{ name: 'shop' }, file('a.ts'), '你改了 shop · a.ts 第 10 行'],
    [
      {},
      file('a.ts', [
        { start: 1, count: 1 },
        { start: 5, count: 3 },
        { start: 9, count: 0 },
      ]),
      '你改了 a.ts 第 2、6–8 行',
    ],
    [{}, file('a.ts', [{ start: 9, count: 0 }]), '你改了 a.ts，删了第 9 行后面的几行'],
    [{}, file('a.ts', [{ start: 0, count: 0 }]), '你改了 a.ts，删了开头几行'],
    [{}, file('a.ts', null, { how: 'removed' }), '你删了 a.ts'],
    [{}, file('b.ts', null, { how: 'moved', from: 'a.ts' }), '你把 a.ts 移到了 b.ts'],
    [{ by: { kind: 'unknown' } }, file('a.ts', null, { how: 'removed' }), 'a.ts 不在了'],
    [{ by: { kind: 'unknown' } }, file('a.ts', null, { how: 'returned' }), 'a.ts 又放回来了'],
    [{ name: 'shop' }, file('a.ts', null, { how: 'returned' }), '你把 shop · a.ts 又放回来了'],
  ])('%#：%o', (more, one, words) => {
    const entries = [...told(10, 'oc_1', [change('c1', [one], more)]), taken(12, 'oc_1')]
    expect(shown(entries)).toBe(`agent 感知到：${words}`)
  })

  it('几处合成一条：写第一处与一共几处，按一下原地逐处展开', () => {
    const entries = [
      ...told(10, 'oc_1', [
        change('c1', [file('a.ts'), file('b.ts')]),
        change('c2', [file('c.ts')]),
      ]),
      taken(12, 'oc_1'),
    ]
    expect(shown(entries)).toBe('agent 感知到：你改了 a.ts 第 10 行等 3 处')
    const more = screen.getByRole('button', { name: '等 3 处' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      '你改了 b.ts 第 10 行',
      '你改了 c.ts 第 10 行',
    ])
  })
})

describe('点它里面的文件名', () => {
  function page(open: ToldFileOpener['open']) {
    const entries = [
      ...told(10, 'oc_1', [
        change('c1', [file('a.ts'), file('b.ts', null, { how: 'returned' })]),
        change('c2', [file('c.ts', null, { how: 'removed' })]),
      ]),
      taken(12, 'oc_1'),
    ]
    const driver = { getState: () => ({ session: { kind: 'open', session: 'ses_a' } }) }
    const opener = { open }
    render(
      <ToldFilesOpened
        opener={{ get: () => opener, subscribe: () => () => undefined }}
        workspaces={{ peek: () => driver } as unknown as SessionWorkspaces}
        scope="t"
      >
        {itemsOf(entries).map(item => (
          <ItemView key={item.key} item={item} />
        ))}
      </ToldFilesOpened>,
    )
    fireEvent.click(screen.getByRole('button', { name: '等 3 处' }))
  }
  const notices = () =>
    [...document.querySelectorAll('[data-inline-notice]')].map(each => each.textContent)

  it('打得开就打开；打不开就在这一行下面写原因，再点一次重新来', async () => {
    const answers = ['打不开 a.ts：它已经不在了。', null]
    const asked: string[] = []
    page(async (_at, { path }) => {
      asked.push(path)
      return answers.shift() ?? null
    })
    fireEvent.click(screen.getByRole('button', { name: 'a.ts' }))
    expect(await screen.findByText('打不开 a.ts：它已经不在了。')).toBeTruthy()
    expect(notices()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'a.ts' }))
    expect(notices()).toEqual([])
    await Promise.resolve()
    expect([asked, notices()]).toEqual([['a.ts', 'a.ts'], []])
  })

  it('放回来的点得开，删掉的点不开；先问的那一个答得晚，不盖掉后来的', async () => {
    const waiting = new Map<string, (said: string | null) => void>()
    page((_at, { path }) => new Promise(resolve => waiting.set(path, resolve)))
    expect(screen.queryByRole('button', { name: 'c.ts' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'a.ts' }))
    fireEvent.click(screen.getByRole('button', { name: 'b.ts' }))
    const answers = (path: string) =>
      act(async () => {
        waiting.get(path)!(`打不开 ${path}：连不上服务。`)
        await new Promise(resolve => setTimeout(resolve, 0))
      })
    await answers('b.ts')
    await answers('a.ts')
    expect(notices()).toEqual(['打不开 b.ts：连不上服务。'])
  })
})
