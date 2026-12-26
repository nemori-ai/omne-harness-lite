// @vitest-environment happy-dom
import { definePoint, serviceKey, type PointSink } from '@omne-harness/shell-contract'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it } from 'vitest'
import { provideOn, providedOn } from '@omne-harness/shell-contract/testing'
import { sessionPreviewKey } from '../src/cordis.ts'
import type { AccountPreferences } from '../src/model/looking-choice.ts'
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

const PREFERENCES = serviceKey<AccountPreferences>('test.preferences')

/** What the account keeps: `down` while it cannot be reached. */
function account(value: string | null = null) {
  const kept = { value, revision: 1, isDown: false }
  const port: AccountPreferences = {
    read: async () =>
      kept.isDown
        ? { kind: 'failed', why: '账号上的偏好暂时读写不了' }
        : { kind: 'read', value: kept.value, revision: String(kept.revision) },
    write: async (_name, value_, expected) => {
      if (kept.isDown) return { kind: 'failed', why: '账号上的偏好暂时读写不了' }
      if (expected !== String(kept.revision))
        return { kind: 'conflict', revision: String(kept.revision) }
      kept.value = value_
      kept.revision += 1
      return { kind: 'written', revision: String(kept.revision) }
    },
  }
  return { kept, port }
}

async function opened(
  entries = [assistantEntry('1', '1', '内容')],
  options: Parameters<typeof mountModule>[2] = {},
  preferences?: AccountPreferences,
) {
  stubRoom(1440)
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT, options)
  if (preferences !== undefined) await provideOn(mounted.root, PREFERENCES, preferences)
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

const SETTINGS = definePoint<Readonly<Record<string, never>>>({
  name: 'test.personal-settings',
  title: '只管自己的',
  summary: 'What a case puts on the settings page.',
  subject: { encode: () => '', decode: () => ({}) },
})
const OFF = JSON.stringify({ format: 'omne/looking-at@1', on: false })

async function withAccount(value: string | null = null) {
  const { kept, port } = account(value)
  let row: ReactNode = null
  const personalSettings: PointSink<Readonly<Record<string, never>>> = {
    name: SETTINGS.name,
    contribute: (_, item) => void (row = item.render({ scope: TENANT, subject: {} })),
  }
  const w = await opened(undefined, { preferences: PREFERENCES, personalSettings }, port)
  render(<>{row}</>)
  const control = () =>
    screen.getByRole<HTMLButtonElement>('switch', { name: '说话时带上正看着的文件' })
  const isOn = () => control().getAttribute('aria-checked') === 'true'
  const turn = async () => {
    fireEvent.click(control())
    await settle()
  }
  return { ...w, kept, control, isOn, turn }
}

it('turned off in the settings it is not there and does not go along, until it is turned on again', async () => {
  const w = await withAccount()
  await w.show(fileOf('a.md'))
  expect([w.isOn(), chip()]).toEqual([true, '在看 a.md'])
  await w.turn()
  expect([w.isOn(), chip(), w.kept.value]).toEqual([false, null, OFF])
  expect((await w.say('你好')).body).not.toHaveProperty('mentions')
  await w.turn()
  expect(chip()).toBe('在看 a.md')
})

it.each([
  ['turned off on another device', OFF],
  ['written by another version of the program', '{"format":"omne/looking-at@2"}'],
])('%s it does not go along', async (_, value) => {
  const w = await withAccount(value)
  await w.show(fileOf('a.md'))
  expect([w.isOn(), chip()]).toEqual([false, null])
})

it('while the account cannot be read nothing goes along; what could not be written is said and not taken for done', async () => {
  const w = await withAccount()
  await w.show(fileOf('a.md'))
  w.kept.isDown = true
  await w.turn()
  expect([w.isOn(), chip()]).toEqual([true, '在看 a.md'])
  expect(screen.getByText('账号上的偏好暂时读写不了')).not.toBeNull()
  w.kept.isDown = false
  w.kept.value = OFF
  w.kept.revision += 1
  await w.turn()
  expect([w.isOn(), chip()]).toEqual([false, null])
  expect(screen.getByText('别处刚改过，这里已经换成那边的')).not.toBeNull()
  cleanup()

  const { port, kept } = account()
  kept.isDown = true
  const other = await opened(undefined, { preferences: PREFERENCES }, port)
  await other.show(fileOf('a.md'))
  expect(chip()).toBeNull()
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
