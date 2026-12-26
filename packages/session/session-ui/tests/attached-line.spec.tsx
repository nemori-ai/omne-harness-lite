// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { AttachedHere } from '../src/cordis.ts'
import {
  chips,
  choose,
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
} from './fixtures/attached-line-world.tsx'
import { attachedHere, markOn, placed } from './fixtures/attached-world.ts'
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

describe('the line of what is attached', () => {
  it('one chip each, the main one first, what is only read with a lock, a way to attach one more at the end', async () => {
    await world(attachedHere([shop, docs, reads]))
    expect(chips()).toEqual(['shop', 'docs', '*api 只读'])
    const buttons = within(line()).getAllByRole('button')
    expect(buttons.at(-1)).toBe(plus())
    expect(within(line()).getByRole('button', { name: 'api 只读' }).title).toBe(
      '只读，不许改：/srv/api。命令跑起来之后自己写到哪里，核不到',
    )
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
    await retold(w)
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
    await retold(w)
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
    ['docs', '设为主工作区', 'make-main', ['docs', 'shop', '*api 只读'], []],
    ['docs', '只当参考，不许改', 'set-read-only', ['shop', '*docs 只读', '*api 只读'], []],
    ['api 只读', '改成能写', 'set-read-only', ['shop', 'docs', 'api'], ['mark-api', 'mark-old']],
    ['docs', '拿掉', 'detach', ['shop', '*api 只读'], ['mark-api', 'mark-old']],
  ] as const)(
    '%s, %s: sent with the version seen, shown at once, and what the person lets go of goes with it',
    async (name, action, kind, shown, frees) => {
      const held = [markOn('api', { attached: true }), markOn('old')]
      const w = await world(attachedHere([shop, docs, reads], { held }))
      const seen = w.seen()
      let answer: (value: never) => void = () => undefined
      w.answers.push(() => new Promise(resolve => (answer = resolve as never)))
      await choose(name, action)
      expect(w.asked).toMatchObject([
        { seen, change: { kind, place: { key: name.split(' ')[0] } }, way: null },
      ])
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
    await retold(w)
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
    expect(chips()).toEqual(['shop', '*api 只读'])
  })

  it('a place not marked itself but kept from being written by another mark is shown so, by what the session says', async () => {
    const session = {
      attached: [inSession(shop.at!, 'shop'), { ...inSession(docs.at!, 'docs'), writable: false }],
    }
    const w = await world(attachedHere([shop, docs], { held: [markOn('docs')] }), { session })
    expect(chips()).toEqual(['shop', '*docs 只读', '*docs · 已拿掉，仍不许改'])
    w.answers.push({ kind: 'done', unfinished: [], still: [still] })
    await choose('docs 只读', '改成能写')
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
    await choose('api 只读', '拿掉')
    expect(rows()).toEqual(['跑 b1docs', '跑 b2api'])
    w.become(attachedHere([shop, docs]))
    await retold(w)
    expect(rows()).toEqual(['跑 b2'])
  })

  it('is listed for each that a change put out, whatever took its place', async () => {
    const w = await running(attachedHere([shop, docs]), call('b1', 'shop'), call('b2', 'docs'))
    w.become(attachedHere([]))
    await modO(w)
    fireEvent.click(option(/^不选工作区/u))
    await settle()
    expect(rows()).toEqual(['跑 b1shop', '跑 b2docs'])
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
    expect(reads).toHaveLength(1)
    reads[0]!()
    await settle()
    expect(chips()).toEqual(['shop'])
    expect(rows()).toEqual(['跑 b1'])
  })

  it('names only those something still runs in, however long ago another was taken away', async () => {
    const w = await running(attachedHere([shop, docs, reads]), call('b1', 'docs'))
    w.become(attachedHere([docs, reads]))
    await choose('shop', '拿掉')
    expect(left()).toBeNull()
    w.become(attachedHere([reads]))
    await choose('docs', '拿掉')
    expect(left()?.querySelector('p')?.textContent).toBe(
      '「docs」已经不挂在这里，它里面还有 1 项在跑。不停的照样跑完。',
    )
    expect(rows()).toEqual(['跑 b1'])
  })

  it('names only those of a change that took away several', async () => {
    const w = await running(attachedHere([shop, docs]), call('b1', 'docs'))
    w.become(attachedHere([]))
    await modO(w)
    fireEvent.click(option(/^不选工作区/u))
    await settle()
    expect(left()?.querySelector('p')?.textContent).toContain('「docs」已经不挂在这里，')
    expect(left()?.textContent).not.toContain('shop')
    expect(rows()).toEqual(['跑 b1'])
  })

  it('says beside what the agent called it the command that runs, and nothing where none was told', async () => {
    const label = { intent: 'Start it', tool: 'Shell', command: 'execute', preview: 'sleep 400' }
    const w = await running(
      attachedHere([shop, docs]),
      call('b1', 'docs', { label }),
      call('b2', 'docs', { label: { ...label, intent: null } }),
      call('b3', 'docs'),
    )
    w.become(attachedHere([shop]))
    await choose('docs', '拿掉')
    expect(rows()).toEqual(['Start itsleep 400', 'sleep 400', '跑 b3'])
    expect(left()?.querySelector('code')?.title).toBe('sleep 400')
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
      '这次要拿掉「docs」。「写论文」还有别的会话在用：「改结算页」、另外 2 个会话。大家一起改复制一份只给这里先不改',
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
