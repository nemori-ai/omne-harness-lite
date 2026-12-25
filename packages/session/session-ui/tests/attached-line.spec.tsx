// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type {
  AttachedHere,
  DrbChoiceSource,
  PlaceTexts,
  WorkspaceChoice,
  WorkspaceChoiceSource,
} from '../src/cordis.ts'
import { attachedHere, attachedWorld, markOn, placed } from './fixtures/attached-world.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const choice = (name: string): WorkspaceChoice => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  label: name,
  path: `/srv/${name}`,
  selectable: true,
  note: null,
})
const workspaces: WorkspaceChoiceSource = {
  list: async () => ({ kind: 'listed', choices: ['shop', 'docs', 'admin'].map(choice) }),
}
const drbs: DrbChoiceSource = {
  list: async () => ({
    kind: 'listed',
    choices: [{ drb: 'drb_1', label: '写论文', selectable: true, note: null }],
  }),
  title: async () => '写论文',
}
const NAMED = { drb: 'drb_1', title: '写论文', named: true }

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

async function settle(): Promise<void> {
  for (let twice = 0; twice < 2; twice += 1)
    await act(async () => {
      for (let round = 0; round < 8; round += 1) await Promise.resolve()
      await new Promise(resolve => setTimeout(resolve, 0))
    })
}

const inSession = (
  { workspace, instance, subdirectory }: NonNullable<AttachedHere['places'][number]['at']>,
  name: string,
) => ({
  workspace,
  instance,
  subdirectory,
  name,
  writable: true,
  state: 'usable',
  directory: `/srv/${name}`,
  reason: null,
})

type More = Readonly<{
  session?: object
  texts?: PlaceTexts
  open?: boolean
  drbPlace?: (drb: string) => { page: string; subject: string }
}>

/** A session open with this attached; the session's own answer follows what its keeper says. */
async function world(first: AttachedHere, more: More = {}) {
  const fake = createFakeClient()
  const kept = attachedWorld(first)
  let here = first
  let session = more.session ?? {}
  const selects: Record<string, unknown>[] = []
  const answers: object[] = []
  const client = fake.client as unknown as Record<string, unknown>
  client['read-resource-selection'] = async () => {
    const { places, drb } = here
    const [only] = places
    const alone = only?.at ?? null
    const resource =
      drb !== null
        ? { kind: 'drb', drb: drb.drb }
        : alone === null
          ? null
          : { kind: 'workspace', workspace: alone.workspace, instance: alone.instance }
    return {
      outcome: 'succeeded',
      body: {
        resource,
        state: resource === null ? 'default' : 'attached',
        directory: '/srv/default',
        roots: [],
        reason: null,
        revision: '1',
        attached: places.flatMap(({ at, name }) => (at === null ? [] : [inSession(at, name)])),
        ...session,
      },
    }
  }
  client['select-resource'] = async (body: Record<string, unknown>) => {
    selects.push(body)
    return answers.shift() ?? { outcome: 'succeeded', body: { controlId: 'c', directory: null } }
  }
  const view = await mountModule(fake.client, TENANT, {
    ...(more.texts === undefined ? {} : { placeTexts: more.texts }),
    ...(more.drbPlace === undefined ? {} : { drbPlace: more.drbPlace }),
  })
  await act(async () => {
    providerOf(view.root, TAKEN.workspaceChoices).attach(workspaces)
    providerOf(view.root, TAKEN.drbChoices).attach(drbs)
    providerOf(view.root, TAKEN.attachedPlaces).attach(kept.source)
  })
  await settle()
  if (more.open !== false) {
    fireEvent.click(screen.getByRole('button', { name: /^新建会话/u }))
    ;(await fake.next('create-session')).answer({
      outcome: 'succeeded',
      body: { session: 'ses_a', recovered: false },
    })
    await settle()
  }
  const become = (next: AttachedHere, nextSession: object = {}): void => {
    here = next
    session = nextSession
    kept.become(next)
  }
  return { ...view, fake, ...kept, become, selects, selectAnswers: answers }
}
type World = Awaited<ReturnType<typeof world>>

