// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  ITEM_WAITS,
  PLUGIN_WAITS,
  memberName,
  type OperatorRowView,
} from '@omne-harness/plugin-protocol'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PluginPage } from '../src/view/plugin-page.tsx'
import type { KeptAmount, KeptCleared, KeptDataFace } from '../src/view/kept-data.ts'
import type { OperatorRowsFace, OperatorRowsRead, RowChanged } from '../src/view/operator-rows.ts'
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

const SKILL = {
  ...EFFECT.places[0]!,
  point: 'skill.skills',
  key: 'notes',
  category: 'skill',
  categoryTitle: '技能',
  pointTitle: '技能',
}

const entryWith = (
  detail: PluginDetail | null,
  enabled: boolean,
  settings: readonly string[] = [],
  ordinary: ReadonlySet<string> = new Set(),
  asking: readonly string[] = [],
  alwaysAsking: readonly string[] = [],
  wanting: readonly string[] = [],
): PluginEntry => ({
  row: { name: 'tool-kit', enabled, origin: 'customized', summary: null },
  settings: settings.map(key => ({
    key,
    view: {
      kind: ordinary.has(key) ? 'ordinary' : key.startsWith('secret:') ? 'secret' : 'permission',
    },
  })),
  asking: asking.map(key => ({ key, title: `关口 ${key}` })),
  alwaysAsking: alwaysAsking.map(key => ({ key, title: `关口 ${key}` })),
  wanting: wanting.map(key => ({ key, title: `许可 ${key}`, purpose: `给了 ${key} 会怎样` })),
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
  ordinary: readonly string[] = [],
  asking: readonly string[] = [],
  alwaysAsking: readonly string[] = [],
  wanting: readonly string[] = [],
) {
  const listeners = new Set<() => void>()
  let snapshot: PluginSnapshot
  let shownDetail = detail
  let unadopted = new Set(ordinary)
  const hold = (next: PluginDetail | null): void => {
    shownDetail = next
    snapshot = {
      kind: 'read',
      assets: {
        kind: 'read',
        entries: [entryWith(next, enabled, settings, unadopted, asking, alwaysAsking, wanting)],
        partial: false,
      },
    }
  }
  hold(detail)
  const setEnabled = vi.fn()
  const allowGates = vi.fn()
  const openAsset = vi.fn()
  const view: PluginView = {
    subscribe: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    read: () => undefined,
    openAsset,
    closeAsset: () => undefined,
    setEnabled,
    remove: () => undefined,
    confirmAsset: () => undefined,
    allowGates,
    close: () => undefined,
    Row: ({ rowKey }) => <p>asset {rowKey}</p>,
  }
  const move = (next: PluginDetail): void => {
    hold(next)
    act(() => {
      for (const listener of listeners) listener()
    })
  }
  const adopt = (): void => {
    unadopted = new Set()
    hold(shownDetail)
    act(() => {
      for (const listener of listeners) listener()
    })
  }
  const governance = { open: () => view, openIndependent: declared.openIndependent }
  return { governance, setEnabled, allowGates, openAsset, move, adopt }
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

describe('an official plugin', () => {
  const official = () => {
    const fake = viewOf({ kind: 'read', asset: { item: null, effect: EFFECT } } as never, true)
    const read = fake.governance.open().getSnapshot()
    if (read.kind !== 'read' || read.assets.kind !== 'read') throw new Error(read.kind)
    const [entry] = read.assets.entries
    const row = { ...entry!.row, origin: 'official' as const }
    const snapshot = { ...read, assets: { ...read.assets, entries: [{ ...entry!, row }] } }
    return {
      ...fake.governance,
      open: () => ({ ...fake.governance.open(), getSnapshot: () => snapshot }),
    }
  }

  it('is listed as official', () => {
    render(
      <PluginPage governance={official()} tenant="t" pointAt={undefined} go={() => undefined} />,
    )
    expect(within(screen.getByRole('list', { name: '插件' })).getByText('官方')).toBeTruthy()
  })

  it('has nothing to disable, remove or clear, and is not asked for a part a person agrees to', () => {
    const describe = vi.fn(async () => ({ kind: 'unavailable' as const }))
    render(
      <PluginPage
        governance={official()}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
        operator={{ describe, add: vi.fn(), remove: vi.fn() }}
      />,
    )
    expect(describe).not.toHaveBeenCalled()
    expect(screen.getByText('官方：不能禁用或移除')).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
  })
})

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

  it('says agent loses its tools from the next round only of one that brings something for agent', () => {
    shown({ kind: 'read', asset: { effect: EFFECT } })
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.getByRole('dialog').textContent).toContain(
      '再启用时原样回来。正在跑的一轮不受影响，下一轮起 agent 用不到它的工具。',
    )
    cleanup()
    const look = { ...EFFECT, places: EFFECT.places.map(place => ({ ...place, category: null })) }
    shown({ kind: 'read', asset: { effect: look } })
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    const panel = screen.getByRole('dialog').textContent
    expect(panel).toContain('再启用时原样回来。')
    expect(panel).not.toContain('工具。')
  })

  it('says that what it gives may be more than is listed only while not all of it can be read', () => {
    const words = '有的来源暂时读不到，它带来的可能不全。'
    for (const partial of [true, false]) {
      const effect = { ...EFFECT, ...(partial && { givesCompleteness: 'partial' as const }) }
      const fake = viewOf({ kind: 'read', asset: { effect } }, true)
      const page = render(
        <PluginPage governance={fake.governance} tenant="t" pointAt="tool-kit" go={() => {}} />,
      )
      expect(screen.queryByText(words) !== null).toBe(partial)
      page.unmount()
    }
  })

  it('lists each tool a member gives, or a part outside the package gives, first and with how many, and each opens that tool', () => {
    const gives = [
      {
        category: 'tool',
        categoryTitle: '工具',
        name: 'errands__weather',
        says: '查天气。结果画成卡片。',
      },
      { category: 'tool', categoryTitle: '工具', name: 'errands__route', says: '' },
    ]
    const source = {
      point: 'tool.entry-sources',
      key: 'errands__',
      id: null,
      side: 'server' as const,
      category: null,
      categoryTitle: null,
      standing: 'in effect',
      says: '',
      gives,
    }
    const apart = { category: 'tool', categoryTitle: '工具', name: 'av__library', says: '' }
    const effect = { ...EFFECT, places: [SKILL, source], gives: [apart] }
    const fake = viewOf({ kind: 'read', asset: { effect } }, true)
    const went: string[] = []
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={(category, name) => void went.push(`${category}/${name ?? ''}`)}
      />,
    )
    const groups = screen.getAllByRole('heading', { level: 4 }).map(each => each.textContent)
    expect(groups).toEqual(['工具 3', '技能 1'])
    expect(screen.getByText('查天气。').getAttribute('title')).toBe('查天气。结果画成卡片。')
    fireEvent.click(screen.getByRole('button', { name: 'errands__weather' }))
    fireEvent.click(screen.getByRole('button', { name: 'errands__route' }))
    fireEvent.click(screen.getByRole('button', { name: 'av__library' }))
    fireEvent.click(screen.getByRole('button', { name: 'notes' }))
    expect(went).toEqual([
      'tool/errands__weather',
      'tool/errands__route',
      'tool/av__library',
      'skill/notes',
    ])
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.getByRole('dialog').textContent).toContain('下一轮起 agent 用不到它的工具。')
  })

  it('while the panel closes, it still says what it said: the list does not turn into a sentence that it cannot tell', () => {
    const motion = document.createElement('style')
    motion.textContent =
      '[role="dialog"][data-state="open"]{animation-name:in}[role="dialog"][data-state="closed"]{animation-name:out}'
    document.head.append(motion)
    try {
      for (const leave of ['不禁用', '禁用整份']) {
        shown({ kind: 'read', asset: { effect: EFFECT } })
        fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
        const panel = screen.getByRole('dialog')
        const said = panel.textContent
        fireEvent.click(screen.getByRole('button', { name: leave }))
        expect(panel.dataset['state']).toBe('closed')
        expect(panel.isConnected).toBe(true)
        expect(panel.textContent).toBe(said)
        cleanup()
      }
    } finally {
      motion.remove()
    }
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
    expect(screen.getByRole('button', { name: 'wordcount' })).toBeTruthy()
    expect(screen.queryByText('没有生效')).toBeNull()
    expect(screen.queryByText(/it is disabled/u)).toBeNull()
    cleanup()

    shown({ kind: 'read', asset: { effect: off('the server stopped loading it: twice') } })
    expect(screen.getByText('没有生效')).toBeTruthy()
    expect(screen.getByText(/服务端停止装它了/u)).toBeTruthy()
    expect(screen.queryByText(/the server/u)).toBeNull()
    expect(screen.getByText('有一处没有生效，原因写在那一样下面。别的照常。')).toBeTruthy()
  })

  it('puts what is not in effect before the rest of its kind', () => {
    const conflict = { ...SKILL, key: 'late', standing: 'conflict', says: 'x' }
    shown({ kind: 'read', asset: { effect: { ...EFFECT, places: [SKILL, conflict] } } })
    const kind = screen.getByRole('region', { name: '技能' })
    const names = within(kind)
      .getAllByRole('button')
      .map(each => each.textContent)
    expect(names).toEqual(['late', 'notes'])
  })

  it('an optional member that waits for the point of another plugin says so in a quiet word, and the head does not say something is not in effect', () => {
    shown({
      kind: 'read',
      asset: {
        effect: {
          ...EFFECT,
          places: EFFECT.places.map(place => ({
            ...place,
            standing: 'waiting',
            says: 'waits for point drawing.pieces, which another plugin declares: the rest of this plugin is in effect, and this one is put by itself once that point is there',
          })),
        },
      },
    })
    const pill = screen.getByText('在等')
    expect(pill.closest('[data-status-pill]')?.getAttribute('data-tone')).toBe('neutral')
    expect(
      screen.getByText(
        '在等拓展点 drawing.pieces：它由别的插件声明，那个插件装上后这一项自己放上；这个插件别的部分照常生效。',
      ),
    ).toBeTruthy()
    expect(screen.queryByText(/which another plugin declares/u)).toBeNull()
    expect(screen.queryByText('有一处没有生效，原因写在那一样下面。别的照常。')).toBeNull()
  })

  it('a reason it has no words for is not shown as it is: only the status word, the server words on hover', () => {
    shown({
      kind: 'read',
      asset: {
        effect: {
          ...EFFECT,
          places: EFFECT.places.map(place => ({
            ...place,
            standing: 'not known',
            says: 'a client has not loaded it yet',
          })),
        },
      },
    })
    expect(screen.getByText(/有一个连着的客户端还没有报它装上了。/u)).toBeTruthy()
    expect(screen.queryByText(/a client/u)).toBeNull()
    cleanup()
    shown({
      kind: 'read',
      asset: {
        effect: {
          ...EFFECT,
          places: EFFECT.places.map(place => ({
            ...place,
            standing: 'odd',
            says: 'something new',
          })),
        },
      },
    })
    const trouble = document.querySelector('.plugin-view-member-trouble')
    expect(trouble?.textContent?.trim()).toBe('还不知道')
    expect(trouble?.getAttribute('title')).toBe('odd · something new')
  })
})

