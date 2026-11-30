// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { memberName } from '@omne-harness/plugin-protocol'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PluginPage } from '../src/view/plugin-page.tsx'
import type { KeptAmount, KeptCleared, KeptDataFace } from '../src/view/kept-data.ts'
import type {
  DeclaredSettings,
  PluginDetail,
  PluginEffect,
  PluginEntry,
  PluginSnapshot,
  PluginView,
} from '../src/view/plugin-port.ts'
import { stubAnimation } from './support/dom-stubs.ts'

const TAKEN = {
  of: null,
  point: 'tool.tools',
  key: 'wordcount',
  id: null,
  says: '',
  pointTitle: '工具',
}
const EFFECT: PluginEffect = {
  places: [
    {
      point: 'tool.tools',
      key: 'wordcount',
      id: null,
      side: 'server',
      category: 'tool',
      categoryTitle: '工具',
      standing: 'in effect',
      says: '',
      pointTitle: '工具',
    },
  ],
  advice: null,
  disable: [{ ...TAKEN, mark: '-' }],
  remove: [{ ...TAKEN, mark: '-' }],
}

const entryWith = (
  detail: PluginDetail | null,
  enabled: boolean,
  settings: readonly string[] = [],
): PluginEntry => ({
  row: { name: 'tool-kit', enabled, summary: null },
  settings: settings.map(key => ({ key })),
  detail,
  action: { kind: 'none' },
})

/** The settings each provider declared, drawn as a row that names its key and the face it came from. */
function declaredOf(rows: Readonly<Record<string, readonly string[]>>) {
  const asked: string[] = []
  const openIndependent = (tenant: string, provider: string): DeclaredSettings => {
    asked.push(`open ${tenant} ${provider}`)
    const keys = rows[provider] ?? []
    const snapshot = { kind: 'read', holdings: [{ rows: keys.map(key => ({ key })) }] } as const
    return {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      close: () => void asked.push(`close ${provider}`),
      Row: ({ rowKey }) => <p>declared {rowKey}</p>,
    }
  }
  return { asked, openIndependent }
}

/** A view of the plugins holding one plugin whose detail the test moves along. */
function viewOf(
  detail: PluginDetail | null,
  enabled: boolean,
  settings: readonly string[] = [],
  declared = declaredOf({}),
) {
  const listeners = new Set<() => void>()
  let snapshot: PluginSnapshot
  const hold = (next: PluginDetail | null): void => {
    snapshot = {
      kind: 'read',
      assets: { kind: 'read', entries: [entryWith(next, enabled, settings)], partial: false },
    }
  }
  hold(detail)
  const setEnabled = vi.fn()
  const view: PluginView = {
    subscribe: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    read: () => undefined,
    openAsset: () => undefined,
    closeAsset: () => undefined,
    setEnabled,
    remove: () => undefined,
    close: () => undefined,
    Row: ({ rowKey }) => <p>asset {rowKey}</p>,
  }
  const move = (next: PluginDetail): void => {
    hold(next)
    act(() => {
      for (const listener of listeners) listener()
    })
  }
  const governance = { open: () => view, openIndependent: declared.openIndependent }
  return { governance, setEnabled, move }
}

const shown = (detail: PluginDetail | null, enabled = true) => {
  const fake = viewOf(detail, enabled)
  render(
    <PluginPage governance={fake.governance} tenant="t" pointAt="tool-kit" go={() => undefined} />,
  )
  return fake
}

beforeAll(stubAnimation)
afterEach(cleanup)