const line = () => document.querySelector<HTMLElement>('.omne-attached')!
const chips = () =>
  [...line().querySelectorAll('.omne-attached-chip')].map(
    chip => `${chip.querySelector('svg') === null ? '' : '*'}${chip.textContent ?? ''}`,
  )
const composer = () => screen.getByRole('textbox', { name: '输入消息' })
const field = () => screen.getByRole('combobox', { name: '换工作区' })
const foot = () => document.querySelector('.omne-place-foot > p')?.textContent
const told = () => line().querySelector('[data-inline-notice]')?.textContent
const plus = () => within(line()).getByRole('button', { name: '再挂一个工作区' })
const option = (name: RegExp) => screen.getByRole('option', { name })

async function menuOf(name: string): Promise<readonly (readonly [string | null, boolean])[]> {
  fireEvent.pointerDown(within(line()).getByRole('button', { name }), { button: 0, ctrlKey: false })
  await settle()
  return screen
    .getAllByRole('menuitem')
    .map(item => [item.textContent, item.hasAttribute('data-disabled')] as const)
}
async function choose(name: string, action: string): Promise<void> {
  await menuOf(name)
  fireEvent.click(screen.getByRole('menuitem', { name: action }))
  await settle()
}
async function modO({ shell }: World, words?: string): Promise<void> {
  const action = shell.items('actions').find(each => each.id === 'session.workspaces')!
  await act(async () => void action.run(words))
  await settle()
}
async function write(words: string): Promise<void> {
  fireEvent.change(document.activeElement!, { target: { value: words } })
  await settle()
}
async function press(key: string, more: object = {}): Promise<void> {
  fireEvent.keyDown(document.activeElement!, { key, ...more })
  await settle()
}
const shop = placed('shop')
const docs = placed('docs')
const reads = placed('api', { readonly: true })

describe('the line of what is attached', () => {
  it('one chip each, the main one first, what is only read with a lock, a way to attach one more at the end', async () => {
    await world(attachedHere([shop, docs, reads]))
    expect(chips()).toEqual(['shop', 'docs', '*api'])
    const buttons = within(line()).getAllByRole('button')
    expect(buttons.at(-1)).toBe(plus())
    expect(within(line()).getByRole('button', { name: 'api' }).title).toBe('只读，不许改：/srv/api')
  })

  it('a DRB with a name stands first and is opened from the menu; what it brought from inside is changed there', async () => {
    const brought = { drb: 'drb_2', title: '草稿' }
    const here = attachedHere([shop, placed('notes', { brought })], { drb: NAMED })
    const w = await world(here, { drbPlace: drb => ({ page: 'drbs', subject: drb }) })
    expect(chips()).toEqual(['*写论文', 'shop', 'notes'])
    const why = '它是「草稿」带来的，要去那一份里改'
    expect(await menuOf('notes')).toEqual([
      ['换成别的…换的是主工作区，这一个先拿掉再挂别的', true],
      [`设为主工作区${why}`, true],
      [`只当参考，不许改${why}`, true],
      [`拿掉${why}`, true],
      ['打开这份 DRB', false],
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: '打开这份 DRB' }))
    await settle()
    expect([w.shell.navigated.at(-1), w.shell.subjects.at(-1)]).toEqual(['drbs', 'drb_2'])
    await choose('写论文', '打开这份 DRB')
    expect(w.shell.subjects.at(-1)).toBe('drb_1')
  })

  it.each([
    ['nothing chosen', {}, '不选工作区', ''],
    ['all taken away', { emptied: true }, '没有工作区', '读写都不许；要不限目录，选「不选工作区」'],
  ])(
    '%s: one chip that opens the picker, and nothing beside it to attach with',
    async (_name, session, words, beside) => {
      await world(attachedHere([]), { session })
      expect(line().textContent).toBe(`${words}${beside}`)
      fireEvent.click(within(line()).getByRole('button', { name: words }))
      await settle()
      expect(document.activeElement).toBe(field())
      await write('docs')
      expect(foot()).toBe('回车：挂上它')
      expect(screen.queryByRole('button', { name: '再挂上它' })).toBeNull()
    },
  )

  it('one that cannot be used says so, with why in its hint', async () => {
    await world(
      attachedHere([
        shop,
        placed('docs', { standing: { kind: 'unusable', reason: '现在用不了' } }),
      ]),
    )
    expect(chips()).toEqual(['shop', 'docs · 用不了'])
  })

  it('when it cannot be read what is attached nothing is changed, it says why, and is read again on asking', async () => {
    const w = await world(attachedHere([shop]))
    w.goAway('连不上服务')
    await act(async () => w.tell())
    await settle()
    expect(line().textContent).toBe('shop现在改不了：连不上服务')
    expect(within(line()).queryByRole('button', { name: 'shop' })).toBeNull()
    w.goAway(null)
    fireEvent.click(within(line()).getByRole('button', { name: '再读一次' }))
    await settle()
    expect(within(line()).getByRole('button', { name: 'shop' })).toBeTruthy()
  })

  it('is read again when its keeper says it may have changed, and nobody listens once it is gone', async () => {
    const w = await world(attachedHere([shop]))
    w.become(attachedHere([shop, docs]))
    await act(async () => w.tell())
    await settle()
    expect(chips()).toEqual(['shop', 'docs'])
    cleanup()
    expect(w.listeners.size).toBe(0)
  })

  it('a frozen session shows it and changes nothing', async () => {
    const w = await world(attachedHere([shop, docs]), { open: false })
    ;(await w.fake.next('list-sessions')).answer(
      listPage([{ ...listed('ses_f', '冻住的'), lifecycle: 'frozen' }]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^冻住的/u }))
    await settle()
    expect([line().textContent, within(line()).queryAllByRole('button')]).toEqual(['shopdocs', []])
  })
})