describe('the gates of one plugin allowed together', () => {
  const CODE: PluginEffect = {
    ...EFFECT,
    places: EFFECT.places.map(place => ({ ...place, code: true })),
  }
  const GATES = ['invoke', 'read', 'rights']
  const opened = (
    enabled: boolean,
    asking: readonly string[],
    always: readonly string[] = [],
    wanting: readonly string[] = [],
  ) => {
    const read = { kind: 'read', asset: { effect: CODE } } as const
    const all = [...asking, ...always, ...wanting]
    const fake = viewOf(read, enabled, all, declaredOf({}), [], asking, always, wanting)
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
      />,
    )
    return fake
  }
  const asked = () => {
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    return screen.getByRole('dialog')
  }

  it('enabling lists the gates that would ask, checked: one yes enables it and sets them all not to ask', () => {
    const { setEnabled, allowGates } = opened(false, GATES)
    const panel = asked()
    const box = within(panel).getByRole('checkbox', { name: '让它直接用这些，不逐次问我' })
    expect(box.getAttribute('aria-checked')).toBe('true')
    const listed = within(panel).getByRole('list', { name: '直接用' }).querySelectorAll('li')
    expect([...listed].map(item => item.textContent)).toEqual(GATES.map(gate => `关口 ${gate}`))
    fireEvent.click(screen.getByRole('button', { name: '启用整份' }))
    expect(setEnabled.mock.calls).toEqual([['tool-kit', true]])
    expect(allowGates.mock.calls).toEqual([['tool-kit', GATES]])
    expect(setEnabled.mock.invocationCallOrder[0]).toBeLessThan(
      allowGates.mock.invocationCallOrder[0]!,
    )
  })

  it('unchecked, it is enabled and every gate goes on asking; asked again, the box is checked again', () => {
    const { setEnabled, allowGates } = opened(false, GATES)
    fireEvent.click(within(asked()).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '不启用' }))
    expect(within(asked()).getByRole('checkbox').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '启用整份' }))
    expect(setEnabled.mock.calls).toEqual([['tool-kit', true]])
    expect(allowGates).not.toHaveBeenCalled()
  })

  it('a gate that always asks is named apart, with no box over it, and no yes is written for it', () => {
    const { allowGates } = opened(false, ['read'], ['order'])
    const panel = asked()
    const listed = (name: string) =>
      [...within(panel).getByRole('list', { name }).querySelectorAll('li')].map(
        item => item.textContent,
      )
    expect(listed('直接用')).toEqual(['关口 read'])
    expect(listed('每次都问')).toEqual(['关口 order'])
    fireEvent.click(screen.getByRole('button', { name: '启用整份' }))
    expect(allowGates.mock.calls).toEqual([['tool-kit', ['read']]])
    cleanup()
    opened(false, [], ['order'])
    expect(within(asked()).queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('list', { name: '每次都问' })).toBeTruthy()
    cleanup()
    opened(true, [], ['order'])
    asked()
    expect(screen.queryByRole('list', { name: '每次都问' })).toBeNull()
  })

  it('what it wants beforehand is each its own yes, not given until it is; without it the plugin is enabled all the same', () => {
    const { setEnabled, allowGates } = opened(false, ['invoke'], [], ['content', 'models'])
    const panel = asked()
    expect(within(panel).getByText('它还想要这些，不给也能启用')).toBeTruthy()
    expect(within(panel).getByText('给了 content 会怎样')).toBeTruthy()
    const box = (name: string) => screen.getByRole('checkbox', { name })
    for (const name of ['许可 content', '许可 models'])
      expect(box(name).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(box('许可 models'))
    fireEvent.click(screen.getByRole('button', { name: '不启用' }))
    asked()
    expect(box('许可 models').getAttribute('aria-checked')).toBe('false')
    fireEvent.click(box('许可 content'))
    fireEvent.click(screen.getByRole('button', { name: '启用整份' }))
    expect(setEnabled.mock.calls).toEqual([['tool-kit', true]])
    expect(allowGates.mock.calls).toEqual([['tool-kit', ['invoke', 'content']]])
    cleanup()
    opened(true, [], [], ['content'])
    asked()
    expect(screen.queryByRole('list', { name: '它还想要' })).toBeNull()
  })

  it('enabled, the menu and the line above count only the gates that can go unasked', () => {
    const { allowGates } = opened(true, ['read', 'write'], ['order'])
    expect(screen.getByText(/有 2 项每次先问你/u)).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('button', { name: '更多' }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: '把这 2 项改成自动' }))
    expect(allowGates.mock.calls).toEqual([['tool-kit', ['read', 'write']]])
  })

  it('with no gate that would ask, the panel has no box; disabling never has one', () => {
    opened(false, [])
    expect(within(asked()).queryByRole('checkbox')).toBeNull()
    cleanup()
    const { allowGates } = opened(true, GATES)
    expect(within(asked()).queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '禁用整份' }))
    expect(allowGates).not.toHaveBeenCalled()
  })

  it('enabled with more than one gate that asks, one item of the menu sets them all; one gate is set in its own row', () => {
    const { allowGates } = opened(true, GATES)
    expect(
      screen.getByText('有 3 项每次先问你，可以不问：在「更多」里选「把这 3 项改成自动」。'),
    ).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('button', { name: '更多' }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: /改成自动/u }))
    expect(allowGates.mock.calls).toEqual([['tool-kit', GATES]])
    cleanup()
    opened(true, ['invoke'])
    expect(screen.queryByText(/每次先问你/u)).toBeNull()
    fireEvent.keyDown(screen.getByRole('button', { name: '更多' }), { key: 'Enter' })
    expect(screen.queryByRole('menuitem', { name: /改成自动/u })).toBeNull()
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

  it('draws a secret its manifest declares beside the permission, so a person sets the credential here', () => {
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, true, [
      'invoke',
      'secret:token',
    ])
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
      />,
    )
    const rows = [...screen.getByRole('region', { name: 'tool-kit' }).querySelectorAll('p')]
    expect(
      rows.map(row => row.textContent).filter(text => text?.startsWith('asset ') === true),
    ).toEqual(['asset invoke', 'asset secret:token'])
  })

  it('disabled, draws none of its rows and says they apply, and are changed here, once it is enabled', () => {
    const declared = declaredOf({ 'plugin:tool-kit': ['greeting'] })
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, false, ['invoke'], declared)
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
      />,
    )
    const region = screen.getByRole('region', { name: 'tool-kit' })
    expect(screen.getByText('启用之后，它的设置与权限才生效，也在这里改。')).toBeTruthy()
    expect([...region.querySelectorAll('p')].map(row => row.textContent)).not.toContain(
      'asset invoke',
    )
    expect(screen.queryByText('它带来的东西都没有要设的。')).toBeNull()
  })

  it('enabled before governance adopts the gate of its tools, draws no row for it until it is a permission', () => {
    const declared = declaredOf({})
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, true, ['invoke'], declared, [
      'invoke',
    ])
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
      />,
    )
    expect(screen.queryByText('asset invoke')).toBeNull()
    expect(screen.queryByText('它带来的东西都没有要设的。')).toBeNull()
    fake.adopt()
    expect(screen.getByText('asset invoke')).toBeTruthy()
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
    expect(await screen.findByText('3 条，共 2 KB。')).toBeTruthy()
    expect(screen.getByText(/禁用或移除这份插件都不删这些/u)).toBeTruthy()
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
    [{ kind: 'refused', outcome: 'denied' } as const, '你没有权限删它存的东西。'],
    [
      { kind: 'refused', outcome: 'basis-unavailable' } as const,
      '现在删不了，什么都没删。稍后再试。',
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

describe('the operator rows a plugin brings', () => {
  const ROW: OperatorRowView = {
    id: 'av-project-host',
    title: '主创的工程宿主',
    requires: ['protocolCalls'],
    pin: 'sha256:0123456789abcdef',
    files: 3,
    bytes: 2048,
    state: 'absent',
    running: null,
    detail: null,
  }
  let opened: () => number
  function bringing(reads: OperatorRowsRead[], changed: RowChanged) {
    const asked: string[] = []
    const operator: OperatorRowsFace = {
      describe: async name => {
        asked.push(`describe ${name}`)
        return reads.shift() ?? { kind: 'unavailable' }
      },
      add: async (name, row) => {
        asked.push(`add ${name} ${row}`)
        return changed
      },
      remove: async (name, row) => {
        asked.push(`remove ${name} ${row}`)
        return changed
      },
    }
    const fake = viewOf({ kind: 'read', asset: { effect: EFFECT } }, true)
    opened = () => fake.openAsset.mock.calls.length
    render(
      <PluginPage
        governance={fake.governance}
        tenant="t"
        pointAt="tool-kit"
        go={() => undefined}
        operator={operator}
      />,
    )
    return asked
  }

  it('says whether it runs in a line, keeps its services and pin under 详情, and adds it only once the person agrees', async () => {
    const added = { ...ROW, state: 'added', running: 'yes' } as const
    const asked = bringing(
      [
        { kind: 'read', here: 'consent', rows: [ROW] },
        { kind: 'read', here: 'consent', rows: [added] },
      ],
      { kind: 'done', row: added },
    )
    expect(await screen.findByText('还没装。靠它的工具和服务，装上才用得了。')).toBeTruthy()
    const detail = screen.getByRole('button', { name: '详情' })
    expect(detail.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(detail)
    expect(screen.getByText('protocolCalls')).toBeTruthy()
    expect(screen.getByText('0123456789ab')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '同意并装上' }))
    const panel = screen.getByRole('dialog')
    expect(panel.textContent).toContain('它会在服务端里运行（av-project-host，指纹 0123456789ab）')
    expect(asked).toEqual(['describe tool-kit'])
    const before = opened()
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '同意并装上' }))
    })
    expect(asked).toEqual([
      'describe tool-kit',
      'add tool-kit av-project-host',
      'describe tool-kit',
    ])
    expect(await screen.findByText('在运行。')).toBeTruthy()
    // What it brought is read again: its tools are there now.
    expect(opened()).toBe(before + 1)
    // Taking it down is occasional: it sits behind the row's ⋯, not as a worded button.
    expect(screen.queryByRole('button', { name: '撤下' })).toBeNull()
    fireEvent.pointerDown(screen.getByRole('button', { name: '「主创的工程宿主」的更多' }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '撤下…' }))
    expect(screen.getByRole('dialog').textContent).toContain('它马上停下')
  })

  it('keeps the panel open with what the server said when it is refused', async () => {
    bringing([{ kind: 'read', here: 'consent', rows: [ROW] }], {
      kind: 'refused',
      detail: 'it needs storage, which it did not say it needs',
    })
    fireEvent.click(await screen.findByRole('button', { name: '同意并装上' }))
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: '同意并装上' }),
      )
    })
    expect(screen.getByRole('dialog').textContent).toContain(
      'it needs storage, which it did not say it needs',
    )
  })

  it('offers nothing to press where the operator adds them by hand, and says how', async () => {
    bringing([{ kind: 'read', here: 'operator', rows: [ROW] }], { kind: 'unknown' })
    expect(await screen.findByText(/harness-server external add/u)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '同意并装上' })).toBeNull()
  })

  it.each([
    ['added', 'no', '装上了，但没在运行，原因在「详情」里。'],
    ['added', null, '装上了；这一次读不到它在不在运行。'],
    ['other', 'yes', '在运行。装着的是服务端自己配置的一份，要换或撤下，在服务端改。'],
    ['other', 'no', '没在运行，原因在「详情」里。装着的是服务端自己配置的一份，在服务端改。'],
    ['other', null, '装着的是服务端自己配置的一份；这一次读不到它在不在运行。'],
  ] as const)(
    '%s, running %s: says so, and never that it is not installed',
    async (state, running, said) => {
      const row = {
        ...ROW,
        state,
        running,
        detail: running === 'no' ? 'its program is missing' : null,
      }
      bringing([{ kind: 'read', here: 'consent', rows: [row] }], { kind: 'unknown' })
      expect(await screen.findByText(said)).toBeTruthy()
      expect(screen.queryByRole('button', { name: '同意并装上' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '详情' }))
      expect(screen.queryByText('its program is missing') !== null).toBe(running === 'no')
    },
  )

  it('is called by its title up to the first colon; what it does is told under 详情 and before the person agrees', async () => {
    const row = { ...ROW, title: '视听作品服务：记下委托，提供工具' }
    bringing([{ kind: 'read', here: 'consent', rows: [row] }], { kind: 'unknown' })
    expect(await screen.findByRole('heading', { name: '受信部分：视听作品服务' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '同意并装上' }))
    expect(screen.getByRole('dialog').textContent).toContain('记下委托，提供工具')
  })
})

