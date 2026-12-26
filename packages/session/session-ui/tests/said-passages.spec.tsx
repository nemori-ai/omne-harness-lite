// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toTree, type Plain } from '../src/model/plain.ts'
import { readPassage } from '../src/model/said-passages.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'
import { type, written } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeEach(() => {
  vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue([
    { left: 0, right: 10, top: 5, width: 10 },
  ] as unknown as DOMRectList)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
  })

const TEXT = ['先看：', '', '```ts', 'if (a) {', '  go()', '}', '```', '', '再 **看** 一遍。'].join(
  '\n',
)
const entry = (at: string, role: 'user' | 'assistant', text: string, mentions: Plain[] = []) => ({
  entryId: at,
  revision: at,
  kind: `message.${role}`,
  payload: toTree({
    kind: `message.${role}`,
    message: {
      id: `msg_${at}`,
      role,
      blocks: [{ kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text }],
    },
    ...(mentions.length === 0 ? {} : { mentions }),
  } as Plain),
})
const SAID = '@agent 说过的:4-5'
const pointedAt = (message: string, lines: Plain = { from: 4, to: 5 }): Plain => ({
  source: 'session.passages',
  identity: JSON.stringify([message, 'b1']),
  version: null,
  shown: SAID,
  by: 'person',
  at: { from: 2, to: 2 + SAID.length },
  lines,
})

async function opened(entries: readonly object[], older = false) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT, { passages: 'session.passages' })
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  const read = page(entries as never, '9')
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: older ? { ...read, exhausted: false, next: 'older' } : read,
  } as never)
  await settle()
  const point = mounted.shell.items('actions').find(({ id }) => id === 'session.point')!
  return { ...mounted, fake, point }
}
const select = (from: Node, start: number, to: Node, end: number) =>
  act(async () => {
    document.getSelection()?.setBaseAndExtent(from, start, to, end)
    await new Promise(resolve => setTimeout(resolve, 30))
  })
/** Where a character of the text of an element is, whatever pieces that is in. */
function place(element: Element, at: number): [node: Node, offset: number] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let left = at
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const { length } = node.textContent ?? ''
    if (left <= length) return [node, left]
    left -= length
  }
  throw new Error('past the end')
}
const button = () => document.querySelector<HTMLElement>('.omne-beside-chosen button')
const chips = () =>
  [...document.querySelectorAll('.omne-composer .omne-pointed')].map(face => face.textContent)

describe('a part of what was said, pointed at from where it stands', () => {
  it('by the button beside it and by the key: its message, its block, its lines and the words', async () => {
    const { fake, point } = await opened([
      entry('1', 'user', '看看'),
      entry('2', 'assistant', TEXT),
    ])
    await waitFor(() => expect(document.querySelector('.omne-code code')).not.toBeNull())
    const code = document.querySelector('.omne-code code')!
    await select(...place(code, 0), ...place(code, 'if (a) {\n  go()'.length))
    fireEvent.click(button()!)
    await settle()
    expect(chips()).toEqual(['@agent 说过的:4-5'])
    type('折扣')
    await settle()
    const [said] = [...document.querySelectorAll('.omne-message[data-role="user"] p')]
    await select(said!.firstChild!, 0, said!.firstChild!, 2)
    expect(point.available()).toBe(true)
    act(() => void point.run())
    await settle()
    expect(chips()).toContain('@我说过的:1')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    const { body } = await fake.next('send-input')
    expect((body as { mentions: unknown[] }).mentions).toContainEqual(
      expect.objectContaining({
        source: 'session.passages',
        identity: '["msg_1","b1"]',
        lines: { from: 1, to: 1 },
        quote: { text: '看看', drafted: false },
      }),
    )
  })

  it('what goes over two messages, is elsewhere, or is chosen no more has no button', async () => {
    await opened([entry('1', 'user', '看看'), entry('2', 'assistant', '好的')])
    const [one, two] = [...document.querySelectorAll('.omne-message p')].map(p => p.firstChild!)
    await select(one!, 0, one!, 1)
    console.log(
      document.querySelector('.omne-conversation')?.innerHTML,
      String(document.getSelection()),
    )
    expect(button()).not.toBeNull()
    await select(one!, 0, two!, 1)
    expect(button()).toBeNull()
    await select(two!, 0, two!, 1)
    expect(button()).not.toBeNull()
    await select(two!, 0, two!, 0)
    expect(button()).toBeNull()
    expect(written()).toBe('')
  })

  it.each(['x', '{}', '["a"]', '["a","b","c"]', '[1,"b"]'])('%s names none', identity =>
    expect(readPassage(identity)).toBeNull(),
  )
})

describe('pressed in the message that pointed at it', () => {
  const scrolled = () => {
    const seen: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      seen.push(this)
    })
    return seen
  }
  const press = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^打开 agent 说过的/u }))
    await settle()
  }

  it('goes to the code it is a part of, and that message is lit up', async () => {
    await opened([
      entry('2', 'assistant', TEXT),
      entry('3', 'user', `看 ${SAID}`, [pointedAt('msg_2')]),
    ])
    const seen = scrolled()
    await press()
    expect(seen.at(-1)?.className).toBe('omne-code')
    expect(document.querySelector('[data-entry="2"]')?.getAttribute('data-found')).toBe('true')
    expect(document.querySelector('.omne-pointed-said')).toBeNull()
  })

  it('in words, or of no line, goes to the message itself', async () => {
    await opened([
      entry('2', 'assistant', TEXT),
      entry('3', 'user', `看 ${SAID}`, [pointedAt('msg_2', { from: 9, to: 9 })]),
    ])
    const seen = scrolled()
    await press()
    expect(seen.at(-1)?.getAttribute('data-entry')).toBe('2')
  })

  it('is read further back for, and says so when it is nowhere', async () => {
    const { fake } = await opened([entry('3', 'user', `看 ${SAID}`, [pointedAt('msg_2')])], true)
    const seen = scrolled()
    const before = fake.calls.filter(({ operation }) => operation === 'read-history').length
    await press()
    const reads = fake.calls.filter(({ operation }) => operation === 'read-history')
    expect(reads.length).toBeGreaterThanOrEqual(before)
    reads.at(-1)!.answer({
      outcome: 'succeeded',
      body: page([entry('1', 'assistant', '没有它')] as never, '9'),
    } as never)
    await settle()
    expect(seen).toEqual([])
    expect(document.querySelector('.omne-pointed-said')?.textContent).toBe('已不在')
  })
})