describe('changing one of them', () => {
  it.each([
    ['docs', '设为主工作区', 'make-main', ['docs', 'shop', '*api'], []],
    ['docs', '只当参考，不许改', 'set-read-only', ['shop', '*docs', '*api'], []],
    ['api', '改成能写', 'set-read-only', ['shop', 'docs', 'api'], ['mark-api', 'mark-old']],
    ['docs', '拿掉', 'detach', ['shop', '*api'], ['mark-api', 'mark-old']],
  ] as const)(
    '%s, %s: sent with the version seen, shown at once, and what the person lets go of goes with it',
    async (name, action, kind, shown, frees) => {
      const held = [markOn('api', { attached: true }), markOn('old')]
      const w = await world(attachedHere([shop, docs, reads], { held }))
      const seen = w.seen()
      let answer: (value: never) => void = () => undefined
      w.answers.push(() => new Promise(resolve => (answer = resolve as never)))
      await choose(name, action)
      expect(w.asked).toMatchObject([{ seen, change: { kind, place: { key: name } }, way: null }])
      expect(w.asked[0]?.frees).toEqual(frees)
      expect([chips(), line().getAttribute('aria-busy')]).toEqual([shown, 'true'])
      expect(document.activeElement).toBe(composer())
      answer({ kind: 'done', unfinished: [], still: [] } as never)
      await settle()
      expect(line().hasAttribute('aria-busy')).toBe(false)
    },
  )

  it.each([
    [{ kind: 'changed' }, '刚才别处改过，再看一眼'],
    [{ kind: 'refused', text: '找不到它' }, '没有拿掉：找不到它'],
  ] as const)(
    '%j: nothing changed here, the line shows how it is now and says so',
    async (answer, words) => {
      const w = await world(attachedHere([shop, docs]))
      w.answers.push(async () => {
        w.become(attachedHere([shop, docs, placed('admin')]))
        return answer
      })
      await choose('docs', '拿掉')
      expect([chips(), told()]).toEqual([['shop', 'docs', 'admin'], words])
      const before = w.asked[0]!.seen
      await choose('docs', '拿掉')
      expect(w.asked[1]?.seen).toEqual(w.seen())
      expect(w.asked[1]?.seen).not.toEqual(before)
    },
  )

  it('not known whether it was done: it says so, and asking again sends the very same and tells what came of it', async () => {
    const w = await world(attachedHere([shop, docs]))
    w.answers.push({ kind: 'unknown' }, async () => {
      w.become(attachedHere([shop]))
      return { kind: 'done', unfinished: [], still: [] }
    })
    await choose('docs', '拿掉')
    expect(told()).toBe('不知道拿掉没有，以现在显示的为准再查一次')
    fireEvent.click(within(line()).getByRole('button', { name: '再查一次' }))
    await settle()
    expect(w.asked[1]).toEqual(w.asked[0])
    expect([chips(), told()]).toEqual([['shop'], undefined])
  })

  it('not known, and then seen to be so: it is said no longer', async () => {
    const w = await world(attachedHere([shop, docs]))
    w.answers.push({ kind: 'unknown' })
    await choose('docs', '拿掉')
    w.become(attachedHere([shop]))
    await act(async () => w.tell())
    await settle()
    expect([chips(), told()]).toEqual([['shop'], undefined])
  })

  it('what is not finished in what was taken away is said', async () => {
    const w = await world(attachedHere([shop, docs]))
    w.answers.push({ kind: 'done', unfinished: ['还有 3 个文件没合，收口时照样合'], still: [] })
    await choose('docs', '拿掉')
    expect(told()).toBe('「docs」还有 3 个文件没合，收口时照样合')
    fireEvent.click(within(line()).getByRole('button', { name: '关闭' }))
    expect(told()).toBeUndefined()
  })
})

