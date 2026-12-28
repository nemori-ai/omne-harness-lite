// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Kept } from '@omne-harness/plugin-protocol'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createWear, memoryLookStore, type SkinNow } from '../src/looks.ts'
import type { Paint } from '../src/view/skin-colours.ts'
import { HELD_HOW, SkinPage, stateWords } from '../src/view/skin-page.tsx'
import type {
  PluginEffect,
  PluginEntry,
  PluginSnapshot,
  PluginView,
} from '../src/view/plugin-port.ts'
import { stubAnimation } from './support/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const entryOf = (name: string, title: string, description: string): PluginEntry => ({
  row: { name, enabled: true, origin: 'customized', summary: { title, description } },
  settings: [],
  asking: [],
  alwaysAsking: [],
  wanting: [],
  detail: { kind: 'read', asset: {} },
  action: { kind: 'none' },
})

const SEA = entryOf('sea', '深海', '深海：蓝的侧栏')
const INK = entryOf('ink', '墨', '墨：黑的字')

const NOTHING_DECLARED = { kind: 'read', holdings: [] } as const

function governanceOf(
  entries: readonly PluginEntry[],
  setEnabled: PluginView['setEnabled'] = () => undefined,
) {
  const snapshot: PluginSnapshot = {
    kind: 'read',
    assets: { kind: 'read', entries, partial: false },
  }
  const view: PluginView = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    read: () => undefined,
    openAsset: () => undefined,
    closeAsset: () => undefined,
    setEnabled,
    remove: () => undefined,
    confirmAsset: () => undefined,
    allowGates: () => undefined,
    close: () => undefined,
    Row: () => null,
  }
  return {
    open: () => view,
    openIndependent: () => ({
      subscribe: () => () => undefined,
      getSnapshot: () => NOTHING_DECLARED,
      close: () => undefined,
      Row: () => null,
    }),
  }
}

/** A wear the page reads, the way the loader settles it, and what the shell was told to wear. */
function wearWith(
  states: Readonly<Record<string, Kept>>,
  tokens: Readonly<Record<string, string>> = {},
) {
  const worn: (string | undefined)[] = []
  const wear = createWear({ wear: look => void worn.push(look), store: memoryLookStore() })
  wear.open('t')
  const settle = (next: Readonly<Record<string, Kept>>) =>
    act(() =>
      wear.settle(
        new Set(Object.keys(next)),
        new Map(Object.entries(next)),
        new Map(Object.keys(next).map(name => [name, { 'shell.app': tokens }])),
      ),
    )
  settle(states)
  return { wear, worn, settle }
}

const UP: Kept = { kind: 'loaded', version: 'v1' }
const QUIET: Paint = () => undefined

function shown(
  entries: readonly PluginEntry[],
  states: Readonly<Record<string, Kept>>,
  paint: Paint = QUIET,
  setEnabled?: PluginView['setEnabled'],
) {
  const worn = wearWith(states)
  render(
    <SkinPage
      governance={governanceOf(entries, setEnabled)}
      tenant="t"
      pointAt={undefined}
      go={() => undefined}
      wear={worn.wear}
      paint={paint}
    />,
  )
  return worn
}

const rowOf = (title: string): HTMLElement => {
  const row = screen.getByRole('radio', { name: title }).closest('li')
  if (row === null) throw new Error(`no row for ${title}`)
  return row
}

