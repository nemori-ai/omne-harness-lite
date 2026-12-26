// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  again,
  choose,
  chips,
  composer,
  docs,
  field,
  foot,
  inSession,
  line,
  menuOf,
  modO,
  NAMED,
  option,
  plus,
  press,
  reads,
  retold,
  settle,
  shop,
  told,
  world,
  write,
  type World,
} from './fixtures/attached-line-world.tsx'
import { attachedHere, placed } from './fixtures/attached-world.ts'
import { listed, listPage } from './fixtures/frames.ts'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

const pressed = async (name: string) => {
  const button = again(name)
  button.focus()
  fireEvent.click(button)
  await settle()
}

describe('what is told on the line', () => {
  it('not known whether it was done, it is asked again or closed; either way the person writes on', async () => {
    const w = await world(attachedHere([shop, docs]))
    w.answers.push({ kind: 'unknown' }, { kind: 'unknown' })
    await choose('docs', '拿掉')
    await pressed('再查一次')
    expect(document.activeElement).toBe(composer())
    expect(told()).toBe('不知道拿掉没有，以现在显示的为准再查一次')
    await pressed('关闭')
    expect([told(), document.activeElement]).toEqual([undefined, composer()])
  })

  it('all of it replaced and nobody knew: read again and not so, it says it was not; that can be closed', async () => {
    const w = await world(attachedHere([shop, docs]))
    w.selectAnswers.push({ outcome: 'unknown' })
    await modO(w, '写论文')
    await press('Enter')
    expect(told()).toBe('不知道换成没有，以现在显示的为准再查一次')
    await pressed('再查一次')
    expect([told(), document.activeElement]).toEqual(['没有换成', composer()])
    await pressed('关闭')
    expect(told()).toBeUndefined()
  })

  it.each(['大家一起改', '复制一份只给这里', '先不改'])('%s: the person writes on', async name => {
    const w = await world(attachedHere([shop, docs], { drb: NAMED }))
    w.answers.push({ kind: 'shared', sessions: ['ses_b'] })
    await choose('docs', '拿掉')
    await pressed(name)
    expect(document.activeElement).toBe(composer())
  })

  it('what could not be read, once read, leaves the person writing', async () => {
    const w = await world(attachedHere([shop]))
    w.goAway('连不上服务')
    await retold(w)
    w.goAway(null)
    await pressed('再读一次')
    expect(document.activeElement).toBe(composer())
  })
})

describe('asked before a DRB of others is changed', () => {
  const asks = async (name: string, action: string, sessions = ['ses_b']) => {
    const w = await world(attachedHere([shop, docs, reads], { drb: NAMED }))
    w.answers.push({ kind: 'shared', sessions })
    await choose(name, action)
    return screen.getByRole('group', { name: '「写论文」别的会话也在用' })
  }
  it.each([
    ['docs', '拿掉', '这次要拿掉「docs」。'],
    ['docs', '设为主工作区', '这次要把「docs」设为主工作区。'],
    ['docs', '只当参考，不许改', '这次要把「docs」标成只读。'],
    ['api 只读', '改成能写', '这次要把「api」改成能写。'],
  ])('%s, %s: it says what is about to be done', async (name, action, words) => {
    expect((await asks(name, action)).textContent).toContain(words)
  })

  it.each([
    ['attach', '这次要再挂上「admin」。'],
    ['replace', '这次要把主工作区换成「admin」。'],
  ])('a pick to %s says so too', async (how, words) => {
    const w = await world(attachedHere([shop, docs], { drb: NAMED }))
    w.answers.push({ kind: 'shared', sessions: ['ses_b'] })
    await modO(w, 'admin')
    await press('Enter', how === 'attach' ? { ctrlKey: true, metaKey: true } : {})
    expect(line().textContent).toContain(words)
  })

  it('of more than three sessions the rest are one press away', async () => {
    const w = await world(attachedHere([shop, docs], { drb: NAMED }), { open: false })
    const ids = ['甲', '乙', '丙', '丁', '戊'].map((title, at) =>
      listed(`ses_${String(at)}`, title),
    )
    ;(await w.fake.next('list-sessions')).answer(listPage(ids))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^甲/u }))
    await settle()
    w.answers.push({ kind: 'shared', sessions: ['ses_1', 'ses_2', 'ses_3', 'ses_4', 'ses_x'] })
    await choose('docs', '拿掉')
    expect(line().textContent).toContain('「乙」、「丙」、「丁」、另外 2 个会话。')
    const more = again('列出全部')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(line().textContent).toContain('「乙」、「丙」、「丁」、「戊」、另外 1 个会话。')
    fireEvent.click(again('收起'))
    expect(line().textContent).toContain('「丁」、另外 2 个会话。')
  })
})