describe('what still keeps the session from writing', () => {
  const still = { place: 'docs', marked: 'docs', why: '这是源，不许改', instead: '去副本里改' }

  it('what was taken away and still is not to be changed stands on the line, and is let go of by its own mark alone', async () => {
    const old = markOn('old', { directories: ['/srv/old', '/srv/older'] })
    const w = await world(attachedHere([shop, docs], { held: [old, markOn('gone')] }))
    expect(chips()).toEqual(['shop', 'docs', '*old · 已拿掉，仍不许改', '*gone · 已拿掉，仍不许改'])
    const chip = within(line()).getByRole('button', { name: 'old · 已拿掉，仍不许改' })
    expect(chip.title).toContain('/srv/old、/srv/older')
    expect(await menuOf('old · 已拿掉，仍不许改')).toEqual([['放开，允许改', false]])
    expect(w.selects).toEqual([])
    w.become(attachedHere([shop, docs], { held: [markOn('gone')] }))
    fireEvent.click(screen.getByRole('menuitem', { name: '放开，允许改' }))
    await settle()
    expect(w.selects).toMatchObject([
      {
        resource: { kind: 'drb', drb: 'drb_own' },
        seen: { resource: { kind: 'drb', drb: 'drb_own' }, emptied: false },
        frees: ['mark-old'],
      },
    ])
    expect(chips()).toEqual(['shop', 'docs', '*gone · 已拿掉，仍不许改'])
  })

  it.each([{}, { emptied: true }])(
    'what may be named by where it is is let go of where that is kept, by its own mark alone: %j',
    async session => {
      const ref = { kind: 'workspace', identity: 'wsp_old' }
      const held = [markOn('old', { ref }), markOn('gone')]
      const w = await world(attachedHere('emptied' in session ? [] : [shop], { held }), { session })
      w.become(
        attachedHere('emptied' in session ? [] : [shop], { held: [markOn('gone')] }),
        session,
      )
      await choose('old · 已拿掉，仍不许改', '放开，允许改')
      expect(w.selects).toEqual([])
      expect(w.asked).toMatchObject([
        { change: { kind: 'set-read-only', readonly: false, place: { ref } }, frees: ['mark-old'] },
      ])
      expect(chips().at(-1)).toBe('*gone · 已拿掉，仍不许改')
      expect(told()).toBeUndefined()
    },
  )

  it('what is attached and marked has its lock on its own chip, not a second one', async () => {
    await world(attachedHere([shop, reads], { held: [markOn('api', { attached: true })] }))
    expect(chips()).toEqual(['shop', '*api'])
  })

  it('a place not marked itself but kept from being written by another mark is shown so, by what the session says', async () => {
    const session = {
      attached: [inSession(shop.at!, 'shop'), { ...inSession(docs.at!, 'docs'), writable: false }],
    }
    const w = await world(attachedHere([shop, docs], { held: [markOn('docs')] }), { session })
    expect(chips()).toEqual(['shop', '*docs', '*docs · 已拿掉，仍不许改'])
    w.answers.push({ kind: 'done', unfinished: [], still: [still] })
    await choose('docs', '改成能写')
    expect(w.asked).toMatchObject([
      { change: { kind: 'set-read-only', readonly: false }, frees: ['mark-docs'] },
    ])
    expect(told()).toBe('「docs」还是不许改：这是源，不许改。去副本里改')
  })

  it('with everything taken away a mark is let go of too, and still nothing is attached', async () => {
    const here = attachedHere([], { held: [markOn('old'), markOn('gone')] })
    const w = await world(here, { session: { emptied: true } })
    w.become(attachedHere([], { held: [markOn('gone')] }), { emptied: true })
    await choose('old · 已拿掉，仍不许改', '放开，允许改')
    expect(w.selects).toMatchObject([
      {
        resource: null,
        emptied: true,
        seen: { resource: null, emptied: true },
        frees: ['mark-old'],
      },
    ])
    expect(chips()).toEqual(['没有工作区', '*gone · 已拿掉，仍不许改'])
    await choose('gone · 已拿掉，仍不许改', '放开，允许改')
    expect(w.selects[1]).toMatchObject({ emptied: true, frees: ['mark-gone'] })
  })

  it.each([
    [
      { why: 'untold', name: 'old' },
      '现在哪里都写不了：「old」不许改，却一直说不出它在哪个目录。放开它才写得进去',
    ],
    [
      { why: 'too-many', kept: 258, most: 256 },
      '现在哪里都写不了：拿掉了仍不许改的有 258 处，最多 256 处。再放开 2 处才写得进去，例如「old」「gone」',
    ],
  ])('why nothing can be written stands on the line: %j', async (unwritable, words) => {
    const held = [markOn('old'), markOn('gone'), markOn('more')]
    await world(attachedHere([shop], { held }), { session: { unwritable } })
    expect(line().textContent).toContain(words)
  })

  it('choosing to work without a workspace lets go of all that was seen, and of nothing made since', async () => {
    const w = await world(attachedHere([shop], { held: [markOn('old'), markOn('gone')] }))
    await modO(w)
    fireEvent.click(option(/^不选工作区/u))
    await settle()
    expect(w.selects).toMatchObject([{ resource: null, frees: ['mark-old', 'mark-gone'] }])
  })
})

