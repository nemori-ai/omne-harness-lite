// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ActionItem } from '@omne-harness/shell-contract'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { KeyBindings, type PreferencePort } from '../src/model/bindings.ts'
import { KeysPage } from '../src/view/keys-page.tsx'

beforeAll(() => {
  Object.assign(Element.prototype, {
    scrollIntoView: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})

afterEach(cleanup)

const action = (
  id: string,
  title: string,
  kind: ActionItem['kind'],
  chord?: string,
  rest: Partial<ActionItem> = {},
): ActionItem => ({
  id,
  title,
  group: 'g',
  kind,
  order: 0,
  ...(chord === undefined ? {} : { keys: [{ chord, layer: 'global' as const }] }),
  available: () => true,
  run: () => undefined,
  ...rest,
})

const ACTIONS: readonly ActionItem[] = [
  action('session.stop', '停止这一轮', 'control', 'Mod+.'),
  action('session.retry', '重试失败的那一轮', 'control', undefined, {
    available: () => '没有可以重试的一轮',
  }),
  action('shell.sidebar', '展开或收起侧栏', 'ui', 'Mod+B'),
  action('slash-command.system:model', '换模型', 'command', undefined, {
    group: '系统命令',
    slash: '/model',
  }),
  action('slash-command.skill:review', '评审', 'command', undefined, {
    group: 'Skill',
    slash: '/review',
  }),
]

const NO_KEYS = {}

function page(given: Readonly<Record<string, string>> = NO_KEYS, actions = ACTIONS) {
  const written: string[] = []
  let revision = 0
  const port: PreferencePort = {
    read: async () => ({ kind: 'read', value: null, revision: String(revision) }),
    write: async (_name, value) => {
      written.push(value)
      revision += 1
      return { kind: 'written', revision: String(revision) }
    },
  }
  const bindings = new KeyBindings(port, { read: () => null, write: () => undefined }, 'keys.mac')
  render(
    <KeysPage
      actions={{ items: () => actions, subscribe: () => () => undefined }}
      bindings={bindings}
      keys={{ now: () => given, subscribe: () => () => undefined }}
      mac
    />,
  )
  return { written, bindings }
}

const row = (title: string) => screen.getByRole('cell', { name: title }).closest('tr')!
const press = async (key: string, code: string, held: KeyboardEventInit = {}) =>
  act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...held }),
    )
    await Promise.resolve()
  })

