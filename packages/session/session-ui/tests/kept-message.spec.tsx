// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { sessionComposerAttachments, type SessionUiOptions } from '../src/cordis.ts'
import type { Pointed } from '../src/model/words.ts'
import { sessionComposerIntakeKey } from '../src/module.tsx'
import type { ComposerDrafts } from '../src/model/composer-drafts.ts'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page, userEntry } from './fixtures/frames.ts'
import { memoryDrafts } from './fixtures/memory-drafts.ts'
import { mountModule } from './fixtures/shell.tsx'
import { type, typeAtEnd, written, point } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const OTHER =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000002"}'

afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })

const CART: Pointed = {
  source: 'workspace',
  identity: 'cart',
  version: 'sha256:1',
  shown: '@cart.ts',
  kind: 'file',
  icon: 'file',
  name: 'cart.ts',
  within: 'shop',
}
const OLD: Pointed = { ...CART, identity: 'old', shown: '@old.ts', name: 'old.ts' }

async function openSession(
  fake: FakeClient,
  name: string,
  entries: ReturnType<typeof userEntry>[] = [],
) {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(entries, String(entries.length + 1)),
  })
  await settle()
}

/** The application opened with what this device keeps; closing it leaves only that. */
async function application(
  kept = memoryDrafts(),
  tenant = TENANT,
  entries: ReturnType<typeof userEntry>[] = [],
  leaving: SessionUiOptions['leaving'] = () => () => undefined,
) {
  const fake = createFakeClient()
  const options = { drafts: kept.device, strict: true, leaving }
  const mounted = await mountModule(fake.client, tenant, options)
  await settle()
  for (const call of fake.calls.filter(({ operation }) => operation === 'list-sessions'))
    call.answer(listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]))
  await settle()
  await openSession(fake, '甲', entries)
  const close = async () => {
    await settle()
    cleanup()
    await mounted.root.fiber.dispose()
  }
  const send = async () => {
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await settle()
    return fake.next('send-input')
  }
  return { ...mounted, fake, kept, close, send }
}

const chips = () =>
  [...document.querySelectorAll<HTMLElement>('.omne-pointed')].map(
    face => `${face.textContent}${face.dataset['refused'] === undefined ? '' : '!'}`,
  )
const notes = () =>
  [...document.querySelectorAll('.omne-composer-note')].map(note => note.textContent)
const bubbles = () =>
  [...document.querySelectorAll('[data-omne-part="session.transcript.user-message"]')].map(
    each => each.textContent,
  )
const acceptId = ({ body }: { body: unknown }) => (body as { acceptId: string }).acceptId

/** Both were pasted: their source was asked, and has not answered. */
const carriedAsked = async (fake: ReturnType<typeof createFakeClient>) => {
  for (let which = 0; which < 2; which += 1) await fake.next('locate-mention')
}

const REFUSED = {
  outcome: 'invalid',
  body: {
    field: 'value.mentions',
    reason: 'it is gone',
    refused: { code: 'mention-refused', mention: 1, why: 'gone' },
  },
}