describe('what still runs in what was taken away', () => {
  const call = (id: string, name: string | null, more: object = {}) => ({
    id,
    producer: { kind: 'tool', call: `call-${id}` },
    label: { intent: `跑 ${id}`, tool: 'Shell', command: 'execute', preview: '' },
    source: 'launched',
    status: 'running',
    stop: null,
    lastLine: null,
    openedIn: name === null ? null : { workspace: `wsp_${name}`, instance: `wsi_${name}` },
    ...more,
  })
  const left = () => within(line()).queryByRole('group', { name: '拿掉的里面还在跑的' })
  const rows = () => [...(left()?.querySelectorAll('li') ?? [])].map(each => each.textContent ?? '')

  async function running(first: AttachedHere, ...calls: readonly object[]) {
    const w = await world(first)
    const stops: object[] = []
    let now = calls
    const client = w.fake.client as unknown as Record<string, unknown>
    client['list-background-calls'] = async () => ({ outcome: 'succeeded', body: { calls: now } })
    client['stop-call'] = async (body: { producer: object }) => {
      stops.push(body.producer)
      return { outcome: 'succeeded', body: {} }
    }
    return { ...w, stops, runs: (...next: readonly object[]) => void (now = next) }
  }

  it('is listed, each with a way to stop it; what is not stopped is left alone, and what cannot be told has a line of its own', async () => {
    const w = await running(
      attachedHere([shop, docs]),
      call('b1', 'docs'),
      call('b2', 'shop'),
      call('b3', 'docs'),
      call('b4', null),
      call('b5', 'docs', { status: 'ended-pending' }),
    )
    expect(left()).toBeNull()
    w.become(attachedHere([shop]))
    await choose('docs', '拿掉')
    expect(left()?.querySelector('p')?.textContent).toBe(
      '「docs」已经不挂在这里，它里面还有 2 项在跑。不停的照样跑完。',
    )
    expect(rows()).toEqual(['跑 b1', '跑 b3'])
    expect(left()?.textContent).toContain('另有 1 项说不出开在哪个工作区：跑 b4')
    expect(w.stops).toEqual([])
    fireEvent.click(within(left()!).getByRole('button', { name: '停止 跑 b3' }))
    w.runs(call('b1', 'docs'), call('b2', 'shop'), call('b4', null))
    await settle()
    expect(w.stops).toEqual([{ kind: 'tool', call: 'call-b3' }])
    expect(rows()).toEqual(['跑 b1'])
    fireEvent.click(within(left()!).getByRole('button', { name: '关闭' }))
    expect(left()).toBeNull()
    expect(w.stops).toHaveLength(1)
  })

  it('stays listed while the person takes away another, and goes when it is attached again', async () => {
    const w = await running(
      attachedHere([shop, docs, reads]),
      call('b1', 'docs'),
      call('b2', 'api'),
    )
    w.become(attachedHere([shop, reads]))
    await choose('docs', '拿掉')
    w.become(attachedHere([shop]))
    await choose('api', '拿掉')
    expect(rows()).toEqual(['跑 b1 · docs', '跑 b2 · api'])
    w.become(attachedHere([shop, docs]))
    await act(async () => w.tell())
    await settle()
    expect(rows()).toEqual(['跑 b2'])
  })

  it('is listed for each that a change put out, whatever took its place', async () => {
    const w = await running(attachedHere([shop, docs]), call('b1', 'shop'), call('b2', 'docs'))
    w.become(attachedHere([]))
    await modO(w)
    fireEvent.click(option(/^不选工作区/u))
    await settle()
    expect(rows()).toEqual(['跑 b1 · shop', '跑 b2 · docs'])
  })

  it('is listed though the keeper says at once that something changed, and the read of that is still on its way', async () => {
    const w = await running(attachedHere([shop, docs]), call('b1', 'docs'))
    const client = w.fake.client as unknown as Record<string, () => Promise<unknown>>
    const read = client['read-resource-selection']!
    const reads: (() => void)[] = []
    w.answers.push(async () => {
      w.become(attachedHere([shop]))
      client['read-resource-selection'] = () =>
        new Promise(resolve => reads.push(() => resolve(read())))
      setTimeout(() => w.tell())
      return { kind: 'done', unfinished: [], still: [] }
    })
    await choose('docs', '拿掉')
    expect(reads).toHaveLength(2)
    reads[0]!()
    await settle()
    expect(chips()).toEqual(['shop'])
    expect(rows()).toEqual(['跑 b1'])
  })

  it('what cannot be told stands alone where nothing else runs, and a list that cannot be read is said to be so', async () => {
    const w = await running(attachedHere([shop, docs]), call('b4', null))
    w.become(attachedHere([shop]))
    await choose('docs', '拿掉')
    expect([...left()!.querySelectorAll('p')].map(each => each.textContent)).toEqual([
      '「docs」已经不挂在这里。',
      '有 1 项说不出开在哪个工作区：跑 b4。要停，到「后台」里停。',
    ])
    const client = w.fake.client as unknown as Record<string, unknown>
    client['list-background-calls'] = async () => ({ outcome: 'unavailable' })
    w.become(attachedHere([]))
    await choose('shop', '拿掉')
    expect(left()?.querySelector('p')?.textContent).toBe(
      '「docs」「shop」已经不挂在这里。里面还有没有在跑的，现在读不到。',
    )
  })

  it('is not asked about where nothing was taken away, nothing runs in it, or the change was not done', async () => {
    const w = await running(attachedHere([shop, docs]), call('b1', 'shop'))
    w.become(attachedHere([docs, shop]))
    await choose('docs', '设为主工作区')
    expect(left()).toBeNull()
    w.answers.push({ kind: 'refused', text: '没有权限' })
    await choose('shop', '拿掉')
    expect(left()).toBeNull()
    w.become(attachedHere([shop]))
    await choose('docs', '拿掉')
    expect(left()).toBeNull()
  })
})

