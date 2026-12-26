// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { sessionComposerIntakeKey } from '../src/module.tsx'
import { sessionPointingKey, sessionPreviewKey, type Pointed } from '../src/cordis.ts'
import type { FileViewer, PreviewFile, SeenFile } from '../src/model/preview-files.ts'
import type { ComposerDraftStore } from '../src/model/composer-drafts.ts'
import type { WireEntry } from '../src/model/content.ts'
import { pointedFile } from '../src/model/pointed-file.ts'
import { POINTED_DRAG } from '../src/model/pointing-desk.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page, plainEntry } from './fixtures/frames.ts'
import { testDrafts, testSource } from './fixtures/preview-files.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'
import { caret, choose, field, type, written } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })

const NAMED = { source: 'workspace', identity: 'cart', shown: 'cart.ts', within: 'shop' }
const SEEN: SeenFile = {
  identity: 'src/cart.ts',
  version: 'sha256:1',
  isDrafted: false,
  chosen: null,
}
const LINES = { text: 'a\nb\n', lines: { from: 8, to: 9 }, isDrafted: false }
const FILE: Pointed = {
  source: 'workspace',
  identity: 'docs',
  version: null,
  shown: '@docs',
  kind: '目录',
  icon: 'folder',
  name: 'docs',
  within: 'shop',
}

describe('what is chosen in a file as a thing to point at', () => {
  it('is told by its lines, with the words themselves', () => {
    expect(pointedFile(NAMED, { version: 'v1', chosen: LINES })).toMatchObject({
      shown: '@cart.ts:8-9',
      version: 'v1',
      lines: { from: 8, to: 9 },
      quote: { text: 'a\nb\n', drafted: false },
    })
    const one = { ...LINES, lines: { from: 8, to: 8 }, isDrafted: true }
    expect(pointedFile(NAMED, { version: 'v1', chosen: one })).toMatchObject({
      shown: '@cart.ts:8',
      quote: { drafted: true },
    })
    const placed = { text: '折扣', place: '「运费」', isDrafted: false }
    expect(pointedFile(NAMED, { version: 'v1', chosen: placed })).toMatchObject({
      shown: '@cart.ts',
      place: '「运费」',
    })
  })

  it('is told by its lines alone when it is too long', () => {
    for (const text of ['x\n'.repeat(200), 'x'.repeat(8001)]) {
      const long = pointedFile(NAMED, { version: 'v1', chosen: { ...LINES, text } })
      expect([long.isTooLong, long.quote, long.lines]).toEqual([true, undefined, LINES.lines])
    }
    const most = pointedFile(NAMED, { version: 'v1', chosen: { ...LINES, text: 'x'.repeat(8000) } })
    expect(most.quote?.text).toHaveLength(8000)
  })
})

async function opened(isOpen = true, more: readonly WireEntry[] = []) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  const listeners = new Set<() => void>()
  let seen: SeenFile | null = null
  const drawn: { point?: ((seen: SeenFile) => void) | undefined } = {}
  await act(async () =>
    providerOf(mounted.root, TAKEN.fileViewer).attach({
      draw: file => {
        drawn.point = (file as Parameters<FileViewer['draw']>[0]).point
        return null
      },
      drafts: testDrafts(),
      front: {
        read: () => seen,
        watch: listener => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    }),
  )
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  if (isOpen) {
    fireEvent.click(screen.getByRole('button', { name: '甲' }))
    await settle()
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page([assistantEntry('1', '1', '内容'), ...more], '1'),
    })
    await settle()
  }
  const show = async (file: PreviewFile, next: Partial<SeenFile> = {}) => {
    act(() => void providedOn(mounted.shell, sessionPreviewKey)?.here()?.(file))
    act(() => {
      seen = { ...SEEN, identity: file.source.identity, ...next }
      for (const listener of listeners) listener()
    })
    await settle()
  }
  const action = mounted.shell.items('actions').find(({ id }) => id === 'session.point')!
  const pointing = providedOn(mounted.shell, sessionPointingKey)!
  return { ...mounted, fake, show, action, pointing, drawn }
}
const fileOf = (mention: PreviewFile['mention']): PreviewFile => ({
  source: testSource('src/cart.ts', 'cart.ts'),
  ...(mention === undefined ? {} : { mention }),
})