describe('what is written and not sent', () => {
  it('is there after another session was open, and after the application was closed, with what it points at', async () => {
    const one = await application()
    type('看')
    point(CART)
    await openSession(one.fake, '乙')
    expect(written()).toBe('')
    type('另一句')
    await openSession(one.fake, '甲')
    expect([written(), chips()]).toEqual(['看 @cart.ts ', ['@cart.ts']])
    typeAtEnd('对吗')
    await one.close()
    const two = await application(one.kept)
    expect([written(), chips()]).toEqual(['看 @cart.ts 对吗', ['@cart.ts']])
    await openSession(two.fake, '乙')
    expect(written()).toBe('另一句')
  })

  it('is of one account: another who signs in on this device finds nothing', async () => {
    const one = await application()
    type('只给自己')
    await one.close()
    await application(one.kept, OTHER)
    expect(written()).toBe('')
  })

  it('comes before what was typed while the device had not answered yet', async () => {
    const one = await application()
    type('先前的')
    await one.close()
    const release = one.kept.holdReads()
    await application(one.kept)
    type('刚打的')
    release()
    await settle()
    expect(written()).toBe('先前的\n\n刚打的')
  })

  it('takes no room once it is deleted', async () => {
    const { kept } = await application()
    type('写了又删')
    await settle()
    expect(kept.size()).toBe(1)
    type('')
    await settle()
    expect(kept.size()).toBe(0)
  })

  it('can be written and sent where the device takes nothing, and that is said', async () => {
    const kept = memoryDrafts()
    kept.state.isFull = true
    const { send } = await application(kept)
    type('存不下的')
    await settle()
    expect(notes()).toEqual(['这份草稿没有存住，换会话会丢'])
    ;(await send()).answer({ outcome: 'succeeded', body: { recovered: false } })
    await settle()
    expect([written(), notes()]).toEqual(['', []])
  })

  it('writes over nothing the device cannot read now, and tells whoever closes the window', async () => {
    const one = await application()
    type('原来的')
    await one.close()
    one.kept.state.isUnreadable = true
    const asked: (() => Promise<boolean>)[] = []
    const leaving = (allKept: () => Promise<boolean>) => (asked.push(allKept), () => undefined)
    const two = await application(one.kept, TENANT, [], leaving)
    expect(await asked[0]?.()).toBe(true)
    type('读不出时写的')
    await settle()
    expect(notes()).toEqual(['这份草稿没有存住，换会话会丢'])
    expect(await asked[0]?.()).toBe(false)
    await two.close()
    one.kept.state.isUnreadable = false
    await application(one.kept)
    expect(written()).toBe('原来的')
  })

  it('keeps the files that are attached, and names the one whose upload had not ended', async () => {
    const one = await application()
    const slot: { draft: string } = { draft: '' }
    await act(async () =>
      sessionComposerAttachments.contribute(one.shell, {
        id: 'tray',
        order: 0,
        render: ({ subject }) => {
          slot.draft = subject.draft
          return null
        },
      }),
    )
    await settle()
    const ref = { storage: 'local', key: 'a', mediaType: 'image/png', bytes: '1', digest: 'd' }
    act(() =>
      providedOn<ComposerDrafts>(one.shell, sessionComposerIntakeKey)?.offer({
        session: 'ses_a',
        draft: slot.draft,
        source: 'media',
        attachments: [{ kind: 'image', ref }],
        ready: false,
        unfinished: ['大.mp4'],
      }),
    )
    await one.close()
    const two = await application(one.kept)
    expect(notes()).toEqual(['「大.mp4」还没传完，要重新放一次'])
    expect(screen.getByText('带回来的附件 1 份')).toBeTruthy()
    const { body } = await two.send()
    expect(JSON.stringify(body)).toContain('"image/png"')
  })
})

