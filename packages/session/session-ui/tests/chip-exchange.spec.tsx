// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { afterEach, describe, expect, it } from 'vitest'
import {
  sessionMentionOpen,
  sessionPointingKey,
  type FileHolder,
  type Pointed,
} from '../src/cordis.ts'
import type { ComposerDraftStore } from '../src/model/composer-drafts.ts'
import { sessionComposerIntakeKey } from '../src/module.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'
import { choose, field, point, type, typeAtEnd, written } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(cleanup)
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
  })
const CART: Pointed = {
  source: 'workspace',
  identity: 'cart',
  version: 'v1',
  shown: '@cart.ts',
  kind: '文件',
  icon: 'file',
  name: 'cart.ts',
  within: 'shop',
}
const DOCS: Pointed = { ...CART, identity: 'docs', shown: '@docs', name: 'docs', kind: '目录' }

type Answer = Awaited<ReturnType<FileHolder['attach']>>

async function writing(told: Promise<void> = Promise.resolve()) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
  await settle()
  const drafts = providedOn(mounted.shell, sessionComposerIntakeKey) as ComposerDraftStore
  const attached: { name: string; from: unknown }[] = []
  const kept: (readonly [string, boolean])[] = []
  let answer = (_given: Answer): void => undefined
  const letGo = drafts.holds({
    session: 'ses_a',
    draft: drafts.read('ses_a').draft,
    attach: ({ name }, from) => {
      attached.push({ name, from })
      return new Promise(resolve => (answer = resolve))
    },
    keep: (...told) => void kept.push(told),
  })
  await act(
    async () =>
      void sessionMentionOpen.put(mounted.shell, 'workspace', {
        open: async () => 'opened',
        copy: async ({ mention: { identity } }) => {
          await told
          return identity === 'docs'
            ? null
            : { name: 'cart.ts', bytes: 1, read: async () => new Uint8Array(1) }
        },
      }),
  )
  const pointing = providedOn(mounted.shell, sessionPointingKey)!
  const answered = async (given: Answer) => {
    answer(given)
    await settle()
  }
  return { attached, kept, answered, letGo, pointing }
}
const chips = () =>
  [...document.querySelectorAll<HTMLElement>('.omne-composer .omne-pointed')].map(
    face => face.textContent,
  )
const press = async (name: string) => {
  const face = [...document.querySelectorAll('.omne-composer .omne-pointed')].find(
    each => each.textContent === name,
  )
  fireEvent.click(face!)
  await settle()
}
const swap = async () => {
  fireEvent.click(screen.getByRole('menuitem', { name: '换成附件' }))
  await settle()
}
const key = async (init: object) => {
  fireEvent.keyDown(field(), init)
  await settle()
}
const undo = () => key({ key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true })
const redo = () => key({ key: 'y', code: 'KeyY', keyCode: 89, ctrlKey: true })
const notes = () =>
  [...document.querySelectorAll('.omne-composer-note')]
    .map(note => note.textContent)
    .filter(note => note.includes('换成'))

async function halfWritten(told?: Promise<void>) {
  const w = await writing(told)
  type('看')
  point(CART)
  typeAtEnd('这里')
  await settle()
  expect(written()).toBe('看 @cart.ts 这里')
  return w
}

