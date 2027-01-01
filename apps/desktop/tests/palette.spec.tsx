// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { RESERVED_CHORDS, chordLabel } from '@omne-harness/shell-contract'
import { sizeActions } from '../src/page/shell/layout-actions.ts'
import { afterOthersShut, keyItems } from '../src/page/shell/palette.tsx'
import { setup } from './support/shell-setup.tsx'

beforeAll(() => {
  Object.assign(Element.prototype, {
    scrollIntoView: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})

afterEach(cleanup)

const ran: string[] = []
const acting = defineUiModule({
  name: 'acting',
  needs: {},
  apply(shell) {
    shell.contribute('pages', {
      id: 'first',
      title: '对话',
      order: 0,
      icon: 'conversation',
      render: () => <button type="button">正文里的键</button>,
    })
    shell.contribute('actions', {
      id: 'demo.stop',
      title: '停止这一轮',
      group: '这一轮',
      kind: 'control',
      order: 0,
      keys: [{ chord: 'Mod+.', layer: 'global' }],
      available: () => true,
      run: () => void ran.push('demo.stop'),
    })
    shell.contribute('actions', {
      id: 'demo.retry',
      title: '重试失败的那一轮',
      group: '这一轮',
      kind: 'control',
      order: 1,
      available: () => '没有可以重试的一轮',
      run: () => void ran.push('demo.retry'),
    })
    shell.contribute('actions', {
      id: 'slash-command.model',
      title: '换模型',
      group: '系统命令',
      kind: 'command',
      order: 2,
      slash: '/model',
      available: () => true,
      run: () => void ran.push('slash-command.model'),
    })
  },
})

const press = (key: string, code: string, held: KeyboardEventInit = {}) =>
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...held }),
    )
  })
const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
const palette = () => screen.queryByRole('listbox', { name: '命令面板' })

describe('the command palette (C15)', () => {
  it('opens on Mod+K, shuts on it again, and gives the focus back to where it was', async () => {
    await setup({ login: 'signed-in', modules: [acting] })
    const origin = screen.getByRole('button', { name: '正文里的键' })
    act(() => origin.focus())
    press('k', 'KeyK', mod)
    expect(palette()).not.toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: '找一条命令' }))
    press('k', 'KeyK', mod)
    expect(palette()).toBeNull()
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(document.activeElement).toBe(origin)
  })

  it('lists each action with its key or slash form; one that cannot run is grey with its reason and does not run', async () => {
    ran.length = 0
    await setup({ login: 'signed-in', modules: [acting] })
    press('k', 'KeyK', mod)
    const rows = screen.getAllByRole('option')
    const row = (title: string) => rows.find(each => each.textContent?.startsWith(title))!
    expect(row('停止这一轮').querySelector('kbd')?.textContent).toMatch(/⌘\.|Ctrl\+\./u)
    expect(row('换模型').querySelector('kbd')?.textContent).toBe('/model')
    expect(row('重试失败的那一轮').getAttribute('aria-disabled')).toBe('true')
    expect(row('重试失败的那一轮').textContent).toContain('没有可以重试的一轮')
    act(() => void fireEvent.mouseDown(row('重试失败的那一轮')))
    expect(ran).toEqual([])
    act(() => void fireEvent.mouseDown(row('停止这一轮')))
    expect(ran).toEqual(['demo.stop'])
    expect(palette()).toBeNull()
  })

  it('an action that throws when asked whether it can run is one that cannot: grey in the palette, off the table of keys, its key does nothing, and the shell holds one record of it', async () => {
    let throws = true
    const broken = defineUiModule({
      name: 'broken',
      needs: {},
      apply(shell) {
        shell.contribute('actions', {
          id: 'demo.broken',
          title: '坏掉的动作',
          group: '这一轮',
          kind: 'control',
          order: 3,
          keys: [{ chord: 'Mod+.', layer: 'global' }],
          available: () => {
            if (throws) throw new Error('no session to ask')
            return true
          },
          run: () => void ran.push('demo.broken'),
        })
      },
    })
    ran.length = 0
    const { service } = await setup({ login: 'signed-in', modules: [broken] })
    const row = () =>
      screen.getAllByRole('option').find(each => /坏掉的动作/u.test(each.textContent))
    press('.', 'Period', mod)
    press('k', 'KeyK', mod)
    expect(row()?.getAttribute('aria-disabled')).toBe('true')
    expect(row()?.textContent).toContain('它出了错，此刻不能用')
    press('k', 'KeyK', mod)
    press('/', 'Slash', mod)
    expect(screen.getByText('任何地方')).not.toBeNull()
    expect(screen.queryByText('坏掉的动作')).toBeNull()
    press('/', 'Slash', mod)
    expect(ran).toEqual([])
    const told = () => service.described().troubles.filter(each => each.point === 'shell.actions')
    expect(told()).toMatchObject([
      { id: 'demo.broken', given: 'Error: no session to ask', moment: 'event' },
    ])
    throws = false
    press('.', 'Period', mod)
    expect(ran).toEqual(['demo.broken'])
  })

  it('the key and the palette run the same action', async () => {
    ran.length = 0
    await setup({ login: 'signed-in', modules: [acting] })
    act(() => screen.getByRole('button', { name: '正文里的键' }).focus())
    press('.', 'Period', mod)
    press('k', 'KeyK', mod)
    fireEvent.change(screen.getByRole('combobox', { name: '找一条命令' }), {
      target: { value: '停止' },
    })
    press('Enter', 'Enter')
    expect(ran).toEqual(['demo.stop', 'demo.stop'])
  })
})

