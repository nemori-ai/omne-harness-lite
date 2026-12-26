// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { provideOn, providedOn } from '@omne-harness/shell-contract/testing'
import type {
  Assist,
  AssistAnswer,
  AssistKey,
  ComposerHelper,
} from '../src/model/composer-assistant.ts'
import type { ComposerDraftStore } from '../src/model/composer-drafts.ts'
import { sessionComposerIntakeKey } from '../src/module.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import { assistantEntry, listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, TAKEN } from './fixtures/shell.tsx'
import { caret, type, written } from './fixtures/words.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

/** A helper whose answers the case sets; it records what the composer told it. */
function scripted() {
  const told: string[] = []
  const listeners = new Set<() => void>()
  let shown: Assist = { marks: [], ghost: '', menu: null, blocked: null, seen: null }
  const answers = new Map<AssistKey, AssistAnswer>()
  const helper: ComposerHelper = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: () => shown,
    input: (text, caret) => told.push(`input ${text} ${String(caret)}`),
    composing: on => told.push(`composing ${String(on)}`),
    key: key => answers.get(key) ?? { kind: 'pass' },
    take: at => (told.push(`take ${String(at)}`), { kind: 'edit', text: '/review ', caret: 8 }),
    literal: text => `\\${text}`,
    refused: reason => told.push(`refused ${reason}`),
    close: () => told.push('close'),
  }
  const show = (next: Partial<Assist>) =>
    act(() => {
      shown = { ...shown, ...next }
      for (const listener of listeners) listener()
    })
  const opened: string[] = []
  const assistant = {
    open: (tenant: string, session: string) => (opened.push(`${tenant} ${session}`), helper),
  }
  return { assistant, told, show, answers, opened }
}

async function opened() {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  const script = scripted()
  await provideOn(mounted.root, TAKEN.composerAssistant, script.assistant)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([assistantEntry('1', '1', '内容')], '1'),
  })
  await settle()
  return { ...mounted, fake, ...script }
}

const box = () => screen.getByRole('combobox', { name: '输入消息' })
const sendButton = () => screen.getByRole('button', { name: '发送' })

it('opens a helper for the tenant and the session, and tells it the words, the caret and the IME', async () => {
  const { opened: asked, told } = await opened()
  expect(asked).toEqual([`${TENANT} ses_a`])
  type('/re')
  fireEvent.compositionStart(box())
  fireEvent.compositionEnd(box())
  await settle()
  expect(told).toEqual(['input /re 3', 'composing true', 'composing false'])
})

it('draws the marks and the menu the helper gives, and takes a row clicked or the key it holds', async () => {
  const { show, answers, told } = await opened()
  type('用 /re')
  await show({
    marks: [{ from: 2, to: 5, tone: 'reference', label: '引用 /re' }],
    menu: {
      items: [
        { id: 'skill:review', label: '/review', title: '评审', kind: 'Skill', unavailable: null },
        { id: 'skill:old', label: '/old', title: '旧', kind: 'Skill', unavailable: '停用了' },
      ],
      selected: 0,
      note: '句中：只列能引用的 Skill，共 2 项',
    },
  })
  const mark = document.querySelector('.omne-words mark')
  expect([mark?.textContent, mark?.getAttribute('data-tone')]).toEqual(['/re', 'reference'])
  const rows = screen.getAllByRole('option')
  expect(rows.map(row => row.getAttribute('aria-disabled'))).toEqual(['false', 'true'])
  expect(screen.getByText('停用了')).not.toBeNull()
  expect(box().getAttribute('aria-expanded')).toBe('true')
  expect(box().getAttribute('aria-haspopup')).toBe('listbox')
  expect(box().hasAttribute('aria-multiline')).toBe(false)
  fireEvent.mouseDown(rows[0]!)
  expect(told).toContain('take 0')
  expect(written()).toBe('/review ')
  answers.set('tab', { kind: 'edit', text: '/release ', caret: 9 })
  fireEvent.keyDown(box(), { key: 'Tab' })
  expect(written()).toBe('/release ')
})

it('sends what the helper saw with the words, and nothing when it saw nothing', async () => {
  const { fake, show } = await opened()
  type('用 /review 看')
  await show({ seen: { command: null, references: ['skill:review'] } })
  fireEvent.keyDown(box(), { key: 'Enter' })
  await settle()
  const sent = await fake.next('send-input')
  expect(sent.body).toMatchObject({ seen: { command: null, references: ['skill:review'] } })
  await show({ seen: null })
  type('你好')
  fireEvent.click(sendButton())
  await settle()
  expect((await fake.next('send-input')).body).not.toHaveProperty('seen')
})

