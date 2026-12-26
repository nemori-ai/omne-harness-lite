// @vitest-environment happy-dom
import { definePoint, serviceKey, type PointSink } from '@omne-harness/shell-contract'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { provideOn, providedOn } from '@omne-harness/shell-contract/testing'
import { sessionPreviewKey } from '../src/cordis.ts'
import type { AccountPreferences } from '../src/model/looking-choice.ts'
import type { ComposerHelper } from '../src/model/composer-assistant.ts'
import type {
  FileViewer,
  PreviewFile,
  PreviewSurface,
  SurfaceSeen,
} from '../src/model/preview-files.ts'
import { toTree } from '../src/model/plain.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { testDrafts, testSource } from './fixtures/preview-files.ts'
import { stubRoom } from './fixtures/room.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'
import { point, type } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })

/** What is in front, as whoever draws files says: the file, its version, and whether it has a draft. */
function sight() {
  type Seen = NonNullable<ReturnType<NonNullable<FileViewer['front']>['read']>>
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
      now =
        identity === null
          ? null
          : { identity, version: 'sha256:1', isDrafted: false, chosen: null, ...over }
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
  const kept = {
    value,
    revision: 1,
    isDown: false,
    writes: 'answered' as 'answered' | 'lost' | 'lost on the way',
    reads: 0,
    unreadableAfterWrite: false,
  }
  const port: { -readonly [K in keyof AccountPreferences]: AccountPreferences[K] } = {
    read: async () =>
      (kept.reads += 1) && (kept.isDown || kept.unreadableAfterWrite)
        ? { kind: 'failed', why: '账号上的偏好暂时读写不了' }
        : { kind: 'read', value: kept.value, revision: String(kept.revision) },
    write: async (_name, value_, expected) => {
      if (kept.isDown) return { kind: 'failed', why: '账号上的偏好暂时读写不了' }
      if (kept.writes === 'lost on the way') return { kind: 'unknown' }
      if (expected !== String(kept.revision))
        return { kind: 'conflict', revision: String(kept.revision) }
      kept.value = value_
      kept.revision += 1
      if (kept.writes === 'lost') return { kind: 'unknown' }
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
    type(words)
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

it('with 64 things pointed at there is no room for it: it says so, and does not go along', async () => {
  const w = await opened()
  await w.show(fileOf('a.md'))
  const things = Array.from({ length: 64 }, (_, at) => {
    const name = `f${String(at)}`
    return {
      source: 'workspace',
      identity: name,
      version: null,
      shown: `@${name}`,
      kind: '文件',
      icon: 'file',
      name,
      within: null,
    }
  })
  point(...things.slice(1))
  expect(chip()).toBe('在看 a.md')
  point(...things.slice(0, 1))
  expect(chip()).toBe('指满了，这一句不带正看着的「a.md」')
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  await settle()
  const { mentions } = (await w.fake.next('send-input')).body as { mentions: { by: string }[] }
  expect(new Set(mentions.map(({ by }) => by))).toEqual(new Set(['person']))
  expect(mentions).toHaveLength(64)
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

/** A surface as whoever draws a directory opens it: `see` says what is in front of the person there. */
function surfaceOf(identity: string, title: string, origin = identity) {
  const listeners = new Set<() => void>()
  let now: SurfaceSeen | null = null
  const surface: PreviewSurface = {
    identity,
    title,
    origin,
    draw: () => <p>{`${title} 画在这里`}</p>,
    seen: {
      read: () => now,
      watch: listener => (listeners.add(listener), () => void listeners.delete(listener)),
    },
  }
  const see = (path: string | null, chosen: SurfaceSeen['chosen'] = null) =>
    act(() => {
      const mention = { source: 'workspace', identity: path ?? '', shown: path ?? '' }
      now = path === null ? null : { mention, version: 'sha256:1', chosen }
      for (const listener of [...listeners]) listener()
    })
  return { surface, see, listeners }
}

it('a surface has a tab of its own, once, and what is in front there goes along as a file does', async () => {
  const w = await opened()
  const show = async (surface: PreviewSurface) => {
    act(() => void providedOn(w.shell, sessionPreviewKey)?.here()?.(surface))
    await settle()
  }
  const tabs = () => screen.getAllByRole('tab').map(({ textContent }) => textContent)
  const docs = surfaceOf('docs', 'Obsidian 库')
  await show(docs.surface)
  await show(docs.surface)
  expect(tabs()).toContain('Obsidian 库')
  expect(tabs().filter(text => text === 'Obsidian 库')).toHaveLength(1)
  expect(screen.getByText('Obsidian 库 画在这里')).toBeTruthy()
  expect(chip()).toBeNull()
  docs.see('定价规则.md')
  expect(chip()).toBe('在看 定价规则.md')
  docs.see('退货流程.md')
  expect((await w.say('改它')).body).toMatchObject({
    mentions: [{ identity: '退货流程.md', version: 'sha256:1', by: 'interface' }],
  })
  await show(surfaceOf('notes', 'Obsidian 库').surface)
  expect(tabs()).toEqual(expect.arrayContaining(['Obsidian 库 docs', 'Obsidian 库 notes']))
  expect(chip()).toBeNull()
  expect(docs.listeners.size).toBe(0)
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

/** The settings are drawn once, hidden, and are what comes into view when a person opens them. */
function stubInView() {
  const tell = new Set<(isIntersecting: boolean) => void>()
  class StandIn {
    readonly #told: (isIntersecting: boolean) => void
    constructor(callback: (seen: readonly Readonly<{ isIntersecting: boolean }>[]) => void) {
      this.#told = isIntersecting => callback([{ isIntersecting }])
    }
    observe(): void {
      tell.add(this.#told)
    }
    disconnect(): void {
      tell.delete(this.#told)
    }
  }
  vi.stubGlobal('IntersectionObserver', StandIn)
  return (isIntersecting: boolean) => act(() => tell.forEach(told => told(isIntersecting)))
}

async function withAccount(value: string | null = null) {
  const { kept, port } = account(value)
  const inView = stubInView()
  let row: ReactNode = null
  const personalSettings: PointSink<Readonly<Record<string, never>>> = {
    name: SETTINGS.name,
    contribute: (_, item) => void (row = item.render({ scope: TENANT, subject: {} })),
  }
  const w = await opened(undefined, { preferences: PREFERENCES, personalSettings }, port)
  render(<>{row}</>)
  const openSettings = async () => {
    inView(false)
    inView(true)
    await settle()
  }
  const control = () =>
    screen.getByRole<HTMLButtonElement>('switch', { name: '说话时带上正看着的文件' })
  const isOn = () => control().getAttribute('aria-checked') === 'true'
  const turn = async () => {
    fireEvent.click(control())
    await settle()
  }
  return { ...w, kept, port, control, isOn, turn, openSettings }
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

const back = async () => {
  act(() => void window.dispatchEvent(new Event('focus')))
  await settle()
}

it('an answer that never came is found out by reading: set after all, or as it was; told as neither before', async () => {
  const w = await withAccount()
  await w.show(fileOf('a.md'))
  w.kept.writes = 'lost'
  await w.turn()
  expect([w.isOn(), chip(), w.kept.value]).toEqual([false, null, OFF])
  expect(document.querySelector('[data-inline-notice]')).toBeNull()
  w.kept.writes = 'lost on the way'
  await w.turn()
  expect([w.isOn(), chip()]).toEqual([false, null])
  expect(screen.getByText('没有等到答复，账号上现在是这样')).not.toBeNull()
})

it('while nobody can tell whether it was set nothing goes along, and it stands as the person put it', async () => {
  const w = await withAccount(OFF)
  await w.show(fileOf('a.md'))
  w.kept.writes = 'lost'
  const { kept } = w
  kept.unreadableAfterWrite = true
  await w.turn()
  expect([w.isOn(), chip()]).toEqual([true, null])
  expect(screen.getByText('没有等到答复，不知道设上没有')).not.toBeNull()
  await back()
  expect(screen.getByText('没有等到答复，不知道设上没有')).not.toBeNull()
  kept.unreadableAfterWrite = false
  await back()
  expect([w.isOn(), chip()]).toEqual([true, '在看 a.md'])
  expect(document.querySelector('[data-inline-notice]')).toBeNull()
})

it('turned off somewhere else it is off here once the person is back at the window, or opens the settings', async () => {
  const w = await withAccount()
  await w.show(fileOf('a.md'))
  expect(chip()).toBe('在看 a.md')
  const elsewhere = (value: string | null) => {
    w.kept.value = value
    w.kept.revision += 1
  }
  elsewhere(OFF)
  await back()
  expect([w.isOn(), chip()]).toEqual([false, null])
  elsewhere(null)
  await w.openSettings()
  expect([w.isOn(), chip()]).toEqual([true, '在看 a.md'])
  w.kept.isDown = true
  await back()
  expect([w.isOn(), chip()]).toEqual([true, null])
  expect(screen.getByText('账号上的偏好暂时读写不了')).not.toBeNull()
})

it('coming back tells itself twice and is read once', async () => {
  const w = await withAccount()
  const before = w.kept.reads
  act(() => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await settle()
  expect(w.kept.reads).toBe(before + 1)
})

it('something else coming or going in the program neither reads it again nor drops what is being set', async () => {
  const w = await withAccount()
  await w.show(fileOf('a.md'))
  const { reads } = w.kept
  let answer = (): void => undefined
  const { write } = w.port
  w.port.write = async (...asked) => {
    await new Promise<void>(resolve => void (answer = resolve))
    return write(...asked)
  }
  fireEvent.click(w.control())
  await provideOn(w.root, serviceKey<string>('test.something-else'), 'here')
  await settle()
  expect([w.isOn(), chip(), w.kept.reads]).toEqual([false, null, reads])
  answer()
  await settle()
  expect([w.isOn(), w.kept.value]).toEqual([false, OFF])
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