describe('who published the version a plugin page shows (AS-32)', () => {
  it('says a person or an agent, never a session id; says nothing when it is not known or not yet read', () => {
    shown({ kind: 'reading' })
    expect(screen.queryByText(/发布/u)).toBeNull()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'agent', session: 's-7' } } } })
    expect(screen.getByText('由 agent 发布')).toBeTruthy()
    expect(screen.queryByText(/s-7/u)).toBeNull()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'person' } } } })
    expect(screen.getByText('由人发布')).toBeTruthy()
    cleanup()
    shown({ kind: 'read', asset: { item: { publisher: { kind: 'unknown' } } } })
    expect(screen.queryByText(/发布/u)).toBeNull()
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

  const hostsUnder = (within: HTMLElement): readonly (readonly string[])[] =>
    [...within.querySelectorAll('dt')]
      .filter(term => term.textContent === '会连')
      .map(term =>
        [...(term.nextElementSibling?.querySelectorAll('li') ?? [])].map(
          li => li.textContent ?? '',
        ),
      )

  it('names the hosts it reaches, one by one, in its facts and in the panel that asks to enable it', () => {
    const hosts = ['feeds.example.com', '127.0.0.1:8080']
    shown({ kind: 'read', asset: { effect: { ...withCode, reaches: hosts } } }, false)
    const page = screen.getByRole('region', { name: 'tool-kit' })
    expect(hostsUnder(page)).toEqual([hosts])
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(hostsUnder(screen.getByRole('dialog'))).toEqual([hosts])
  })

  it('draws no hosts line where it reaches none', () => {
    shown({ kind: 'read', asset: { effect: withCode } }, false)
    expect(hostsUnder(screen.getByRole('region', { name: 'tool-kit' }))).toEqual([])
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(hostsUnder(screen.getByRole('dialog'))).toEqual([])
  })

  it('waits for what it would install while it is read, and cannot be confirmed before', () => {
    shown({ kind: 'reading' }, false)
    fireEvent.click(screen.getByRole('switch', { name: '启用「tool-kit」' }))
    expect(screen.getByRole('dialog').textContent).toContain('正在读取它会装上什么……')
    expect(screen.getByRole('button', { name: '启用整份' }).hasAttribute('disabled')).toBe(true)
  })
})