describe('what is sent and not known to be taken', () => {
  it('is asked after by the same id once the application is open again, and is never sent twice', async () => {
    const one = await application()
    type('在途的')
    const first = await one.send()
    expect(written()).toBe('')
    await one.close()
    const two = await application(one.kept)
    const asked = await two.fake.next('query-send-input')
    expect(acceptId(asked)).toBe(acceptId(first))
    expect(written()).toBe('')
    asked.answer({ outcome: 'succeeded', body: {} })
    await settle()
    expect([written(), notes(), two.kept.size()]).toEqual(['', [], 0])
    expect(two.fake.calls.some(({ operation }) => operation === 'send-input')).toBe(false)
  })

  it('goes back to where it was written once it is known not to be taken, before what is written now', async () => {
    const one = await application()
    type('看')
    point(CART)
    await one.send()
    await one.close()
    const two = await application(one.kept)
    type('别的')
    ;(await two.fake.next('query-send-input')).answer({ outcome: 'not-committed', body: {} })
    await settle()
    expect([written(), chips(), notes()]).toEqual([
      '看 @cart.ts \n\n别的',
      ['@cart.ts'],
      ['这一句没有发出去'],
    ])
    expect(bubbles()).toEqual([])
  })

  it('stays where it was said while nobody knows, for the person to ask again', async () => {
    const one = await application()
    type('说不准的 ')
    point(CART)
    await one.send()
    await one.close()
    const two = await application(one.kept)
    ;(await two.fake.next('query-send-input')).answer({ outcome: 'unknown' })
    await settle()
    expect(bubbles().join()).toContain('说不准的 @cart.ts')
    expect(screen.getByRole('button', { name: '打开 cart.ts' })).toBeTruthy()
    expect(written()).toBe('')
    expect([...document.querySelectorAll('.omne-message-note button')]).toHaveLength(2)
  })

  it('is taken when the history holds it', async () => {
    const one = await application()
    type('已经记下的')
    const first = await one.send()
    const sent = first.body as { message: { entries: { key: string; value: { value: string } }[] } }
    const id = sent.message.entries.find(({ key }) => key === 'id')?.value.value ?? ''
    await one.close()
    const two = await application(one.kept, TENANT, [userEntry('1', '1', '已经记下的', id)])
    expect([written(), two.kept.size()]).toEqual(['', 0])
    expect(bubbles()).toHaveLength(1)
  })

  it('refused while another session is open, it is where it was said, and after the application was closed, where it was written', async () => {
    const one = await application()
    type('被拒的')
    const first = await one.send()
    await openSession(one.fake, '乙')
    first.answer({ outcome: 'limited', body: {} })
    await openSession(one.fake, '甲')
    expect(bubbles().join()).toContain('没有发出')
    expect(screen.getByRole('button', { name: '重新发送' })).toBeTruthy()
    await one.close()
    await application(one.kept)
    expect(written()).toBe('被拒的')
    expect(notes()).toEqual(['这一句没有发出去：没有发出：超过了服务端的限额。'])
  })

  it('refused, and something else was written before the application was closed: it is in front of that, and both are there', async () => {
    const one = await application()
    type('被拒的 ')
    point(CART)
    ;(await one.send()).answer({ outcome: 'limited', body: {} })
    await settle()
    type('后来写的 ')
    point(OLD)
    await settle()
    expect([written(), bubbles()[0]]).toEqual([
      '后来写的 @old.ts ',
      expect.stringContaining('被拒的 @cart.ts'),
    ])
    await one.close()
    const two = await application(one.kept)
    expect([written(), chips()]).toEqual([
      '被拒的 @cart.ts \n\n后来写的 @old.ts ',
      ['@cart.ts', '@old.ts'],
    ])
    await two.close()
    await application(one.kept)
    expect(written()).toBe('被拒的 @cart.ts \n\n后来写的 @old.ts ')
  })

  it('answered while another session is open, it is taken', async () => {
    const { fake, send, kept } = await application()
    type('慢慢来')
    const first = await send()
    await openSession(fake, '乙')
    first.answer({ outcome: 'succeeded', body: { recovered: false } })
    await settle()
    expect(kept.size()).toBe(0)
    await openSession(fake, '甲')
    expect([written(), notes()]).toEqual(['', []])
  })
})