describe('pointing the agent at something from elsewhere', () => {
  it('puts it where the caret stands with a space on both sides, gives the caret back, and asks its version after', async () => {
    const { pointing, fake } = await opened()
    type('看对吗')
    choose(1)
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    act(() => void expect(pointing.point([FILE])).toBe(true))
    expect([written(), caret()]).toEqual(['看 @docs 对吗', [8, 8]])
    expect(document.activeElement).toBe(field())
    const asked = await fake.next('locate-mention')
    expect(asked.body).toMatchObject({
      session: 'ses_a',
      at: { source: 'workspace', identity: 'docs' },
    })
  })

  it('the key points at the row the focus is on, else at what is chosen or on show in the preview', async () => {
    const { action, pointing, show } = await opened()
    expect(action.keys).toEqual([{ chord: 'Mod+Shift+L', layer: 'global' }])
    expect(action.available()).toBe('没有可以指的东西')
    await show(fileOf(() => NAMED))
    expect(action.available()).toBe(true)
    act(() => void action.run())
    expect(written()).toBe('@cart.ts ')
    await show(
      fileOf(() => NAMED),
      { chosen: LINES },
    )
    act(() => void action.run())
    expect(written()).toBe('@cart.ts @cart.ts:8-9 ')
    const leave = pointing.offer(() => [FILE])
    act(() => void action.run())
    expect(written()).toBe('@cart.ts @cart.ts:8-9 @docs ')
    leave()
    act(() => void action.run())
    expect(written()).toBe('@cart.ts @cart.ts:8-9 @docs @cart.ts:8-9 ')
  })

  it('a file on show is pointed at from its head only when its owner says how', async () => {
    const { show, drawn } = await opened()
    await show(fileOf(() => null))
    expect(drawn.point).toBeUndefined()
    await show({ ...fileOf(() => NAMED), source: testSource('src/other.ts', 'other.ts') })
    act(() => drawn.point?.({ ...SEEN, chosen: LINES }))
    expect(written()).toBe('@cart.ts:8-9 ')
  })

  it('with no session open it says why not', async () => {
    const { action, pointing } = await opened(false)
    const why = '没有打开的会话，或这个会话现在不收话'
    expect([action.available(), pointing.point([FILE])]).toEqual([why, why])
  })

  it('in a session that is frozen it cannot be done, and says why', async () => {
    const frozen = plainEntry('2', '1', 'session.frozen', { tool: 'read' })
    const { action, pointing } = await opened(true, [frozen])
    pointing.offer(() => [FILE])
    const why = '会话已冻结，不能再发消息'
    expect([action.available(), pointing.can(), pointing.point([FILE])]).toEqual([why, why, why])
    expect(written()).toBe('')
  })

  it('what is dragged from where files stand is pointed at where it is dropped; anything else is not', async () => {
    await opened()
    type('看')
    const form = field().closest('form')!
    const drop = (data: string) =>
      fireEvent.drop(form, {
        dataTransfer: { types: [POINTED_DRAG], files: [], getData: () => data },
      })
    drop(JSON.stringify([FILE, { ...FILE, identity: 'src', shown: '@src', name: 'src' }]))
    expect(written()).toBe('看 @docs @src ')
    drop('[{"shown":"@x"}]')
    drop('not even that')
    expect(written()).toBe('看 @docs @src ')
  })

  it('two of one name in two workspaces are told apart, and one message points at 64 things at most', async () => {
    const { pointing } = await opened()
    const cart = { ...FILE, shown: '@cart.ts:1', name: 'cart.ts', lines: { from: 1, to: 1 } }
    act(() => void pointing.point([{ ...cart, identity: 'one' }]))
    act(() => void pointing.point([{ ...cart, identity: 'two', within: 'blog' }]))
    expect(written()).toBe('@cart.ts:1 @blog/cart.ts:1 ')
    const many = Array.from({ length: 63 }, () => FILE)
    act(() => void expect(pointing.point(many)).toBe('一句话最多指 64 样'))
    expect(written()).toBe('@cart.ts:1 @blog/cart.ts:1 ')
    act(() => void expect(pointing.point(many.slice(1))).toBe(true))
    expect(written().match(/@/gu)).toHaveLength(64)
  })
})

describe('what it takes a while to know', () => {
  const HERE = { tenant: TENANT, session: 'ses_a', names: ['docs'] }

  it('goes where the caret stands in the session it was meant for, and takes nobody the caret', async () => {
    const { pointing } = await opened()
    type('看')
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    act(() => void expect(pointing.point([FILE], HERE)).toBe(true))
    expect(written()).toBe('看 @docs ')
    expect(document.activeElement).not.toBe(field())
  })

  it('goes into the draft of that session when another is on show, and stands there when it is opened again', async () => {
    const { pointing, fake } = await opened()
    type('看')
    act(() => void expect(pointing.point([FILE], { ...HERE, session: 'ses_other' })).toBe(true))
    expect(written()).toBe('看')
    const located = pointing.locate('/srv/docs', { tenant: TENANT, session: 'ses_other' })
    const asked = await fake.next('locate-mention')
    expect(asked.body).toMatchObject({ session: 'ses_other', at: { path: '/srv/docs' } })
    asked.answer({ outcome: 'succeeded', body: { thing: null } })
    expect(await located).toBeNull()
  })

  it('for the words being written then goes into no others', async () => {
    const { pointing, shell } = await opened()
    const drafts = providedOn(shell, sessionComposerIntakeKey) as ComposerDraftStore
    const then = { tenant: TENANT, session: 'ses_a', draft: drafts.read('ses_a').draft }
    type('看')
    act(() => void expect(pointing.point([FILE], then)).toBe(true))
    expect(written()).toBe('看 @docs ')
    act(() => void drafts.take('ses_a'))
    type('下一句')
    const why = '那一句已经不在写了，没有指给它'
    for (const each of [then, { ...then, session: 'ses_b' }]) {
      expect(pointing.point([FILE], each)).toBe(why)
      expect(pointing.exchange('a1', FILE, each)).toBe(why)
    }
    expect(written()).toBe('下一句')
  })

  it('leaves what an input method is writing alone, and goes in once it is done', async () => {
    const { pointing } = await opened()
    type('看')
    fireEvent.compositionStart(field())
    act(() => void expect(pointing.point([FILE])).toBe(true))
    expect(written()).toBe('看')
    type('看看')
    fireEvent.compositionEnd(field())
    await settle()
    expect(written()).toBe('看看 @docs ')
  })
})