describe('once the session is frozen', () => {
  const frozen = async (w: World) => {
    w.fake.listChanged()
    await act(async () => new Promise(resolve => setTimeout(resolve, 300)))
    ;(await w.fake.next('list-sessions')).answer(
      listPage([{ ...listed('ses_a', '甲'), lifecycle: 'frozen' }]),
    )
    await settle()
  }
  const opened = async () => {
    const w = await world(attachedHere([shop, docs], { drb: NAMED }), { open: false })
    ;(await w.fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^甲/u }))
    await settle()
    return w
  }

  it('what is told can only be closed: nothing in it changes the session any more', async () => {
    const w = await opened()
    w.answers.push({ kind: 'unknown' })
    await choose('docs', '拿掉')
    await frozen(w)
    expect(told()).toBe('不知道拿掉没有，以现在显示的为准')
    expect(within(line()).queryByRole('button', { name: '再查一次' })).toBeNull()
    fireEvent.click(again('关闭'))
    expect(told()).toBeUndefined()
  })

  it('what is asked is not asked any more', async () => {
    const w = await opened()
    w.answers.push({ kind: 'shared', sessions: ['ses_b'] })
    await choose('docs', '拿掉')
    await frozen(w)
    expect(screen.queryByRole('group', { name: /别的会话也在用/u })).toBeNull()
    expect(w.asked).toHaveLength(1)
  })
})

describe('one that cannot be used', () => {
  const out = (reason: string) => ({ kind: 'unusable', reason }) as const
  it('its hint has why and where it was; where that is not known it says so', async () => {
    const w = await world(
      attachedHere([
        placed('docs', { standing: out('它的目录不在了') }),
        placed('far', { standing: { kind: 'unread', reason: '现在问不到它' } }),
      ]),
    )
    expect(chips()).toEqual(['docs · 用不了', 'far · 暂时读不出'])
    expect(again('docs · 用不了').title).toBe('它的目录不在了。/srv/docs')
    expect(again('far · 暂时读不出').title).toBe('现在问不到它。说不出它在哪个目录')
    expect(w.asked).toEqual([])
  })

  it('two of one name are told apart by where they were, whether or not they can be used', async () => {
    const other = placed('admin', { name: 'docs', standing: out('它的目录不在了') })
    await world(attachedHere([placed('docs', { standing: out('它的目录不在了') }), other, shop]))
    expect(chips()).toEqual(['/srv/docs · 用不了', '/srv/admin · 用不了', 'shop'])
  })
})

describe('the menu of one', () => {
  it('what cannot be done now is reached by the keys, says why, and does nothing', async () => {
    const w = await world(attachedHere([shop, docs]))
    const items = await menuOf('shop')
    expect(items[1]).toEqual(['设为主工作区它已经是主工作区', true])
    const [first, main] = screen.getAllByRole('menuitem')
    act(() => first!.focus())
    fireEvent.keyDown(first!, { key: 'ArrowDown' })
    await settle()
    expect(document.activeElement).toBe(main)
    fireEvent.keyDown(main!, { key: 'Enter' })
    await settle()
    expect([w.asked, screen.getAllByRole('menuitem').length]).toEqual([[], 4])
  })

  it('only to be read says beside it what is not kept from: where a command writes by itself', async () => {
    const w = await world(attachedHere([shop, docs]))
    expect((await menuOf('docs'))[2]).toEqual([
      '只当参考，不许改命令跑起来之后自己写到哪里，核不到',
      false,
    ])
    w.become(attachedHere([shop, placed('docs', { readonly: true })]))
    fireEvent.click(screen.getByRole('menuitem', { name: /^只当参考/u }))
    await settle()
    expect(chips()).toEqual(['shop', '*docs 只读'])
    expect(again('docs 只读').title).toBe(
      '只读，不许改：/srv/docs。命令跑起来之后自己写到哪里，核不到',
    )
  })
})

describe('the picker', () => {
  it('is named by what it was opened to do', async () => {
    const w = await world(attachedHere([shop]))
    fireEvent.click(plus())
    await settle()
    expect(screen.getByRole('combobox', { name: '再挂一个工作区' })).toBe(document.activeElement)
    expect(screen.getByRole('dialog', { name: '再挂一个工作区' })).toBeTruthy()
    await press('Escape')
    await modO(w)
    expect(field()).toBe(document.activeElement)
    expect(w.shell.items('actions').find(each => each.id === 'session.workspaces')?.title).toBe(
      '换或挂工作区',
    )
  })

  it('Escape while words are being composed leaves it open', async () => {
    const w = await world(attachedHere([shop]))
    await modO(w)
    await press('Escape', { isComposing: true })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    await press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a DRB that is attached beside is ticked; put in place it still takes everything with it', async () => {
    const brought = { drb: 'drb_1', title: '写论文' }
    const w = await world(attachedHere([shop, placed('notes', { brought })]))
    await modO(w, '写论文')
    expect(within(option(/^写论文/u)).getByLabelText('已经挂着')).toBeTruthy()
    expect(foot()).toBe('回车：整份换成它，挂着的都不留')
    await press('Escape')
    fireEvent.click(plus())
    await settle()
    await write('写论文')
    expect(foot()).toMatch(/^回车：已经挂着，不变/u)
  })
})