describe('the picker with several attached', () => {
  it('from anywhere but the plus Enter puts it in place of the main one and Mod+Enter beside; the foot says which does what', async () => {
    const w = await world(attachedHere([shop, reads]))
    await modO(w, 'docs')
    expect(foot()).toMatch(/^回车：换下主工作区，别的留着(⌘|Ctrl) 回车：再挂上它$/u)
    await press('Enter')
    expect(w.asked[0]?.change).toMatchObject({
      kind: 'replace',
      resource: { workspace: 'wsp_docs' },
    })
    await modO(w, 'admin')
    await press('Enter', { ctrlKey: true, metaKey: true })
    expect(w.asked[1]?.change).toMatchObject({
      kind: 'attach',
      resource: { workspace: 'wsp_admin' },
    })
    expect(document.activeElement).toBe(composer())
  })

  it('from the plus both change over, and so does the button at the end of a row', async () => {
    const w = await world(attachedHere([shop]))
    fireEvent.click(plus())
    await settle()
    await write('docs')
    expect(foot()).toMatch(/^回车：再挂上它(⌘|Ctrl) 回车：换成它$/u)
    fireEvent.click(within(option(/^docs/u)).getByRole('button', { name: '换成它' }))
    await settle()
    expect(w.asked[0]?.change.kind).toBe('replace')
    fireEvent.click(plus())
    await settle()
    await write('docs')
    fireEvent.click(option(/^docs/u))
    await settle()
    expect(w.asked[1]?.change.kind).toBe('attach')
    await modO(w, 'docs')
    fireEvent.click(within(option(/^docs/u)).getByRole('button', { name: '再挂上它' }))
    await settle()
    expect(w.asked[2]?.change.kind).toBe('attach')
  })

  it('working without a workspace is one thing to do, however the picker was opened and whichever key is pressed', async () => {
    const w = await world(attachedHere([shop, docs]))
    fireEvent.click(plus())
    await settle()
    await write('不选')
    expect(foot()).toBe('回车：挂着的都不留，不限目录')
    expect(within(option(/^不选工作区/u)).queryByRole('button')).toBeNull()
    await press('Enter', { ctrlKey: true, metaKey: true })
    expect(w.selects).toMatchObject([{ resource: null }])
  })

  it('attaching one shows it after the others at once', async () => {
    const w = await world(attachedHere([shop]))
    w.answers.push(() => new Promise(() => undefined))
    fireEvent.click(plus())
    await settle()
    await write('docs')
    await press('Enter')
    expect([chips(), line().getAttribute('aria-busy')]).toEqual([['shop', 'docs'], 'true'])
  })

  it('those attached are ticked: putting one in place makes it the main one, attaching it again changes nothing and only closes', async () => {
    const w = await world(attachedHere([shop, docs]))
    await modO(w, 'docs')
    expect(within(option(/^docs/u)).getByLabelText('已经挂着')).toBeTruthy()
    expect(foot()).toBe('回车：设为主，一个都不拿掉')
    await press('Enter', { ctrlKey: true, metaKey: true })
    expect([w.asked, screen.queryByRole('option')]).toEqual([[], null])
    await modO(w, 'shop')
    expect(foot()).toBe('回车：已经挂着，不变')
    await press('Enter')
    expect(w.asked).toEqual([])
    await modO(w, 'docs')
    await press('Enter')
    expect(w.asked[0]?.change).toMatchObject({
      kind: 'replace',
      resource: { workspace: 'wsp_docs' },
    })
  })

  it('a DRB in place takes everything with it and goes as a selection; beside, it is attached', async () => {
    const w = await world(attachedHere([shop, docs], { held: [markOn('old')] }))
    await modO(w, '写论文')
    expect(foot()).toMatch(/^回车：整份换成它，挂着的都不留(⌘|Ctrl) 回车：再挂上它$/u)
    await press('Enter')
    expect(w.selects).toMatchObject([
      { resource: { kind: 'drb', drb: 'drb_1' }, frees: ['mark-old'] },
    ])
    await modO(w, '写论文')
    await press('Enter', { ctrlKey: true, metaKey: true })
    expect(w.asked[0]?.change).toEqual({ kind: 'attach', resource: { kind: 'drb', drb: 'drb_1' } })
  })
})