describe('the page of commands and keys (C16)', () => {
  it('says nothing under the title while the keys are kept on the account; says why when they are not', async () => {
    const { bindings } = page()
    const header = () => screen.getByRole('heading', { name: '命令与快捷键' }).parentElement!
    expect(header().textContent).toBe('命令与快捷键')
    await act(async () => void (await bindings.change({ 'session.stop': 'Mod+J' })))
    expect(header().textContent).toBe('命令与快捷键')
    cleanup()
    const alone = new KeyBindings(
      undefined,
      { read: () => null, write: () => undefined },
      'keys.mac',
    )
    render(
      <KeysPage
        actions={{ items: () => ACTIONS, subscribe: () => () => undefined }}
        bindings={alone}
        keys={{ now: () => NO_KEYS, subscribe: () => () => undefined }}
        mac
      />,
    )
    await act(async () => void (await alone.change({ 'session.stop': 'Mod+J' })))
    expect(screen.getByText('读不到账号，改动只存在这台机器上')).toBeTruthy()
  })

  it('lists every command but the Skills by group: name, what it does, slash form and key; not whether it can run here', () => {
    page()
    const groups = screen.getAllByRole('rowgroup').map(group => group.getAttribute('aria-label'))
    expect(groups).toEqual(['系统命令', '提示词命令', '控制', '界面动作'])
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(screen.queryByText('评审')).toBeNull()
    expect(row('停止这一轮').textContent).toContain('/stop')
    expect(row('停止这一轮').textContent).toContain('⌘.')
    expect(row('重试失败的那一轮').textContent).not.toContain('没有可以重试的一轮')
    expect(screen.queryByText('能用')).toBeNull()
    expect(row('换模型').textContent).toContain('/model')
    expect(within(row('换模型')).queryByRole('button', { name: '改键' })).toBeNull()
    expect(row('重试失败的那一轮').cells[2]?.textContent).toContain('未设')
    const caps = [...row('停止这一轮').querySelectorAll('kbd')].map(cap => cap.textContent)
    expect(caps).toEqual(['⌘', '.'])
  })

  it('finds by the slash form or what it does; a group with nothing found goes, and nothing at all is said', () => {
    page()
    const field = screen.getByLabelText('按命令或做什么找')
    const groups = () =>
      screen.queryAllByRole('rowgroup').map(group => group.getAttribute('aria-label'))
    fireEvent.change(field, { target: { value: ' /STOP ' } })
    expect(groups()).toEqual(['控制'])
    expect(screen.getAllByRole('cell', { name: /停止|重试/u })).toHaveLength(1)
    fireEvent.change(field, { target: { value: '侧栏' } })
    expect(groups()).toEqual(['界面动作'])
    fireEvent.change(field, { target: { value: '没有这样的' } })
    expect(groups()).toEqual([])
    expect(screen.getByText('没有找到「没有这样的」。')).toBeTruthy()
    fireEvent.change(field, { target: { value: '' } })
    expect(groups()).toEqual(['系统命令', '提示词命令', '控制', '界面动作'])
  })

  it('with no session open the two groups of commands stay, each saying why it lists none', () => {
    page(
      NO_KEYS,
      ACTIONS.filter(each => each.kind !== 'command'),
    )
    const groups = screen.getAllByRole('rowgroup').map(group => group.getAttribute('aria-label'))
    expect(groups).toEqual(['系统命令', '提示词命令', '控制', '界面动作'])
    for (const name of ['系统命令', '提示词命令'])
      expect(screen.getByRole('rowgroup', { name }).textContent).toContain(
        '打开一段会话才列得出：这一组的命令随会话而定',
      )
  })

  it('a row takes the next key; the change is marked, saved to the account, and can be put back', async () => {
    const { written } = page()
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    const waiting = row('停止这一轮').querySelector<HTMLElement>('[data-waiting="true"]')
    expect(waiting?.textContent).toBe('按新键…（Esc 放弃）')
    expect(waiting?.style.visibility).toBe('visible')
    expect(waiting?.previousElementSibling).toHaveProperty('style.visibility', 'hidden')
    expect(row('停止这一轮').getAttribute('aria-busy')).toBe('true')
    expect(document.querySelector('[data-inline-notice]')).toBeNull()
    await press('S', 'KeyS', { metaKey: true, shiftKey: true })
    expect(row('停止这一轮').textContent).toContain('⌘⇧S')
    expect(row('停止这一轮').textContent).toContain('改过')
    expect(written.at(-1)).toBe('{"session.stop":"Mod+Shift+S"}')
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '恢复缺省' }))
    await act(async () => void (await Promise.resolve()))
    expect(row('停止这一轮').textContent).toContain('⌘.')
    expect(written.at(-1)).toBe('{}')
  })

  it('refuses a key of the system and a key that types, saying why; Escape gives up', async () => {
    const { written } = page()
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    await press('c', 'KeyC', { metaKey: true })
    expect(screen.getByText('⌘C 是系统或编辑的键，不能绑')).toBeTruthy()
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    await press('s', 'KeyS')
    expect(screen.getByText(/不带修饰键的字符键会挡住打字/u)).toBeTruthy()
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    await press('Escape', 'Escape')
    expect(document.querySelector('[data-waiting="true"]')).toBeNull()
    expect(written).toEqual([])
  })

  it('a key another command holds says whom by its title, and swapping gives that one the old key', async () => {
    const { written } = page()
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    await press('b', 'KeyB', { metaKey: true })
    const told = screen.getByText('和「展开或收起侧栏」撞了').closest('tr')!
    expect(told.previousElementSibling).toBe(row('停止这一轮'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '换过来' })))
    expect(written.at(-1)).toBe('{"session.stop":"Mod+B","shell.sidebar":"Mod+."}')
    expect(document.activeElement).toBe(
      within(row('停止这一轮')).getByRole('button', { name: '改键' }),
    )
    expect(row('展开或收起侧栏').textContent).toContain('⌘.')
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: '全部恢复缺省' })),
    )
    expect(written.at(-1)).not.toBe('{}')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '取消' })))
    expect(row('展开或收起侧栏').textContent).toContain('⌘.')
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: '全部恢复缺省' })),
    )
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: '恢复 2 处改过的键' })),
    )
    expect(written.at(-1)).toBe('{}')
  })

  it('全部恢复缺省 cannot be pressed while no key is changed', () => {
    page()
    expect(
      (screen.getByRole('button', { name: '全部恢复缺省' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('a key pressed to look it up names what holds it', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: '按一个键查它绑在哪' }))
    await press('b', 'KeyB', { metaKey: true })
    expect(screen.getByText('⌘B：展开或收起侧栏')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '按一个键查它绑在哪' }))
    await press('j', 'KeyJ', { metaKey: true })
    expect(screen.getByText('⌘J：没有绑到任何命令')).toBeTruthy()
  })

  it('spells a key for a screen reader, not in glyphs', () => {
    page()
    const key = row('停止这一轮').cells[2]!
    expect(key.querySelector('[aria-hidden="true"]')?.textContent).toBe('⌘.')
    expect(key.querySelector('.sr-only')?.textContent).toBe('Command .')
  })
})

describe('the page shows the keys a plugin gives (FE-I74)', () => {
  it('shows the key a plugin gives an action, judges a new key against it, and the person key stands above it', async () => {
    const { written } = page({ 'shell.sidebar': 'Mod+Shift+J' })
    expect(row('展开或收起侧栏').textContent).toContain('⌘⇧J')
    expect(row('展开或收起侧栏').textContent).not.toContain('改过')
    fireEvent.click(within(row('停止这一轮')).getByRole('button', { name: '改键' }))
    await press('J', 'KeyJ', { metaKey: true, shiftKey: true })
    expect(screen.getByText('和「展开或收起侧栏」撞了')).toBeTruthy()
    expect(written).toEqual([])
    fireEvent.click(within(row('展开或收起侧栏')).getByRole('button', { name: '改键' }))
    await press('K', 'KeyK', { metaKey: true, shiftKey: true })
    expect(row('展开或收起侧栏').textContent).toContain('⌘⇧K')
    expect(written.at(-1)).toBe('{"shell.sidebar":"Mod+Shift+K"}')
  })
})