/** The page over a fixed snapshot of the plugins, with what was asked of it. */
function pageOver(snapshot: PluginSnapshot, pointAt?: string) {
  const setEnabled = vi.fn()
  const remove = vi.fn()
  const confirmAsset = vi.fn()
  const read = vi.fn()
  const listeners = new Set<() => void>()
  let now = snapshot
  const view: PluginView = {
    subscribe: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => now,
    read,
    openAsset: () => undefined,
    closeAsset: () => undefined,
    setEnabled,
    remove,
    confirmAsset,
    allowGates: () => undefined,
    close: () => undefined,
    Row: ({ rowKey }) => <p>asset {rowKey}</p>,
  }
  const governance = { open: () => view, openIndependent: declaredOf({}).openIndependent }
  render(<PluginPage governance={governance} tenant="t" pointAt={pointAt} go={() => undefined} />)
  const move = (next: PluginSnapshot): void => {
    now = next
    act(() => {
      for (const listener of listeners) listener()
    })
  }
  return { setEnabled, remove, confirmAsset, read, move }
}

const listOf = (...entries: PluginEntry[]): PluginSnapshot => ({
  kind: 'read',
  assets: { kind: 'read', entries, partial: false },
})
const named = (name: string, action: PluginEntry['action'] = { kind: 'none' }): PluginEntry => ({
  ...entryWith({ kind: 'read', asset: { effect: EFFECT } }, true),
  row: { name, enabled: true, origin: 'customized', summary: null },
  action,
})