describe('the page of one plugin', () => {
  it('while what it brought is first read, says so, and disabling waits until what goes with it is listed', () => {
    const { move, setEnabled } = shown({ kind: 'reading' })
    expect(screen.getByRole('status', { name: '正在读取它带来的东西……' })).toBeTruthy()

    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    const panel = screen.getByRole('dialog')
    expect(panel.textContent).toContain('正在读取会收回什么……')
    expect(panel.textContent).not.toContain('这一次说不出会收回什么')
    const confirm = screen.getByRole('button', { name: '禁用整份' })
    expect(confirm.hasAttribute('disabled')).toBe(true)

    move({ kind: 'read', asset: { effect: EFFECT } })
    expect(screen.getByRole('dialog').textContent).toContain('wordcount')
    const ready = screen.getByRole('button', { name: '禁用整份' })
    expect(ready.hasAttribute('disabled')).toBe(false)
    fireEvent.click(ready)
    expect(setEnabled.mock.calls).toEqual([['tool-kit', false]])
  })

  it('read without what it brought, says it cannot tell this time and does not keep reading', () => {
    shown({ kind: 'read', asset: {} })
    expect(screen.queryByRole('status', { name: '正在读取它带来的东西……' })).toBeNull()
    expect(screen.getByText('这一次说不出它带来了什么。')).toBeTruthy()

    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.getByRole('dialog').textContent).toContain('这一次说不出会收回什么。')
    expect(screen.getByRole('button', { name: '禁用整份' }).hasAttribute('disabled')).toBe(false)
  })

  it('names each member as memberName does, the page and the panel alike: its title, or the title of its point and its id', () => {
    const on = (point: string, id: string, title?: string) => {
      const named = { pointTitle: '一级页面', ...(title !== undefined && { title }) }
      return {
        place: {
          point,
          key: '',
          id,
          side: 'client' as const,
          category: null,
          categoryTitle: null,
          standing: 'in effect',
          says: '',
          ...named,
        },
        line: { mark: '-' as const, of: null, point, key: '', id, says: '', ...named },
      }
    }
    const brought = [on('shell.pages', 'weather', '天气'), on('shell.pages', 'weather-map')]
    const effect: PluginEffect = {
      ...EFFECT,
      places: brought.map(each => each.place),
      disable: brought.map(each => each.line),
    }
    shown({ kind: 'read', asset: { effect } })
    const items = (within: HTMLElement) =>
      [...within.querySelectorAll('li')].map(item => item.textContent?.trim())
    const names = ['「天气」（一级页面）', '一级页面「weather-map」']
    expect(items(screen.getByRole('region', { name: 'tool-kit' }))).toEqual(names)
    expect(names).toEqual(brought.map(each => memberName(each.place)))
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(items(screen.getByRole('dialog'))).toEqual(names)
  })

  it('disabled, lists what it brought without a status word on each; enabled, a member not in effect says why', () => {
    const off = (says: string): PluginEffect => ({
      ...EFFECT,
      places: EFFECT.places.map(place => ({ ...place, standing: 'not in effect', says })),
    })
    shown({ kind: 'read', asset: { effect: off('it is disabled') } }, false)
    expect(screen.getByText('工具「wordcount」')).toBeTruthy()
    expect(screen.queryByText('没有生效')).toBeNull()
    expect(screen.queryByText(/it is disabled/u)).toBeNull()
    cleanup()

    shown({ kind: 'read', asset: { effect: off('the server stopped loading it') } })
    expect(screen.getByText('没有生效')).toBeTruthy()
    expect(screen.getByText(/the server stopped loading it/u)).toBeTruthy()
    expect(screen.getByText('有一处没有生效，原因写在那一样下面。别的照常。')).toBeTruthy()
  })
})

describe('the settings and permissions of one plugin', () => {
  it('draws the rows of its asset and the settings it declared under plugin:<its name>, and lets go of them when left', () => {
    const declared = declaredOf({ 'plugin:tool-kit': ['greeting'], 'plugin:other': ['theirs'] })
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, true, ['invoke'], declared)
    const { unmount } = render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
      />,
    )
    const rows = [...screen.getByRole('region', { name: 'tool-kit' }).querySelectorAll('p')]
    expect(
      rows.map(row => row.textContent).filter(text => /^(asset|declared) /u.test(text ?? '')),
    ).toEqual(['asset invoke', 'declared greeting'])
    expect(screen.queryByText('它带来的东西都没有要设的。')).toBeNull()
    unmount()
    expect(declared.asked).toEqual(['open t plugin:tool-kit', 'close plugin:tool-kit'])
  })

  it('with neither, says it has nothing to set', () => {
    shown({ kind: 'read', asset: { effect: EFFECT } })
    expect(screen.getByText('它带来的东西都没有要设的。')).toBeTruthy()
  })
})