it('cannot send a head that would be refused; sending it as it is puts a backslash first and sends no view', async () => {
  const { fake, show, shell } = await opened()
  type('/nope')
  await show({
    blocked: '没有这个命令：/nope',
    menu: { items: [], selected: 0, note: '开头：命令与 Skill，共 0 项' },
  })
  expect(screen.queryByText('没有这个命令：/nope')).toBeNull()
  expect(sendButton()).toHaveProperty('disabled', true)
  type('/nope 做')
  await show({
    blocked: '没有这个命令：/nope',
    menu: null,
    seen: { command: null, references: [] },
  })
  expect(sendButton()).toHaveProperty('disabled', true)
  fireEvent.keyDown(box(), { key: 'Enter' })
  expect(screen.getByText('没有这个命令：/nope')).not.toBeNull()
  const drafts = providedOn(shell, sessionComposerIntakeKey) as ComposerDraftStore
  const offer = (ready: boolean) =>
    act(async () => {
      const { draft } = drafts.read('ses_a')
      drafts.offer({ session: 'ses_a', draft, source: 'media', attachments: [], ready })
    })
  await offer(false)
  const asItIs = screen.getByRole('button', { name: '按原样发送' })
  expect(asItIs).toHaveProperty('disabled', true)
  fireEvent.click(asItIs)
  await settle()
  expect(fake.calls.some(({ operation }) => operation === 'send-input')).toBe(false)
  await offer(true)
  fireEvent.click(asItIs)
  await settle()
  const sent = await fake.next('send-input')
  expect(JSON.stringify(sent.body)).toContain('\\\\/nope 做')
  expect(sent.body).not.toHaveProperty('seen')
})

it('tells the helper once why the server refused an input, and closes it with the composer', async () => {
  const { fake, told, withdraw } = await opened()
  type('照 /gone 做')
  fireEvent.keyDown(box(), { key: 'Enter' })
  await settle()
  ;(await fake.next('send-input')).answer({
    outcome: 'invalid',
    body: { field: 'value.message', reason: 'what was shown changed: now x, was y' },
  })
  await settle()
  expect(told.filter(line => line.startsWith('refused'))).toEqual([
    'refused what was shown changed: now x, was y',
  ])
  expect(screen.getByText(/原因：what was shown changed/u)).not.toBeNull()
  await withdraw()
  expect(told.at(-1)).toBe('close')
})

it('puts the caret after the taken words, and one undo takes the whole of them back', async () => {
  const { answers } = await opened()
  type('/rel')
  answers.set('tab', { kind: 'edit', text: '/release ', caret: 9 })
  fireEvent.keyDown(box(), { key: 'Tab' })
  expect([written(), caret()]).toEqual(['/release ', [9, 9]])
  fireEvent.keyDown(box(), { key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true })
  expect(written()).toBe('/rel')
})

it('names each kind once above its rows, and the field points at the row it stands on', async () => {
  const { show } = await opened()
  type('/')
  const item = (id: string, kind: string) =>
    ({ id, label: `/${id}`, title: id, kind, unavailable: null }) as const
  await show({
    menu: {
      items: [item('model', '系统命令'), item('archive', '系统命令'), item('goal', '提示词命令')],
      selected: 1,
      note: '开头：命令与 Skill，共 3 项',
    },
  })
  const list = screen.getByRole('listbox')
  expect([...list.children].map(row => [row.getAttribute('role'), row.textContent])).toEqual([
    ['presentation', '系统命令'],
    ['option', '/modelmodel'],
    ['option', '/archivearchive'],
    ['presentation', '提示词命令'],
    ['option', '/goalgoal'],
  ])
  const pointed = document.getElementById(box().getAttribute('aria-activedescendant') ?? '')
  expect(pointed?.textContent).toBe('/archivearchive')
  await show({ menu: null })
  expect(box().hasAttribute('aria-activedescendant')).toBe(false)
})

it('a press on the card outside its controls puts the caret in the field; a control keeps its own press', async () => {
  await opened()
  const form = box().closest('form')
  if (form === null) throw new Error('no composer')
  act(() => (document.activeElement as HTMLElement | null)?.blur())
  expect(fireEvent.mouseDown(form)).toBe(false)
  expect(document.activeElement).toBe(box())
  act(() => box().blur())
  expect(fireEvent.mouseDown(sendButton())).toBe(true)
  expect(document.activeElement).not.toBe(box())
})