describe('the list of the plugins and the way in and back', () => {
  it('says once while it is read, what will be listed when there is none, and a refusal in the tone of its kind', () => {
    pageOver({ kind: 'read', assets: { kind: 'reading' } })
    expect(screen.getAllByRole('status').map(each => each.getAttribute('aria-label'))).toEqual([
      '正在读取插件……',
    ])
    cleanup()
    pageOver(listOf())
    expect(screen.getByText('装上的插件会列在这里。')).toBeTruthy()
    expect(
      screen.getByText('在会话里让 agent 写一份并发布，或按「新建」上传一个目录。'),
    ).toBeTruthy()
    cleanup()
    const tones = (['refused', 'unavailable'] as const).map(kind => {
      pageOver({ kind: 'unreadable', notice: { kind, text: kind } })
      const tone = screen.getByRole('alert').getAttribute('data-tone')
      cleanup()
      return tone
    })
    expect(tones).toEqual(['danger', 'caution'])
  })

  it('opens one with the focus on its title; one Escape goes back to the list with the focus on that row', () => {
    pageOver(listOf(named('alpha'), named('beta')))
    const row = screen.getByRole('button', { name: /beta/u })
    fireEvent.click(row)
    const title = screen.getByRole('heading', { name: 'beta', level: 2 })
    expect(document.activeElement).toBe(title)
    expect(document.querySelector('.list-reading-toolbar-name')?.textContent).toBe('插件 › beta')
    fireEvent.keyDown(title, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: '回到列表' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /beta/u }))
  })
})