describe('a thing in the words, and a copy of it beside them (step 4 of mention)', () => {
  it('the copy takes its place once it is kept; one undo puts it back whole, and a redo the copy', async () => {
    const w = await halfWritten()
    await press('@cart.ts')
    await swap()
    expect(w.attached).toMatchObject([{ name: 'cart.ts', from: { identity: 'cart' } }])
    expect(chips()).toEqual(['@cart.ts'])
    await w.answered({ id: 'a1' })
    expect([written(), chips()]).toEqual(['看 这里', []])
    await undo()
    expect([written(), chips(), w.kept.at(-1)]).toEqual([
      '看 @cart.ts 这里',
      ['@cart.ts'],
      ['a1', false],
    ])
    await redo()
    expect([written(), chips(), w.kept.at(-1)]).toEqual(['看 这里', [], ['a1', true]])
  })

  it('pointed at again it is where it stood, whatever was written meanwhile; one undo attaches it again', async () => {
    const w = await halfWritten()
    await press('@cart.ts')
    await swap()
    await w.answered({ id: 'a1' })
    typeAtEnd('，再说一句')
    await settle()
    act(() => expect(w.pointing.exchange('a1', CART)).toBe(true))
    await settle()
    expect(written()).toBe('看 @cart.ts 这里，再说一句')
    expect(w.kept.at(-1)).toEqual(['a1', false])
    await undo()
    expect([written(), chips(), w.kept.at(-1)]).toEqual(['看 这里，再说一句', [], ['a1', true]])
  })

  it('what was attached from the first is pointed at where the caret is', async () => {
    const w = await writing()
    type('看这里')
    choose(1)
    act(() => expect(w.pointing.exchange('a9', CART)).toBe(true))
    await settle()
    expect([written(), chips(), w.kept]).toEqual([
      '看 @cart.ts 这里',
      ['@cart.ts'],
      [['a9', false]],
    ])
  })

  it.each([
    ['says why', { reason: '传到一半断了' }, ['@cart.ts 没有换成附件：传到一半断了']],
    ['taken off meanwhile, says nothing', { reason: null }, []],
  ])('not kept, it still stands there, and %s', async (_what, answer, said) => {
    const w = await halfWritten()
    await press('@cart.ts')
    await swap()
    await w.answered(answer)
    expect([written(), chips(), notes()]).toEqual(['看 @cart.ts 这里', ['@cart.ts'], said])
  })

  it('taken out of the words before the copy is kept, the copy is not sent either', async () => {
    const w = await halfWritten()
    await press('@cart.ts')
    await swap()
    type('不看了')
    await w.answered({ id: 'a1' })
    expect([written(), w.kept]).toEqual(['不看了', [['a1', false]]])
  })

  it('for other words by the time the copy is kept, the thing stands and the copy is not sent', async () => {
    const w = await halfWritten()
    await press('@cart.ts')
    await swap()
    w.letGo()
    await w.answered({ id: 'a1' })
    expect([chips(), w.kept]).toEqual([['@cart.ts'], [['a1', false]]])
  })

  it('told late what can be done with it, a person who writes on is not stopped by a menu', async () => {
    const late = Promise.withResolvers<void>()
    await halfWritten(late.promise)
    await press('@cart.ts')
    typeAtEnd('，接着写')
    late.resolve()
    await settle()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(written()).toBe('看 @cart.ts 这里，接着写')
  })

  it('the menu is there by the key beside it as well; a directory, or with nobody to attach to, has none', async () => {
    const w = await writing()
    point(CART)
    const face = document.querySelector<HTMLElement>('.omne-composer .omne-pointed')
    expect(face?.getAttribute('aria-label')).toMatch(
      /^点名，cart\.ts，工作区 shop，按 (Option|Alt) 加下箭头看能做的$/u,
    )
    expect(face?.title).toMatch(/^(⌥|Alt\+)↓ 看能做的$/u)
    await key({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 })
    await key({ key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, altKey: true })
    expect(screen.getByRole('menuitem', { name: '换成附件' })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('menuitem')).toBeNull()
    cleanup()
    const again = await writing()
    point(DOCS)
    point(CART)
    const told = () => [...document.querySelectorAll('.omne-composer-note')].map(n => n.textContent)
    await press('@docs')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(told()).toContain('@docs 现在没有可换的')
    typeAtEnd('接着写')
    await settle()
    expect(told().join()).not.toContain('没有可换的')
    again.letGo()
    await press('@cart.ts')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(told()).toContain('@cart.ts 现在没有可换的')
    w.letGo()
  })
})
