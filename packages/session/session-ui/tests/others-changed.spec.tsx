// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, type Item } from '../src/model/conversation.ts'
import type { Plain } from '../src/model/plain.ts'
import { saveHearingOf } from '../src/model/save-hearing.ts'
import type { SessionWorkspaces } from '../src/model/session-workspaces.ts'
import { ItemView } from '../src/view/parts.tsx'
import { assistantEntry, plainEntry, userEntry } from './fixtures/frames.ts'

afterEach(cleanup)

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const AT = { workspace: 'wsp_1', instance: 'wsi_1' }

const file = (path: string, lines: Plain = [{ start: 9, count: 1 }], more: object = {}) => ({
  path,
  how: 'changed',
  lines,
  ...more,
})
const change = (id: string, files: readonly object[], more: object = {}) =>
  ({ id, ...AT, by: { kind: 'person' }, name: null, files, ...more }) as unknown as Plain

/** The reminder as it was put into the session, and what a step wrote as it took it. */
function told(at: number, input: string, changes: readonly Plain[]): readonly WireEntry[] {
  const message = {
    id: `msg_${input}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: 'b',
        visibility: { toHuman: true, toModel: true },
        text: 'The words of the reminder.',
      },
    ],
  }
  const source = { name: 'session.workspace-changes', label: 'x', role: 'system_reminder' }
  return [
    plainEntry(String(at), String(at), 'message.system_reminder', { message }),
    plainEntry(String(at + 1), String(at), 'intake.routed', {
      input,
      source,
      othersChanged: changes as Plain[],
    }),
  ]
}
const taken = (at: number, input: string): WireEntry =>
  plainEntry(String(at), String(at), 'message.delivered', {
    input,
    message: {
      id: `msg_${input}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: 'b', visibility: { toHuman: true, toModel: true }, text: 'x' }],
    },
  })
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

describe('人刚存上的文件旁写它什么时候会知道', () => {
  const saved = { ...AT, path: 'a.ts' }
  function page(isTouched: boolean) {
    const listeners = new Set<() => void>()
    const state = { entries: [] as readonly WireEntry[], run: { kind: 'running' } as object }
    const released = vi.fn()
    const driver = {
      getState: () => ({
        session: {
          kind: 'open',
          session: 'ses_a',
          run: state.run,
          content: mergeHistory(EMPTY_CONTENT, state.entries),
        },
      }),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      touchedFile: async () => isTouched,
    }
    const hearing = saveHearingOf({
      acquire: () => ({ driver, release: released }),
      peek: () => driver,
    } as unknown as SessionWorkspaces)
    const become = (next: Partial<typeof state>) => {
      Object.assign(state, next)
      for (const listener of listeners) listener()
    }
    return { hearing, become, released, listeners }
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))

  it('在跑写下一步，歇着写下一轮，取走后撤掉；存之前就取走过的不算', async () => {
    const { hearing, become, released, listeners } = page(true)
    const earlier = [...told(1, 'oc_0', [change('c0', [file('a.ts')])]), taken(3, 'oc_0')]
    become({ entries: earlier })
    const said: (string | null)[] = []
    hearing.begin(TENANT, 'ses_a', saved).saved(words => said.push(words))
    await settle()
    become({ run: { kind: 'idle' } })
    const put = [...earlier, ...told(10, 'oc_1', [change('c1', [file('a.ts')])])]
    become({ entries: put })
    become({ entries: put, run: { kind: 'running' } })
    become({ entries: [...put, taken(12, 'oc_1')] })
    expect(said).toEqual(['agent 下一步会知道', 'agent 下一轮会知道', 'agent 下一步会知道', null])
    expect(released).toHaveBeenCalledTimes(1)
    expect(listeners.size).toBe(0)
  })

  it('它没碰过的文件什么都不写；不再看着就不再说', async () => {
    const untouched = page(false)
    const said: (string | null)[] = []
    untouched.hearing.begin(TENANT, 'ses_a', saved).saved(words => said.push(words))
    await settle()
    expect(said).toEqual([])
    expect(untouched.released).toHaveBeenCalledTimes(1)
    const left = page(true)
    left.hearing.begin(TENANT, 'ses_a', saved).saved(words => said.push(words))()
    await settle()
    expect(said).toEqual([])
    expect(left.released).toHaveBeenCalledTimes(1)
  })
})