describe('the switch and the panels of one plugin', () => {
  it('gives the focus back to the switch when the panel is let go or confirmed', async () => {
    const { setEnabled } = pageOver(listOf(named('tool-kit')), 'tool-kit')
    const toggle = screen.getByRole('switch', { name: '启用「tool-kit」' })
    fireEvent.click(toggle)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(toggle))
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: '禁用整份' }))
    expect(setEnabled.mock.calls).toEqual([['tool-kit', false]])
    await waitFor(() => expect(document.activeElement).toBe(toggle))
  })

  it('while a change is on its way or not known, only the control pressed waits, and a turn of the switch does nothing (UR-0322)', () => {
    const notice = { kind: 'unknown', text: '还不知道成没成。' } as const
    const sent = (kind: 'disable' | 'remove') => ({ request: { kind } })
    const waits = (kind: 'disable' | 'remove') =>
      [
        { kind: 'submitting', sent: sent(kind) },
        { kind: 'unknown', sent: sent(kind), confirming: false, notice },
      ] as const
    for (const pressed of ['disable', 'remove'] as const)
      for (const action of waits(pressed)) {
        const { setEnabled } = pageOver(listOf(named('tool-kit', action)), 'tool-kit')
        const toggle = screen.getByRole('switch', { name: '启用「tool-kit」' })
        const more = screen.getByRole('button', { name: '更多' })
        expect([toggle.getAttribute('aria-busy'), more.getAttribute('aria-busy')]).toEqual(
          pressed === 'remove' ? ['false', 'true'] : ['true', 'false'],
        )
        fireEvent.click(toggle)
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(setEnabled).not.toHaveBeenCalled()
        cleanup()
      }
  })

  it('a refusal says its one sentence in the danger tone; a result not known is neutral and asks after the same change (UR-0322)', () => {
    const refused = { kind: 'refused', notice: { kind: 'refused', text: '你不能改它。' } } as const
    pageOver(listOf(named('tool-kit', refused)), 'tool-kit')
    const said = screen.getByRole('alert')
    expect([said.getAttribute('data-tone'), said.textContent]).toEqual(['danger', '你不能改它。'])
    expect(screen.queryByRole('button', { name: '再确认一次' })).toBeNull()
    cleanup()
    const notice = { kind: 'unknown', text: '结果不明：可能已经改了，也可能没有。' } as const
    const unknown = (confirming: boolean) =>
      ({ kind: 'unknown', sent: { request: { kind: 'disable' } }, confirming, notice }) as const
    const { confirmAsset, setEnabled, move } = pageOver(
      listOf(named('tool-kit', unknown(false))),
      'tool-kit',
    )
    const line = screen.getByText(notice.text).closest('[data-inline-notice]')
    expect(line?.getAttribute('data-tone')).toBe('neutral')
    fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
    expect(confirmAsset.mock.calls).toEqual([['tool-kit']])
    expect(setEnabled).not.toHaveBeenCalled()
    move(listOf(named('tool-kit', unknown(true))))
    expect(screen.queryByRole('button', { name: '再确认一次' })).toBeNull()
  })

  it('a change done flips the switch under its fixed label 启用, and says nothing more (UR-0322)', () => {
    const on = named('tool-kit', { kind: 'submitting', sent: { request: { kind: 'disable' } } })
    const { move } = pageOver(listOf(on), 'tool-kit')
    expect(screen.getByText('启用').tagName).toBe('LABEL')
    const off = { ...on, row: { ...on.row, enabled: false } }
    move(listOf({ ...off, action: { kind: 'done' } }))
    move(listOf({ ...off, action: { kind: 'none' } }))
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('启用').tagName).toBe('LABEL')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('已禁用。')).toBeNull()
  })

  it('removing says what does not stay and that it cannot be undone; let go, the focus is back on ⋯', async () => {
    pageOver(listOf(named('tool-kit')), 'tool-kit')
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '移除整份…' }))
    const panel = await screen.findByRole('dialog')
    expect(panel.textContent).toContain('不会保留：它的设置与权限随之退出；移除不能撤销。')
    const more = screen.getByRole('button', { name: '更多', hidden: true })
    fireEvent.click(within(panel).getByRole('button', { name: '不移除' }))
    await waitFor(() => expect(document.activeElement).toBe(more))
  })

  it('a standing it does not know reads as not known, the word as it came kept aside', () => {
    const effect: PluginEffect = {
      ...EFFECT,
      places: EFFECT.places.map(place => ({ ...place, standing: 'shadowed', says: '被挡住了' })),
    }
    pageOver(
      listOf({ ...named('tool-kit'), detail: { kind: 'read', asset: { effect } } }),
      'tool-kit',
    )
    const trouble = screen.getByText('还不知道').closest('.plugin-view-member-trouble')
    expect(trouble?.getAttribute('title')).toBe('shadowed')
    expect(screen.queryByText('shadowed')).toBeNull()
  })
})