const callIn = (name: string) => ({
  id: 'later',
  producer: { kind: 'tool', call: 'later' },
  label: { intent: '后来才跑的', tool: 'Shell', command: 'execute', preview: '' },
  source: 'launched',
  status: 'running',
  stop: null,
  lastLine: null,
  openedIn: { workspace: `wsp_${name}`, instance: `wsi_${name}` },
})

describe('how much one change asks the server', () => {
  const counted = async () => {
    const w = await world(attachedHere([shop, docs]))
    await act(async () => new Promise(resolve => setTimeout(resolve, 450)))
    const client = w.fake.client as unknown as Record<string, () => Promise<unknown>>
    const read = client['read-resource-selection']!
    const asked = { selection: 0, attached: 0 }
    let answered: () => void = () => undefined
    client['read-resource-selection'] = async () => {
      asked.selection += 1
      await new Promise<void>(resolve => (answered = resolve))
      return read()
    }
    w.onRead(() => (asked.attached += 1))
    return { w, asked, answer: () => answered() }
  }

  it('told by the answer what is attached now, it is done at once: that is not read, and what is said to have changed meanwhile is read once after', async () => {
    const { w, asked, answer } = await counted()
    const here = attachedHere([shop])
    w.answers.push(async () => {
      w.tell()
      w.become(here)
      return { kind: 'done', unfinished: [], still: [], here: w.now() }
    })
    await choose('docs', '拿掉')
    await act(async () => w.tell())
    expect([chips(), line().hasAttribute('aria-busy')]).toEqual([['shop'], false])
    expect(asked).toEqual({ selection: 1, attached: 0 })
    await act(async () => answer())
    await act(async () => new Promise(resolve => setTimeout(resolve, 450)))
    await act(async () => answer())
    await settle()
    expect(asked).toEqual({ selection: 2, attached: 1 })
    expect(chips()).toEqual(['shop'])
  })

  it('not told by the answer, both are read, side by side', async () => {
    const { w, asked, answer } = await counted()
    w.become(attachedHere([shop]))
    await choose('docs', '拿掉')
    expect(asked).toEqual({ selection: 1, attached: 1 })
    expect(line().getAttribute('aria-busy')).toBe('true')
    await act(async () => answer())
    await settle()
    expect([chips(), line().hasAttribute('aria-busy')]).toEqual([['shop'], false])
  })

  it('what the person let be written is not drawn as only read by what the session said before', async () => {
    const w = await world(attachedHere([shop, reads]), {
      session: {
        attached: [
          inSession(shop.at!, 'shop'),
          { ...inSession(reads.at!, 'api'), writable: false },
        ],
      },
    })
    const client = w.fake.client as unknown as Record<string, () => Promise<unknown>>
    w.answers.push(async () => {
      client['read-resource-selection'] = () => new Promise(() => undefined)
      w.become(attachedHere([shop, placed('api')]))
      return { kind: 'done', unfinished: [], still: [], here: w.now() }
    })
    await choose('api 只读', '改成能写')
    expect(chips()).toEqual(['shop', 'api'])
  })
})

describe('while a change is on its way', () => {
  it('one more is offered and cannot be pressed; no chip is drawn without its place in the row', async () => {
    const w = await world(attachedHere([shop, reads]))
    w.answers.push(() => new Promise(() => undefined))
    await choose('shop', '只当参考，不许改')
    expect(chips()).toEqual(['*shop 只读', '*api 只读'])
    expect(plus()).toHaveProperty('disabled', true)
  })
})

it('the last one stopped, the person writes on', async () => {
  const w = await world(attachedHere([shop, docs]))
  const client = w.fake.client as unknown as Record<string, unknown>
  let calls: object[] = [callIn('docs')]
  client['list-background-calls'] = async () => ({ outcome: 'succeeded', body: { calls } })
  client['stop-call'] = async () => {
    calls = []
    return { outcome: 'succeeded', body: {} }
  }
  w.become(attachedHere([shop]))
  await choose('docs', '拿掉')
  await pressed('停止 后来才跑的')
  expect([line().textContent, document.activeElement]).toEqual(['shop', composer()])
})

it('what still runs in what was taken away is not looked for any more once nothing does', async () => {
  const w = await world(attachedHere([shop, docs]))
  const client = w.fake.client as unknown as Record<string, unknown>
  let calls: object[] = []
  client['list-background-calls'] = async () => ({ outcome: 'succeeded', body: { calls } })
  w.become(attachedHere([shop]))
  await choose('docs', '拿掉')
  calls = [callIn('docs')]
  await act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  expect(line().textContent).toBe('shop')
})