describe('the account changes the keys (C16)', () => {
  it('a key changed in the keymap runs the action, and the key it came with no longer does', async () => {
    ran.length = 0
    const changed = defineUiModule({
      name: 'changed',
      needs: {},
      apply(shell) {
        shell.personKeys({
          changes: () => ({ 'demo.stop': 'Mod+Shift+S' }),
          subscribe: () => () => undefined,
        })
      },
    })
    await setup({ login: 'signed-in', modules: [acting, changed] })
    act(() => screen.getByRole('button', { name: '正文里的键' }).focus())
    press('.', 'Period', mod)
    expect(ran).toEqual([])
    press('S', 'KeyS', { ...mod, shiftKey: true })
    expect(ran).toEqual(['demo.stop'])
  })
})

describe('the keys of this moment (C15)', () => {
  it('? on the page lists the keys by layer, with the keys that are not commands', async () => {
    await setup({ login: 'signed-in', modules: [acting] })
    act(() => screen.getByRole('button', { name: '正文里的键' }).focus())
    press('?', 'Slash', { shiftKey: true })
    const list = screen.getByRole('region', { name: '此刻能按的键' })
    const groups = [...list.querySelectorAll('[role="list"]')].map(g =>
      g.getAttribute('aria-label'),
    )
    expect(groups).toContain('任何地方')
    expect(groups).toContain('不是命令的键')
    expect(list.textContent).toContain('停止这一轮')
    expect(list.textContent).not.toContain('重试失败的那一轮')
    expect(list.textContent).toContain('输入框里换行')
  })

  it('is a table to read: no row is chosen, ↓ and Enter choose nothing, and Mod+/ again shuts it (UR-0452)', async () => {
    await setup({ login: 'signed-in', modules: [acting] })
    act(() => screen.getByRole('button', { name: '正文里的键' }).focus())
    press('/', 'Slash', mod)
    const list = screen.getByRole('region', { name: '此刻能按的键' })
    const chosen = () => list.querySelectorAll('[aria-selected="true"], .is-selected').length
    expect(chosen()).toBe(0)
    expect(screen.queryAllByRole('option')).toEqual([])
    press('ArrowDown', 'ArrowDown')
    press('Enter', 'Enter')
    expect(chosen()).toBe(0)
    expect(screen.getByRole('region', { name: '此刻能按的键' })).toBe(list)
    press('/', 'Slash', mod)
    expect(screen.queryByRole('region', { name: '此刻能按的键' })).toBeNull()
  })
})

describe('速查里一件事一行（UR-0092）', () => {
  const sizes = sizeActions({ current: () => 'medium', set: () => undefined })
  const items = keyItems(sizes, true)

  it('同一层里一个动作的等价键并在一行，键名都是符号；外层已有的不在浮层一节再列', () => {
    const bigger = items.filter(item => item.title === '字号大一档')
    expect(bigger.map(item => [item.group, item.hint])).toEqual([['任何地方', '⌘= ⌘⇧= ⌘+']])
  })

  it('任何地方在前，不是命令的键在后', () => {
    const groups = [...new Set(items.map(item => item.group))]
    expect(groups).toEqual(['任何地方', '不是命令的键'])
  })

  it('不是命令的键逐项列出保留键表', () => {
    const listed = items
      .filter(item => item.group === '不是命令的键')
      .flatMap(item => item.hint?.split(' ') ?? [])
    for (const chord of RESERVED_CHORDS) expect(listed).toContain(chordLabel(chord, true))
  })
})

describe('命令面板一次只有一层（UR-0090）', () => {
  it('别处开着菜单时，先像在它外面按一下那样把它关上，它走了面板才开；没有别的层时立刻开', () => {
    const frames: FrameRequestCallback[] = []
    const asked = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    document.body.append(menu)
    const pressed: EventTarget[] = []
    const outside = (event: Event): void => {
      pressed.push(event.target!)
      menu.remove()
    }
    document.addEventListener('pointerdown', outside)
    let opened = 0
    afterOthersShut(() => (opened += 1))
    expect(pressed).toEqual([document.body])
    expect(opened).toBe(0)
    frames.shift()?.(0)
    expect(opened).toBe(0)
    frames.shift()?.(0)
    expect(opened).toBe(1)
    afterOthersShut(() => (opened += 1))
    expect(opened).toBe(2)
    expect(pressed).toHaveLength(1)
    document.removeEventListener('pointerdown', outside)
    asked.mockRestore()
  })
})