describe('two plugins on one key, and one that did not load (UR-0607, UR-0608, UR-0610)', () => {
  const page = {
    point: 'shell.pages',
    key: '',
    id: 'notes',
    side: 'client' as const,
    category: null,
  }
  const at = (standing: string, says: string): PluginEffect => ({
    ...EFFECT,
    places: [{ ...page, categoryTitle: null, standing, says, pointTitle: '一级页面' }],
  })

  it('says in its words which plugin it is in conflict with, and leads there', () => {
    const go = vi.fn()
    const fake = viewOf(
      {
        kind: 'read',
        asset: { effect: at('conflict', 'with plugin notes-copy; neither is in effect') },
      },
      true,
    )
    render(<PluginPage governance={fake.governance} tenant="t" pointAt="tool-kit" go={go} />)
    expect(
      screen.getByText(
        /和插件「notes-copy」放在了同一处，两份都不生效；禁用或移除其中一份，另一份就生效。/u,
      ),
    ).toBeTruthy()
    expect(screen.queryByText(/with plugin/u)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '去插件「notes-copy」' }))
    expect(go).toHaveBeenCalledWith('plugin', 'notes-copy')
  })

  it('says a load that failed in one sentence, the cause as it came under 详情', () => {
    shown({
      kind: 'read',
      asset: {
        effect: at(
          'not in effect',
          'the client could not load it: member 1 (shell.pages ): page.js exports no function named pages',
        ),
      },
    })
    expect(screen.getByText(/客户端没能装上它：改好文件再发布一次，或禁用它。/u)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '详情' }))
    expect(
      screen.getByText('member 1 (shell.pages ): page.js exports no function named pages'),
    ).toBeTruthy()
  })

  it('says an optional member the server set aside in one sentence, that the rest is in effect, the cause under 详情', () => {
    shown({
      kind: 'read',
      asset: {
        effect: at(
          'not in effect',
          'the server could not put this one, and the rest of this plugin is in effect: the point refused the data',
        ),
      },
    })
    expect(screen.getByText(/服务端没能放上这一项，这个插件别的部分照常生效/u)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '详情' }))
    expect(screen.getByText('the point refused the data')).toBeTruthy()
  })

  it('removing one of two in conflict lists what it takes back apart from the other that comes back', async () => {
    const effect: PluginEffect = {
      ...at('conflict', 'with plugin notes-page; neither is in effect'),
      remove: [
        {
          mark: '-',
          of: null,
          ...page,
          id: 'notes',
          says: '→ no longer in effect',
          title: 'Notes',
          pointTitle: '一级页面',
        },
        {
          mark: '~',
          of: 'notes-page',
          ...page,
          id: 'notes',
          says: 'conflict → in effect',
          title: 'Notes',
          pointTitle: '一级页面',
        },
      ],
    }
    pageOver(
      listOf({ ...named('tool-kit'), detail: { kind: 'read', asset: { effect } } }),
      'tool-kit',
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '移除整份…' }))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByRole('list', { name: '收回' }).textContent).toBe(
      '「Notes」（一级页面）',
    )
    expect(within(panel).getByRole('list', { name: '别的插件' }).textContent).toBe(
      '插件「notes-page」的「Notes」（一级页面）重新生效',
    )
  })

  it('removing one that declares a point tells apart another plugin that waits whole from one where only an item waits', async () => {
    const waiter = (of: string, says: string) => ({
      mark: '~' as const,
      of,
      ...page,
      id: of,
      says,
      title: 'Notes',
      pointTitle: '一级页面',
    })
    const effect: PluginEffect = {
      ...at('in effect', ''),
      remove: [waiter('life', ITEM_WAITS), waiter('board', PLUGIN_WAITS)],
    }
    pageOver(
      listOf({ ...named('tool-kit'), detail: { kind: 'read', asset: { effect } } }),
      'tool-kit',
    )
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '移除整份…' }))
    const panel = await screen.findByRole('dialog')
    const lines = within(within(panel).getByRole('list', { name: '别的插件' }))
      .getAllByRole('listitem')
      .map(item => item.textContent)
    expect(lines).toEqual([
      '插件「life」的「Notes」（一级页面）等着：它的点随这一份一起走，只有这一项等着，插件「life」别的部分照常生效；点回来后再放上',
      '插件「board」的「Notes」（一级页面）等着：它的点随这一份一起走，插件「board」整份都等着；点回来后再放上',
    ])
  })

  it('when the one shown is removed, goes back to the list with the focus on it', () => {
    const listeners = new Set<() => void>()
    let snapshot = listOf(named('alpha'), named('beta'))
    const view: PluginView = {
      subscribe: listener => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      getSnapshot: () => snapshot,
      read: () => undefined,
      openAsset: () => undefined,
      closeAsset: () => undefined,
      setEnabled: () => undefined,
      remove: () => undefined,
      confirmAsset: () => undefined,
      allowGates: () => undefined,
      close: () => undefined,
      Row: () => null,
    }
    const governance = { open: () => view, openIndependent: declaredOf({}).openIndependent }
    render(<PluginPage governance={governance} tenant="t" pointAt="beta" go={() => undefined} />)
    expect(screen.getByRole('heading', { name: 'beta', level: 2 })).toBeTruthy()
    snapshot = listOf(named('alpha'))
    act(() => {
      for (const listener of listeners) listener()
    })
    expect(screen.queryByRole('heading', { name: 'beta', level: 2 })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /alpha/u }))
  })
})