describe('the page of the skins', () => {
  it('is one list: the look it shipped with, then each skin once by its title, each with a radio to wear it (UR-0591, UR-0328)', () => {
    shown([INK, SEA], { ink: UP, sea: UP })
    expect(screen.getAllByRole('radio').map(each => each.getAttribute('aria-label'))).toEqual([
      '自带的样子',
      '墨',
      '深海',
    ])
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(screen.getAllByText('深海')).toHaveLength(1)
    expect(within(rowOf('深海')).getByText('深海：蓝的侧栏')).toBeDefined()
  })

  it('lists a skin the loader has from elsewhere too, to wear; it has no details to open', () => {
    shown([SEA], { sea: UP, dev: UP })
    expect(screen.getAllByRole('radio').map(each => each.getAttribute('aria-label'))).toEqual([
      '自带的样子',
      '深海',
      'dev',
    ])
    expect(within(rowOf('dev')).queryByRole('button', { name: /dev/u })).toBeNull()
  })

  it('marks the look it shipped with in use while no skin is worn, chosen or not (UR-0330)', () => {
    shown([INK, SEA], { ink: UP, sea: UP })
    expect(screen.getByText(/选一套，整个界面一起换/u)).toBeDefined()
    expect(within(rowOf('自带的样子')).getByText('在用')).toBeDefined()
    expect(within(rowOf('深海')).queryByText('在用')).toBeNull()
  })

  it('wears a skin from its radio and marks it in use; the look it shipped with is no longer', () => {
    const t = shown([INK, SEA], { ink: UP, sea: UP })
    act(() => void fireEvent.click(screen.getByRole('radio', { name: '深海' })))
    expect(t.worn.at(-1)).toBe('sea')
    expect(within(rowOf('深海')).getByText('在用')).toBeDefined()
    expect(within(rowOf('自带的样子')).queryByText('在用')).toBeNull()
  })

  it('takes the look it shipped with off a press on its words, which stand as the other rows stand (UR-0722)', () => {
    const t = shown([INK, SEA], { ink: UP, sea: UP })
    act(() => void fireEvent.click(screen.getByRole('radio', { name: '深海' })))
    expect(t.worn.at(-1)).toBe('sea')
    act(() => void fireEvent.click(within(rowOf('自带的样子')).getByText('自带的样子')))
    expect(t.worn.at(-1)).toBeUndefined()
    expect(within(rowOf('自带的样子')).getByText('在用')).toBeDefined()
    const builtIn = rowOf('自带的样子').querySelector('.list-reading-row')
    expect(builtIn?.children[1]?.className).toBe('list-reading-row-body')
    expect(builtIn?.lastElementChild?.className).toBe('list-reading-row-time')
  })

  it('opens the details of a skin from the body of its row, which say nothing of one that is up', () => {
    shown([INK, SEA], { ink: UP, sea: UP })
    act(() => void fireEvent.click(within(rowOf('深海')).getByRole('button')))
    expect(screen.getByRole('heading', { name: '深海' })).toBeDefined()
    expect(screen.queryByText('装上了，没在穿。')).toBeNull()
    expect(screen.queryByText('设置与权限')).toBeNull()
  })

  it.each<[string, Kept, string]>([
    [
      'failed on a colour the interface does not know',
      {
        kind: 'failed',
        version: 'v1',
        reason:
          'shell.tokens shell.app: --kami-accent is not a token of the interface. OmneExtensionPoints show shell.tokens lists them all.',
      },
      '它改的颜色名 --kami-accent 应用不认，整套没有生效。',
    ],
    [
      'failed for another reason',
      { kind: 'failed', version: 'v1', reason: 'member 1 (shell.piece figure): threw' },
      '没装上，整套没有生效。原因写在它的详情里。',
    ],
    [
      'waiting for a part',
      { kind: 'waiting', version: 'v1', lacks: [{ kind: 'reference', name: 's1parts.box' }] },
      '在等部位 s1parts.box 出现（由别的插件带来），出现了自己装上。',
    ],
    ['held', { kind: 'held', version: 'v1' }, '连着两次让应用起不来，已经停掉。'],
  ])(
    'says in one Chinese sentence on its row when it %s, and cannot be worn (UR-0331, UR-0701, UR-0702)',
    (_, state, words) => {
      shown([SEA], { sea: state })
      expect(within(rowOf('深海')).getByText(words)).toBeDefined()
      expect(screen.getByRole('radio', { name: '深海' }).hasAttribute('disabled')).toBe(true)
    },
  )

  it('keeps the words of the loader for the details, folded', () => {
    const reason = 'member 1 (shell.piece figure): threw'
    shown([SEA], { sea: { kind: 'failed', version: 'v1', reason } })
    act(() => void fireEvent.click(within(rowOf('深海')).getByRole('button')))
    expect(screen.getByText('详情')).toBeDefined()
  })

  it('says at the top which skins were held, what happened and how to try again (UR-0704)', () => {
    shown([INK, SEA], {
      ink: { kind: 'held', version: 'v1' },
      sea: { kind: 'held', version: 'v1' },
    })
    const notice = screen.getByRole('status')
    expect(notice.textContent).toBe(`这几套连着两次让应用起不来，已经停掉：墨、深海。${HELD_HOW}。`)
  })

  it('flags a skin whose action colour reads as a reserved one, with what was measured in its details', () => {
    const amber = { r: 223, g: 191, b: 135 }
    const gold = { r: 216, g: 187, b: 128 }
    const blue = { r: 30, g: 60, b: 120 }
    const paint: Paint = (value, scheme) =>
      scheme === 'light'
        ? blue
        : value.includes('caution')
          ? amber
          : value.includes('danger')
            ? blue
            : gold
    const worn = wearWith({ sea: UP }, { '--omne-accent': 'light-dark(#123, #d8bb80)' })
    render(
      <SkinPage
        governance={governanceOf([SEA])}
        tenant="t"
        pointAt={undefined}
        go={() => undefined}
        wear={worn.wear}
        paint={paint}
      />,
    )
    expect(within(rowOf('深海')).getByText('颜色像「等你」的琥珀')).toBeDefined()
    act(() => void fireEvent.click(within(rowOf('深海')).getByRole('button')))
    expect(
      screen.getByText(/深色下 shell\.app 的动作色 #d8bb80 离「等你」的琥珀 #dfbf87 太近/u),
    ).toBeDefined()
  })
})

const TOKENS = { point: 'shell.tokens', key: 'shell.app', id: null, pointTitle: '令牌' } as const
const LOOK_ONLY: PluginEffect = {
  places: [
    {
      ...TOKENS,
      side: 'client',
      category: null,
      categoryTitle: null,
      standing: 'in effect',
      says: '',
    },
  ],
  advice: null,
  disable: [{ ...TOKENS, mark: '-', of: null, says: '' }],
  remove: [{ ...TOKENS, mark: '-', of: null, says: '' }],
}
const DRESSED: PluginEntry = { ...SEA, detail: { kind: 'read', asset: { effect: LOOK_ONLY } } }

describe('turning a skin off', () => {
  it('worn, asks first and says the interface goes back to the look it shipped with, nothing of tools or settings', () => {
    const setEnabled = vi.fn()
    shown([DRESSED, INK], { sea: UP, ink: UP }, QUIET, setEnabled)
    act(() => void fireEvent.click(screen.getByRole('radio', { name: '深海' })))
    act(() => void fireEvent.click(within(rowOf('深海')).getByRole('button')))
    fireEvent.click(screen.getByRole('switch', { name: '启用「深海」' }))
    const panel = screen.getByRole('dialog').textContent
    expect(panel).toContain('正穿着这一套：关掉后界面回到自带的样子。')
    expect(panel).toContain('再启用时原样回来。')
    expect(panel).not.toContain('工具')
    expect(panel).not.toContain('设置与权限')
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('not worn, has nothing to warn of: the switch turns it off at once', () => {
    const setEnabled = vi.fn()
    shown([DRESSED, INK], { sea: UP, ink: UP }, QUIET, setEnabled)
    act(() => void fireEvent.click(screen.getByRole('radio', { name: '墨' })))
    act(() => void fireEvent.click(within(rowOf('深海')).getByRole('button')))
    fireEvent.click(screen.getByRole('switch', { name: '启用「深海」' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(setEnabled.mock.calls).toEqual([['sea', false]])
  })
})

describe('what a row says of a skin', () => {
  const now = (state: SkinNow['state']): SkinNow => ({ name: 'sea', state, tokens: {} })
  it('says nothing of one that is up, and of one loading whether it was chosen', () => {
    expect(stateWords(now('loaded'), false)).toBe('')
    expect(stateWords(now('loading'), true)).toBe('正在装，装上就换。')
    expect(stateWords(now('loading'), false)).toBe('正在装。')
  })

  it('says where a drawing of the skin worn threw and the built-in is drawn instead (UR-0331)', () => {
    const fell: SkinNow = { ...now('loaded'), fell: [{ point: 'shell.piece', key: 'figure' }] }
    expect(stateWords(fell, false)).toBe('形没有生效：画法出错，那里画的是自带的。')
  })
})
