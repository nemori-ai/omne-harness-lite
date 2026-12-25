// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { PlaceTexts } from '../src/cordis.ts'
import {
  docs,
  foot,
  line,
  modO,
  plus,
  press,
  reads,
  settle,
  shop,
  TENANT,
  told,
  world,
  write,
  type More,
  type World,
} from './fixtures/attached-line-world.tsx'
import { attachedHere } from './fixtures/attached-world.ts'
import { providerOf, TAKEN } from './fixtures/shell.tsx'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

describe('what new sessions start with', () => {
  const texts = () => {
    const written: Record<string, string> = {}
    return {
      read: (tenant: string) => written[tenant] ?? null,
      write: (tenant: string, text: string) => void (written[tenant] = text),
    }
  }
  const create = (w: World) => {
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    return w.fake.next('create-session')
  }
  const attachedAll = async (device: PlaceTexts) => {
    const w = await world(attachedHere([shop]), { texts: device })
    w.answers.push(async () => {
      w.become(attachedHere([shop, docs, reads]))
      return { kind: 'done', unfinished: [], still: [] }
    })
    fireEvent.click(plus())
    await settle()
    await write('docs')
    await press('Enter')
    cleanup()
  }
  const ITEMS = [
    { workspace: 'wsp_shop', instance: 'wsi_shop', name: 'shop' },
    { workspace: 'wsp_docs', instance: 'wsi_docs', name: 'docs' },
    { workspace: 'wsp_api', instance: 'wsi_api', name: 'api', readonly: true },
  ]

  it('all that was attached last on this device, kept together first under the same request the session is made with', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    expect(document.querySelector('.omne-sessions-new-place')?.textContent).toBe('shop 等 3 个')
    expect(screen.getByRole('button', { name: /^新建会话/u }).title).toBe(
      '新会话会带上：shop（主工作区）、docs、api（只读）',
    )
    const made = await create(w)
    expect(made.body).toMatchObject({ resource: { kind: 'drb', drb: 'drb_new' } })
    const { createCallId } = made.body as { createCallId: string }
    expect(w.starts).toEqual([[TENANT, createCallId, ITEMS]])
  })

  it('one that cannot be used: no session is made, it says which and why, and one press makes it without', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    w.startWith({
      kind: 'refused',
      places: [{ at: 1, reason: '现在用不了', untold: false }],
      text: '有的挂不上',
    })
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    await settle()
    expect(screen.getByText('没有建成会话：「docs」现在用不了。')).toBeTruthy()
    expect(w.fake.calls.filter(call => call.operation === 'create-session')).toEqual([])
    w.startWith(null)
    fireEvent.click(screen.getByRole('button', { name: '不带它再建' }))
    await w.fake.next('create-session')
    expect(w.starts[1]?.[2]).toEqual([ITEMS[0], ITEMS[2]])
  })

  it('the main one cannot be used: another is not taken for it, the person says which is', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    w.startWith({
      kind: 'refused',
      places: [{ at: 0, reason: '现在用不了', untold: false }],
      text: '有的挂不上',
    })
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    await settle()
    expect(
      screen.getByText('没有建成会话：「shop」现在用不了。它是主工作区，先选另一个为主。'),
    ).toBeTruthy()
    const make = screen.getByRole('button', { name: '以它为主再建' })
    expect(make).toHaveProperty('disabled', true)
    fireEvent.pointerDown(screen.getByRole('combobox', { name: '选哪一个为主' }), {
      button: 0,
      ctrlKey: false,
      pointerType: 'mouse',
    })
    await settle()
    fireEvent.click(screen.getByRole('option', { name: 'api' }))
    await settle()
    w.startWith(null)
    fireEvent.click(make)
    await w.fake.next('create-session')
    expect(w.starts[1]?.[2]).toEqual([ITEMS[2], ITEMS[1]])
  })

  it('none can be used: it can be made without a workspace, and says that files are then not limited', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    const places = [0, 1, 2].map(at => ({ at, reason: '现在用不了', untold: false }))
    w.startWith({ kind: 'refused', places, text: '都挂不上' })
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    await settle()
    expect(screen.getByText(/不选工作区时不限目录。$/u)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '不选工作区建' }))
    expect((await w.fake.next('create-session')).body).not.toHaveProperty('resource')
  })

  const pressNew = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    await settle()
  }

  it('not known whether they were kept together: no session is asked for, and asking again asks the very same', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    w.startWith({ kind: 'unknown' })
    await pressNew()
    expect(screen.getByText('不知道要带的那几个工作区备好没有，会话还没有建。')).toBeTruthy()
    const asked = () => w.fake.calls.map(({ operation }) => operation)
    expect(asked()).not.toContain('create-session')
    expect(asked()).not.toContain('query-create-session')
    w.startWith(null)
    fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
    const made = await w.fake.next('create-session')
    expect(w.starts[1]).toEqual(w.starts[0])
    expect(made.body).toMatchObject({ createCallId: w.starts[0]?.[1] })
  })

  it('one that could not be told is not said to be of no use, and the same can be tried again', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    const reason = '现在核实不了，不等于用不了'
    w.startWith({ kind: 'refused', places: [{ at: 1, reason, untold: true }], text: 'x' })
    await pressNew()
    expect(screen.getByText(`没有建成会话：「docs」${reason}。`)).toBeTruthy()
    expect(screen.getByRole('button', { name: '不带它再建' })).toBeTruthy()
    w.startWith(null)
    fireEvent.click(screen.getByRole('button', { name: '再试一次' }))
    await w.fake.next('create-session')
    expect(w.starts[1]?.[2]).toEqual(ITEMS)
  })

  it('one of no use offers no trying again, and a list a person changed goes under a request of its own', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    w.startWith({
      kind: 'refused',
      places: [{ at: 1, reason: '现在用不了', untold: false }],
      text: 'x',
    })
    await pressNew()
    expect(screen.queryByRole('button', { name: '再试一次' })).toBeNull()
    w.startWith(null)
    fireEvent.click(screen.getByRole('button', { name: '不带它再建' }))
    await w.fake.next('create-session')
    expect(w.starts[1]?.[1]).not.toBe(w.starts[0]?.[1])
  })

  it('refused as a whole: it says why, and pressing again is a request of its own', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    w.startWith({ kind: 'refused', places: [], text: '这次的请求和之前的对不上，再做一次' })
    await pressNew()
    expect(screen.getByText('没有建成会话：这次的请求和之前的对不上，再做一次。')).toBeTruthy()
    w.startWith(null)
    fireEvent.click(screen.getByRole('button', { name: '再建一次' }))
    await w.fake.next('create-session')
    expect(w.starts[1]?.[1]).not.toBe(w.starts[0]?.[1])
    expect(w.starts[1]?.[2]).toEqual(ITEMS)
  })

  it('what was kept together was released before the session was made: it says so, and they are kept together anew', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    const made = await create(w)
    made.answer({ outcome: 'invalid', body: { resource: { reason: 'not-in-use' } } })
    await settle()
    expect(
      screen.getByText('没有建成会话：要带的那几个工作区刚才备好了，建的时候又用不了了。'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '再建一次' }))
    await w.fake.next('create-session')
    expect(w.starts[1]?.[1]).not.toBe(w.starts[0]?.[1])
    expect(w.starts[1]?.[2]).toEqual(ITEMS)
  })

  it('the picker beside 新建会话 takes one alone or one more', async () => {
    const w = await world(attachedHere([]), { texts: texts(), open: false })
    const open = async (words: string) => {
      fireEvent.click(screen.getByRole('button', { name: '新会话的工作区' }))
      await settle()
      await write(words)
    }
    await open('shop')
    expect(foot()).toBe('回车：新会话从它开始')
    await press('Enter')
    await open('docs')
    expect(foot()).toMatch(/^回车：新会话从它开始(⌘|Ctrl) 回车：再带上它$/u)
    await press('Enter', { ctrlKey: true, metaKey: true })
    await create(w)
    expect(w.starts[0]?.[2]).toEqual([ITEMS[0], ITEMS[1]])
  })

  describe('words said to a new session that was not made', () => {
    const PICTURE = {
      kind: 'image',
      ref: {
        storage: 'local',
        key: 'k1',
        mediaType: 'image/png',
        bytes: '11',
        digest: 'sha256:k1',
      },
    } as const
    const docsOut = {
      kind: 'refused',
      places: [{ at: 1, reason: '找不到', untold: false }],
      text: 'x',
    } as const
    const said = async (w: World) => {
      await act(async () => {
        providerOf(w.root, TAKEN.pictureIntake).attach({
          take: async () => ({ kind: 'taken', attachments: [PICTURE] }),
        } as never)
      })
      const [item] = w.shell.items('say')
      const handed = [{ name: 'a.png', bytes: new Uint8Array([137, 80, 78, 71]) }]
      let told: unknown = null
      void item!.say(TENANT, { kind: 'new' }, '看这个', handed).then(answer => (told = answer))
      await settle()
      return () => told
    }
    const sentAfter = async (w: World) => {
      const made = await w.fake.next('create-session')
      made.answer({ outcome: 'succeeded', body: { session: 'ses_n', recovered: false } })
      const { body } = await w.fake.next('send-input')
      const text = JSON.stringify(body)
      expect([text.includes('看这个'), text.includes('sha256:k1')]).toEqual([true, true])
      await settle()
      expect(w.fake.calls.filter(({ operation }) => operation === 'send-input')).toHaveLength(1)
    }
    const started = async () => {
      const device = texts()
      await attachedAll(device)
      return world(attachedHere([shop]), { texts: device, open: false })
    }
    const pressOn = async (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }))
      await settle()
    }

    it('whoever said them is told which one it was and why, and one press makes it without and sends them', async () => {
      const w = await started()
      w.startWith(docsOut)
      const told = await said(w)
      expect(told()).toEqual({ kind: 'failed', reason: '没有建成会话：「docs」找不到。' })
      expect(screen.getByText('你刚才说的那句还留着，建成之后一起发出去。')).toBeTruthy()
      w.startWith(null)
      await pressOn('不带它再建')
      await sentAfter(w)
    })

    it('not known at first and then refused, they still go with the session once it is made', async () => {
      const w = await started()
      w.startWith({ kind: 'unknown' })
      const told = await said(w)
      expect(told()).toEqual({ kind: 'unknown' })
      w.startWith(docsOut)
      await pressOn('再确认一次')
      w.startWith(null)
      await pressOn('不带它再建')
      await sentAfter(w)
    })

    it('another main one chosen, or none at all, they go too', async () => {
      const w = await started()
      w.startWith({ ...docsOut, places: [{ at: 0, reason: '找不到', untold: false }] })
      await said(w)
      fireEvent.pointerDown(screen.getByRole('combobox', { name: '选哪一个为主' }), {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      })
      await settle()
      fireEvent.click(screen.getByRole('option', { name: 'docs' }))
      await settle()
      w.startWith({ ...docsOut, places: [0, 1].map(at => ({ ...docsOut.places[0], at })) })
      await pressOn('以它为主再建')
      w.startWith(null)
      await pressOn('不选工作区建')
      await sentAfter(w)
    })

    it('refused for what is no matter of a workspace, making it again sends them', async () => {
      const w = await world(attachedHere([shop]), { texts: texts(), open: false })
      const told = await said(w)
      ;(await w.fake.next('create-session')).answer({ outcome: 'unavailable' })
      await settle()
      expect(told()).toMatchObject({ kind: 'failed' })
      await pressOn('再建一次')
      await sentAfter(w)
    })

    it('the only one it was to start in cannot be used: the note is told its name and why', async () => {
      const device = texts()
      const w = await world(attachedHere([]), { texts: device, open: false })
      fireEvent.click(screen.getByRole('button', { name: '新会话的工作区' }))
      await settle()
      await write('docs')
      await press('Enter')
      const told = await said(w)
      ;(await w.fake.next('create-session')).answer({
        outcome: 'invalid',
        body: { resource: { reason: 'instance-unavailable' } },
      })
      await settle()
      expect(told()).toEqual({
        kind: 'failed',
        reason: '没有建成会话：「docs」这个实例现在用不了。',
      })
      await pressOn('不选工作区建')
      await sentAfter(w)
    })
  })

  describe('at a server that takes only one', () => {
    const NOT_SEVERAL = '这个服务端还不支持一个会话挂几个工作区'
    const older = async (more: More = {}) => {
      const device = texts()
      await attachedAll(device)
      return world(attachedHere([shop]), { texts: device, older: true, ...more })
    }

    it('it starts with the main one alone and says so, naming those left out', async () => {
      const w = await older({ open: false })
      expect(document.querySelector('.omne-sessions-new-place')?.textContent).toBe('shop')
      const made = await create(w)
      expect(w.starts).toEqual([])
      expect(made.body).toMatchObject({
        resource: { kind: 'workspace', workspace: 'wsp_shop', instance: 'wsi_shop' },
      })
      made.answer({ outcome: 'succeeded', body: { session: 'ses_a', recovered: false } })
      await settle()
      expect(told()).toBe(`${NOT_SEVERAL}：这里只带了「shop」，没有带「docs」「api」`)
      fireEvent.click(within(line()).getByRole('button', { name: '关闭' }))
      expect(told()).toBeUndefined()
    })

    it('the line is not locked: another is put in its place as before, one more is told not to be possible', async () => {
      const w = await older()
      expect(line().textContent).not.toContain('连不上')
      fireEvent.click(plus())
      await settle()
      expect(told()).toBe(`${NOT_SEVERAL}，现在只能换成别的`)
      expect(screen.queryByRole('dialog')).toBeNull()
      await modO(w, 'docs')
      expect(foot()).toBe('回车：换成它')
      await press('Enter')
      expect(w.selects).toMatchObject([{ resource: { workspace: 'wsp_docs' } }])
      expect(w.asked).toEqual([])
    })
  })
})