it('once installed, whoever pressed for it with the keyboard is on the row of what they hold now', async () => {
  const listeners = new Set<() => void>()
  const offered = {
    name: 'tool-kit',
    summary: '',
    version: 'v',
    standing: 'absent' as const,
    places: [],
    needs: [],
    hosts: [],
  }
  let isHeld = false
  const none: PluginSnapshot = {
    kind: 'read',
    assets: { kind: 'read', entries: [], partial: false },
  }
  const held: PluginSnapshot = {
    kind: 'read',
    assets: { kind: 'read', entries: [entryWith(null, true)], partial: false },
  }
  let snapshot = none
  const view = {
    ...viewOf(null, true).governance.open(),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    read: () =>
      void setTimeout(() => {
        if (isHeld) snapshot = held
        act(() => {
          for (const listener of listeners) listener()
        })
      }, 20),
  }
  const stock = {
    read: async () => ({ kind: 'read' as const, plugins: isHeld ? [] : [offered] }),
    install: async () => {
      isHeld = true
      return { kind: 'done' as const, told: null }
    },
  }
  render(
    <PluginPage
      governance={{ open: () => view, openIndependent: declaredOf({}).openIndependent }}
      tenant="t"
      pointAt={undefined}
      go={() => undefined}
      stock={stock}
    />,
  )
  const press = await screen.findByRole('button', { name: '装上「tool-kit」' })
  press.focus()
  fireEvent.click(press)
  const confirm = await screen.findByRole('button', { name: '装上' })
  confirm.focus()
  fireEvent.click(confirm)
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-plugin-row="tool-kit"]')
    if (found === null) throw new Error('it is not held yet')
    return found
  })
  await waitFor(() => expect(document.activeElement).toBe(row))
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(document.activeElement).toBe(row)
})

it('what became of an install stays while what is held cannot be read again, and while it is read', async () => {
  const listeners = new Set<() => void>()
  const offered = {
    name: 'tool-kit',
    summary: '',
    version: 'v',
    standing: 'absent' as const,
    places: [],
    needs: [],
    hosts: [],
  }
  let isHeld = false
  const none: PluginSnapshot = {
    kind: 'read',
    assets: { kind: 'read', entries: [], partial: false },
  }
  const held: PluginSnapshot = {
    kind: 'read',
    assets: { kind: 'read', entries: [entryWith(null, true)], partial: false },
  }
  let snapshot: PluginSnapshot = none
  const view = {
    ...viewOf(null, true).governance.open(),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    read: () =>
      void setTimeout(() => {
        if (isHeld) snapshot = none
        act(() => {
          for (const listener of listeners) listener()
        })
      }, 20),
  }
  const stock = {
    read: async () => ({ kind: 'read' as const, plugins: isHeld ? [] : [offered] }),
    install: async () => {
      isHeld = true
      return { kind: 'done' as const, told: '装上了这一版。它仍停用着，启用之后才生效。' }
    },
  }
  render(
    <PluginPage
      governance={{ open: () => view, openIndependent: declaredOf({}).openIndependent }}
      tenant="t"
      pointAt={undefined}
      go={() => undefined}
      stock={stock}
    />,
  )
  const press = await screen.findByRole('button', { name: '装上「tool-kit」' })
  press.focus()
  fireEvent.click(press)
  const confirm = await screen.findByRole('button', { name: '装上' })
  confirm.focus()
  fireEvent.click(confirm)
  const said = '装上了这一版。它仍停用着，启用之后才生效。'
  await screen.findByText(said)
  const line = document.querySelector('.plugin-stock-sent')
  await waitFor(() => expect(document.activeElement).toBe(line))
  for (const next of [
    { kind: 'unreadable', notice: { kind: 'unavailable', text: '现在读不到' } },
    { kind: 'reading' },
    held,
  ] as const) {
    snapshot = next
    act(() => {
      for (const listener of listeners) listener()
    })
    expect(screen.getByText(said), next.kind).not.toBeNull()
    expect(document.activeElement, next.kind).toBe(line)
  }
})

it('offers what the application came with beside what is held, and not while one is being read', async () => {
  const fake = viewOf(null, true)
  const stock = {
    read: async () => ({
      kind: 'read' as const,
      plugins: [
        {
          name: 'excalidraw-view',
          summary: '看 Excalidraw 的图',
          version: 'v',
          standing: 'absent' as const,
          places: [],
          needs: [],
          hosts: [],
        },
      ],
    }),
    install: vi.fn(),
  }
  render(
    <PluginPage
      governance={fake.governance}
      tenant="t"
      pointAt={undefined}
      go={() => undefined}
      stock={stock}
    />,
  )
  await screen.findByRole('button', { name: '装上「excalidraw-view」' })
  const row = document.querySelector<HTMLElement>('[data-plugin-row]')
  if (row === null) throw new Error('nothing is held')
  fireEvent.click(row)
  await waitFor(() => expect(screen.queryByRole('heading', { name: '可以装上的' })).toBeNull())
})
