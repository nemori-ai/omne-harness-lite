// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { provideOn, providedOn } from '@omne-harness/shell-contract/testing'
import { sessionPreviewKey } from '../src/cordis.ts'
import type { ComposerHelper } from '../src/model/composer-assistant.ts'
import type { FileViewer, PreviewFile } from '../src/model/preview-files.ts'
import { toTree } from '../src/model/plain.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { testDrafts, testSource } from './fixtures/preview-files.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })

/** What is in front, as whoever draws files says: the file, its version, and whether it has a draft. */
function sight() {
  type Seen = Readonly<{ identity: string; version: string; isDrafted: boolean }>
  const listeners = new Set<() => void>()
  let now: Seen | null = null
  const front: NonNullable<FileViewer['front']> = {
    read: () => now,
    watch: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const see = (identity: string | null, over: Partial<Seen> = {}) =>
    act(() => {
      now = identity === null ? null : { identity, version: 'sha256:1', isDrafted: false, ...over }
      for (const listener of listeners) listener()
    })
  return { front, see }
}

const fileOf = (name: string, known = true): PreviewFile => ({
  source: testSource(name, name),
  ...(known && { mention: () => ({ source: 'workspace', identity: name, shown: name }) }),
})

async function opened(entries = [assistantEntry('1', '1', '内容')]) {
  stubRoom(1440)
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  const { front, see } = sight()
  await act(async () =>
    providerOf(mounted.root, TAKEN.fileViewer).attach({
      draw: ({ source }) => <p>{source.facts().name}</p>,
      drafts: testDrafts(),
      front,
    }),
  )
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(entries, String(entries.length)),
  })
  await settle()
  const show = async (file: PreviewFile, over: Parameters<typeof see>[1] = {}) => {
    act(() => void providedOn(mounted.shell, sessionPreviewKey)?.here()?.(file))
    see(file.source.identity, over)
    await settle()
  }
  const say = async (words: string) => {
    fireEvent.change(screen.getByRole('textbox', { name: '输入消息' }), {
      target: { value: words },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await settle()
    return fake.next('send-input')
  }
  return { ...mounted, fake, see, show, say }
}

const chip = () => document.querySelector('.omne-looking')?.textContent ?? null

it('what is on show goes along with the words, at its version and with whether it has a draft, and the bubble says so', async () => {
  const w = await opened()
  expect(chip()).toBeNull()
  await w.show(fileOf('结算流程.excalidraw'), { version: 'sha256:9', isDrafted: true })
  expect(chip()).toBe('在看 结算流程.excalidraw')
  expect((await w.say('装一个能画它的')).body).toMatchObject({
    mentions: [
      {
        source: 'workspace',
        identity: '结算流程.excalidraw',
        shown: '结算流程.excalidraw',
        version: 'sha256:9',
        by: 'interface',
        at: null,
        drafted: true,
      },
    ],
  })
  expect(document.querySelector('.omne-message[data-role=user]')?.textContent).toContain(
    '在看 结算流程.excalidraw',
  )
})

it('follows what is looked at, and is not there for what nobody can point at, or once nothing is in front', async () => {
  const w = await opened()
  await w.show(fileOf('a.md'))
  await w.show(fileOf('b.md'))
  expect(chip()).toBe('在看 b.md')
  await w.show(fileOf('别人的.pdf', false))
  expect(chip()).toBeNull()
  expect((await w.say('看看')).body).not.toHaveProperty('mentions')
  await w.show(fileOf('a.md'))
  w.see(null)
  await settle()
  expect(chip()).toBeNull()
})

it('left out it does not go this once; it is back after sending, and at another file', async () => {
  const w = await opened()
  await w.show(fileOf('a.md'))
  const leaveOut = () => fireEvent.click(screen.getByRole('button', { name: '这次不带「a.md」' }))
  leaveOut()
  expect(chip()).toBeNull()
  w.see('a.md', { version: 'sha256:2' })
  await settle()
  expect(chip()).toBeNull()
  expect((await w.say('你好')).body).not.toHaveProperty('mentions')
  expect(chip()).toBe('在看 a.md')
  leaveOut()
  await w.show(fileOf('b.md'))
  expect(chip()).toBe('在看 b.md')
  await w.show(fileOf('a.md'))
  expect(chip()).toBe('在看 a.md')
})

it('words for the system take nothing along', async () => {
  const w = await opened()
  const helper: ComposerHelper = {
    subscribe: () => () => undefined,
    read: () => SEEN,
    input: () => undefined,
    composing: () => undefined,
    key: () => ({ kind: 'pass' }),
    take: () => ({ kind: 'pass' }),
    literal: text => text,
    refused: () => undefined,
    close: () => undefined,
  }
  await provideOn(w.root, TAKEN.composerAssistant, { open: () => helper })
  await w.show(fileOf('a.md'))
  expect(chip()).toBeNull()
  expect((await w.say('/compact')).body).not.toHaveProperty('mentions')
})
const SEEN = {
  marks: [],
  ghost: '',
  menu: null,
  blocked: null,
  seen: { command: 'omne-official:compact', references: [] },
}

it('a server that knows no mentions still gets the words', async () => {
  const w = await opened()
  await w.show(fileOf('a.md'))
  const sent = await w.say('你好')
  expect(sent.body).toHaveProperty('mentions')
  sent.answer({ outcome: 'unavailable' })
  await settle()
  const again = await w.fake.next('send-input')
  expect(again.body).not.toHaveProperty('mentions')
  const idOf = (body: unknown) => (body as { acceptId: string }).acceptId
  expect(idOf(again.body)).toBe(idOf(sent.body))
})

it('words in the log say what was on show when they were sent, and only that', async () => {
  const mentions = [
    { by: 'interface', shown: 'a.md' },
    { by: 'person', shown: '@b.md' },
  ]
  const said = (entry: string, id: string, more: object = {}) => ({
    entryId: entry,
    revision: entry,
    kind: 'message.user',
    payload: toTree({
      kind: 'message.user',
      message: {
        id,
        role: 'user',
        blocks: [
          {
            kind: 'text',
            id: 'b',
            visibility: { toHuman: true, toModel: true },
            text: `话${entry}`,
          },
          {
            kind: 'text',
            id: 'named-1',
            visibility: { toHuman: false, toModel: true },
            text: '在看  工作区 shop',
            origin: { name: 'session.mentions', layer: 'mentions', version: '1', digest: 'd' },
          },
        ],
      },
      ...more,
    }),
  })
  await opened([
    said('1', 'msg-1', { mentions }),
    assistantEntry('2', '2', '好'),
    said('3', 'msg-2'),
  ])
  const drawn = [...document.querySelectorAll('.omne-message[data-role=user]')]
  expect(drawn.map(each => each.textContent)).toEqual(['你话1在看 a.md', '你话3'])
})