describe('what the plugin keeps', () => {
  function keeping(amounts: KeptAmount[], cleared: KeptCleared = { kind: 'done', deleted: 2 }) {
    const asked: string[] = []
    const data: KeptDataFace = {
      describe: async name => {
        asked.push(`describe ${name}`)
        return amounts.shift() ?? { kind: 'unavailable' }
      },
      clear: async name => {
        asked.push(`clear ${name}`)
        return cleared
      },
    }
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, true)
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
        data={data}
      />,
    )
    return asked
  }
  const openClear = async () => {
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), {
      button: 0,
      ctrlKey: false,
    })
    const menu = await screen.findByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: '删掉它存的东西…' }))
    return screen.getByRole('dialog')
  }
  const read = (entries: number, bytes: number): KeptAmount => ({
    kind: 'read',
    entries,
    bytes,
    updated: null,
  })

  it('says how much it keeps, that it keeps nothing, or that this time it cannot be read; and that disabling or removing keeps it', async () => {
    keeping([read(3, 2048)])
    expect(await screen.findByText('3 条，共 2.0 KB。')).toBeTruthy()
    expect(screen.getByText(/禁用或移除这份 Plugin 都不删这些/u)).toBeTruthy()
    cleanup()
    keeping([read(0, 0)])
    expect(await screen.findByText('它没有存东西。')).toBeTruthy()
    cleanup()
    keeping([{ kind: 'unavailable' }])
    expect(await screen.findByText('这一次读不到它存了什么。')).toBeTruthy()
  })

  it('deletes it only after the panel is confirmed, then reads it again', async () => {
    const asked = keeping([read(2, 30), read(0, 0)])
    await screen.findByText('2 条，共 30 字节。')
    const panel = await openClear()
    expect(panel.textContent).toContain('2 条，共 30 字节，全部删掉，删了找不回来。')
    expect(asked).toEqual(['describe tool-kit'])
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '删掉' }))
    })
    expect(asked).toEqual(['describe tool-kit', 'clear tool-kit', 'describe tool-kit'])
    expect(await screen.findByText('它没有存东西。')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    [{ kind: 'unknown' } as const, '不知道删掉了没有。再删一次是安全的，删过的不会再删一遍。'],
    [{ kind: 'refused', outcome: 'denied' } as const, '你现在不能替这个租户删它存的东西。'],
    [
      { kind: 'refused', outcome: 'basis-unavailable' } as const,
      '现在删不了：存储答不上来。什么都没删。',
    ],
  ])('a clear that ends %j keeps the panel open and says %s', async (cleared, said) => {
    keeping([read(2, 30)], cleared)
    await screen.findByText('2 条，共 30 字节。')
    const panel = await openClear()
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '删掉' }))
    })
    expect(screen.getByRole('dialog').textContent).toContain(said)
  })
})

describe('who published the version a plugin page shows (AS-32)', () => {
  it('says a person, or an agent and its session, or that it is not known; says nothing before it is read', () => {
    shown({ kind: 'reading' })
    expect(screen.queryByText(/发布/u)).toBeNull()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'agent', session: 's-7' } } } })
    expect(screen.getByText('由会话 s-7 里的 agent 发布')).toBeTruthy()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'person' } } } })
    expect(screen.getByText('由人发布')).toBeTruthy()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'unknown' } } } })
    expect(screen.getByText('不知道是谁发布的')).toBeTruthy()
  })
})

describe('enabling a plugin from its page (C307)', () => {
  const withCode: PluginEffect = {
    ...EFFECT,
    places: [
      { ...EFFECT.places[0]!, code: true },
      { ...EFFECT.places[0]!, key: 'notes', code: false },
    ],
  }
  const dataOnly: PluginEffect = { ...EFFECT, places: [{ ...EFFECT.places[0]!, code: false }] }

  it('opens what it would install first when it brings code, and enables only once confirmed', () => {
    const { setEnabled } = shown({ kind: 'read', asset: { effect: withCode } }, false)
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    const panel = screen.getByRole('dialog')
    expect(panel.textContent).toContain('会装上会运行的代码')
    expect(panel.textContent).toContain('wordcount')
    expect(panel.textContent).toContain('服务端')
    expect(panel.textContent).not.toContain('notes')
    expect(setEnabled.mock.calls).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '启用整份' }))
    expect(setEnabled.mock.calls).toEqual([['tool-kit', true]])
  })

  it('enables at once one that brings data only', () => {
    const { setEnabled } = shown({ kind: 'read', asset: { effect: dataOnly } }, false)
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(setEnabled.mock.calls).toEqual([['tool-kit', true]])
  })

  it('waits for what it would install while it is read, and cannot be confirmed before', () => {
    shown({ kind: 'reading' }, false)
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.getByRole('dialog').textContent).toContain('正在读取它会装上什么……')
    expect(screen.getByRole('button', { name: '启用整份' }).hasAttribute('disabled')).toBe(true)
  })
})