describe('what was sent and nobody can tell of, once the application is open again', () => {
  const AGAIN = '再发一次：发过的不会发两遍'
  async function unsure() {
    const one = await application()
    type('说不准的 ')
    point(CART)
    point(OLD)
    const first = await one.send()
    await one.close()
    const two = await application(one.kept)
    type('后来写的')
    ;(await two.fake.next('query-send-input')).answer({ outcome: 'unknown' })
    await settle()
    const press = async (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }))
      await settle()
    }
    return { ...two, first, press }
  }

  it('is not handed over before it is written down that it is; closed before that, it is back where it was written', async () => {
    const one = await application()
    type('没出过门的 ')
    point(CART)
    await settle()
    const release = one.kept.holdWrites()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await settle()
    expect(bubbles()).toHaveLength(1)
    expect(one.fake.calls.some(({ operation }) => operation === 'send-input')).toBe(false)
    release()
    const { body } = await one.fake.next('send-input')
    await one.close()
    const [record] = [...one.kept.kept.entries()].filter(([key]) =>
      key.includes(acceptId({ body })),
    )
    expect(record?.[1]).toMatchObject({ hasLeft: true })
    const { hasLeft: _, ...stayed } = record![1] as { hasLeft: true }
    one.kept.kept.set(record![0], stayed)
    const two = await application(one.kept)
    expect([written(), chips(), bubbles(), notes()]).toEqual([
      '没出过门的 @cart.ts ',
      ['@cart.ts'],
      [],
      ['这一句没有发出去'],
    ])
    expect(two.fake.calls.some(({ operation }) => operation === 'query-send-input')).toBe(false)
  })

  it('sent again it is the same request, and once taken it is gone from here', async () => {
    const w = await unsure()
    await w.press(AGAIN)
    const again = await w.fake.next('send-input')
    expect(again.body).toEqual(w.first.body)
    again.answer({ outcome: 'succeeded', body: { recovered: true } })
    await settle()
    expect([written(), w.kept.size()]).toEqual(['后来写的', 1])
  })

  it('refused then for a thing pointed at, all of it is back in front of what is written now, with the reason', async () => {
    const w = await unsure()
    await w.press(AGAIN)
    ;(await w.fake.next('send-input')).answer(REFUSED)
    await settle()
    expect([written(), chips(), bubbles()]).toEqual([
      '说不准的 @cart.ts @old.ts \n\n后来写的',
      ['@cart.ts', '@old.ts!'],
      [],
    ])
    expect(notes()).toEqual(['这一句没有发出去：@old.ts 不在了，或这个会话碰不到'])
  })

  it('refused then for good, it is back with the reason; what tells only of this try leaves it unknown', async () => {
    const w = await unsure()
    await w.press(AGAIN)
    ;(await w.fake.next('send-input')).answer({ outcome: 'unavailable' })
    await settle()
    expect([written(), bubbles()]).toEqual(['后来写的', [expect.stringContaining('说不准的')]])
    expect(document.querySelector('.omne-message-note')?.textContent).toContain(
      '不知道它发出去没有。再发一次时：连不上服务',
    )
    await w.press(AGAIN)
    const last = await w.fake.next('send-input')
    expect(last.body).toEqual(w.first.body)
    last.answer({ outcome: 'frozen', body: {} })
    await settle()
    expect([written(), bubbles()]).toEqual(['说不准的 @cart.ts @old.ts \n\n后来写的', []])
    expect(notes()[0]).toContain('这个会话已冻结')
  })

  it('taken back to be changed, it is where it was written, and it says that it may be sent already', async () => {
    const w = await unsure()
    await w.press('拿回来改')
    expect([written(), chips(), bubbles()]).toEqual([
      '说不准的 @cart.ts @old.ts \n\n后来写的',
      ['@cart.ts', '@old.ts'],
      [],
    ])
    expect(notes()[0]).toContain('它可能已经发出去了')
    expect(w.kept.size()).toBe(1)
    expect(w.fake.calls.some(({ operation }) => operation === 'send-input')).toBe(false)
  })
})