describe('a DRB other sessions work with too', () => {
  const shared = async () => {
    const w = await world(attachedHere([shop, docs], { drb: NAMED }), { open: false })
    ;(await w.fake.next('list-sessions')).answer(
      listPage([
        listed('ses_a', '甲'),
        listed('ses_b', '改结算页'),
        listed('ses_c', null as never),
      ]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^甲/u }))
    await settle()
    w.answers.push({ kind: 'shared', sessions: ['ses_b', 'ses_c', 'ses_x'] })
    await choose('docs', '拿掉')
    return w
  }
  const ask = () => screen.getByRole('group', { name: '「写论文」别的会话也在用' })

  it('is asked about on the spot, with who they are, and nothing is done until the person says', async () => {
    const w = await shared()
    expect(ask().textContent).toBe(
      '「写论文」还有别的会话在用：「改结算页」、另外 2 个会话。大家一起改复制一份只给这里先不改',
    )
    expect([chips(), w.asked.length]).toEqual([['*写论文', 'shop', 'docs'], 1])
    fireEvent.click(within(ask()).getByRole('button', { name: '先不改' }))
    await settle()
    expect([screen.queryByRole('group', { name: /别的会话也在用/u }), w.asked.length]).toEqual([
      null,
      1,
    ])
  })

  it.each([
    ['大家一起改', 'together'],
    ['复制一份只给这里', 'copy'],
  ])(
    '%s: the same change goes again with the way, under a request of its own',
    async (name, way) => {
      const w = await shared()
      fireEvent.click(within(ask()).getByRole('button', { name }))
      await settle()
      const [first, second] = w.asked
      expect(second).toEqual({ ...first, way, request: expect.any(String) })
      expect(second?.request).not.toBe(first?.request)
      expect(screen.queryByRole('group', { name: /别的会话也在用/u })).toBeNull()
    },
  )
})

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
    expect(document.querySelector('.omne-sessions-new-place')?.textContent).toBe('shop')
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
    await pressNew()
    expect(w.starts[1]?.[1]).not.toBe(w.starts[0]?.[1])
  })

  it('what was kept together was released before the session was made: it says so', async () => {
    const device = texts()
    await attachedAll(device)
    const w = await world(attachedHere([shop]), { texts: device, open: false })
    const made = await create(w)
    made.answer({ outcome: 'invalid', body: { resource: { reason: 'not-in-use' } } })
    await settle()
    expect(screen.getByText(/备好的那几个工作区已经用不了，再建一次/u)).toBeTruthy()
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
})