describe('a thing pointed at that is not taken (MN-3)', () => {
  it('takes the whole message back: the words, every thing and what was written since; the one is marked', async () => {
    const { fake, send } = await application()
    type('看')
    point(CART)
    point(OLD)
    const first = await send()
    expect(first.body).toMatchObject({
      mentions: [
        { identity: 'cart', by: 'person', at: { from: 2, to: 10 }, version: 'sha256:1' },
        { identity: 'old', by: 'person', at: { from: 11, to: 18 } },
      ],
    })
    type('接着写')
    first.answer(REFUSED)
    await settle()
    expect(written()).toBe('看 @cart.ts @old.ts \n\n接着写')
    expect([chips(), bubbles()]).toEqual([['@cart.ts', '@old.ts!'], []])
    expect(notes()).toEqual(['这一句没有发出去：@old.ts 不在了，或这个会话碰不到'])
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await settle()
    expect(acceptId(await fake.next('send-input'))).not.toBe(acceptId(first))
    expect(notes()).toEqual([])
  })

  it('of what is too long together, the longest of them is marked (protocol revision 31)', async () => {
    const { send } = await application()
    type('看')
    point(CART)
    point(OLD)
    ;(await send()).answer({
      outcome: 'limited',
      body: { resource: 'input-bytes', limit: 65_536, mention: 0 },
    })
    await settle()
    expect([written(), chips(), bubbles()]).toEqual([
      '看 @cart.ts @old.ts ',
      ['@cart.ts!', '@old.ts'],
      [],
    ])
    expect(notes()).toEqual(['这一句没有发出去：@cart.ts 选中的原文太长，选短一些再发'])
  })

  const MOVED = {
    ...REFUSED,
    body: { ...REFUSED.body, refused: { ...REFUSED.body.refused, movedTo: 'new' } },
  }
  const NEW = {
    source: 'workspace',
    identity: 'new',
    version: null,
    shown: '@new.ts',
    name: 'new.ts',
    kind: 'file',
    icon: 'file',
    workspace: 'shop',
    directory: 'src',
    match: null,
    why: null,
    opens: false,
  }

  it('moved, it can be exchanged for the one it is now, at the same lines', async () => {
    const { fake, send } = await application()
    type('看')
    point(CART)
    point({ ...OLD, shown: '@old.ts:8-9', lines: { from: 8, to: 9 } })
    await carriedAsked(fake)
    ;(await send()).answer(MOVED)
    await settle()
    const asked = await fake.next('locate-mention')
    expect(asked.body).toMatchObject({ at: { source: 'workspace', identity: 'new' } })
    expect(screen.queryByRole('button', { name: '换成新的' })).toBeNull()
    asked.answer({ outcome: 'succeeded', body: { thing: NEW } })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: '换成新的' }))
    await settle()
    expect([written(), chips()]).toEqual(['看 @cart.ts @new.ts:8-9 ', ['@cart.ts', '@new.ts:8-9']])
    expect(screen.queryByRole('button', { name: '换成新的' })).toBeNull()
    expect((await send()).body).toMatchObject({
      mentions: [{ identity: 'cart' }, { identity: 'new', lines: { from: 8, to: 9 } }],
    })
  })

  it.each([
    ['is not there either', { outcome: 'succeeded', body: { thing: null } }],
    ['cannot be asked after', { outcome: 'basis-unavailable' }],
  ])('moved to what %s, only the reason stands', async (_, answer) => {
    const { fake, send } = await application()
    type('看')
    point(CART)
    point(OLD)
    await carriedAsked(fake)
    ;(await send()).answer(MOVED)
    await settle()
    ;(await fake.next('locate-mention')).answer(answer)
    await settle()
    expect(screen.queryByRole('button', { name: '换成新的' })).toBeNull()
    expect(notes()).toEqual(['这一句没有发出去：@old.ts 不在了，或这个会话碰不到'])
  })

  it('and does so though another session was open when it was refused', async () => {
    const { fake, send } = await application()
    type('看')
    point(CART)
    point(OLD)
    const first = await send()
    await openSession(fake, '乙')
    first.answer(REFUSED)
    await openSession(fake, '甲')
    expect([written(), chips()]).toEqual(['看 @cart.ts @old.ts ', ['@cart.ts', '@old.ts!']])
  })
})
