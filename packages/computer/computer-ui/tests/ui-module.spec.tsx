// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { computerProtocol } from '@omne-harness/computer-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import {
  definePoint,
  defineRenderPoint,
  partsOn,
  serviceKey,
  SPEAKS_AS_SYSTEM,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { createComputerUiModule } from '../src/cordis.ts'
import { COMPUTER_WINDOW_KIND, type SideOpener } from '../src/module.tsx'
import { fakeClient, SESSION, view } from './fixtures/client.ts'
import { changesIn } from '../src/model/keep-out.ts'
import type { KeepOutSubject } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { startShell } from './fixtures/reference-shell.ts'

type Subject = KeepOutSubject & Readonly<{ schema: JsonValue }>
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const control = defineRenderPoint<Subject>({
  name: 'assets.control',
  title: 'test',
  summary: 'test',
  subject: 'test',
  key: 'test',
  example: '{}',
})
const side = definePoint<{ readonly session: string }>({
  title: 'test',
  name: 'session.side',
  subject: { encode: value => value.session, decode: text => ({ session: text }) },
})
const detail = defineRenderPoint<string>({
  name: 'human-intervention.release-detail',
  title: 'test',
  summary: 'test',
  key: 'test',
  scopes: SPEAKS_AS_SYSTEM,
})
const sideOpener = serviceKey<SideOpener>('test.side-opener')
const titled = (title: string): JsonValue => ({
  kind: 'object',
  entries: [{ key: 'title', value: { kind: 'string', value: title } }],
})
const WEB = { key: 'opens:web-addresses', kind: 'web-addresses' }
const VIEW = {
  apps: [
    { key: 'a', name: 'Notes', running: false },
    { key: 'b', name: 'Paint', running: true },
  ],
  given: [WEB],
  denied: [
    { key: 'd', name: 'Diary' },
    { key: 's', name: 'Surf', site: 'https://a.example' },
  ],
}
type Answer = Readonly<{ outcome: string; body?: unknown }> | Error

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
beforeAll(stubAnimation)
afterEach(cleanup)

async function drawn(
  answer: Answer = { outcome: 'succeeded', body: VIEW },
  { title = 'computer.list-changes', disabled = false } = {},
) {
  const { root, shell } = await startShell()
  control.declare(shell)
  const script = { answer, calls: 0 }
  const client = {
    'read-keep-out': async () => {
      script.calls += 1
      if (script.answer instanceof Error) throw script.answer
      return script.answer
    },
  }
  await serveProtocol(root, computerProtocol, client as never)
  await root.plugin(createComputerUiModule({ settingControl: control }))
  shell.tenant = TENANT
  let held: JsonValue | undefined
  function Setting() {
    const [value, change] = useState<JsonValue | undefined>(undefined)
    held = value
    const subject = { title: '不许碰的应用', schema: titled(title), value, disabled, change }
    return (
      <>
        {control.draw(
          shell,
          'array',
          subject,
          () => 'generic',
          node => node,
        )}
      </>
    )
  }
  const view = render(<Setting />)
  await settle()
  return { shell, view, script, changes: () => changesIn(held) }
}

it('declares its parts, and draws every other list as the row would', async () => {
  const { shell, view } = await drawn(undefined, { title: 'another list' })
  expect(view.container.textContent).toBe('generic')
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within]).sort()).toEqual([
    ['computer.keep-out', 'assets.setting.control'],
    ['computer.keep-out.denied', 'computer.keep-out'],
    ['computer.keep-out.row', 'computer.keep-out'],
    ['computer.session', 'session.side'],
    ['computer.session.hold', 'computer.session'],
    ['computer.session.stage', 'computer.session'],
    ['computer.session.window', 'computer.session'],
    ['computer.ways-off', 'computer.keep-out'],
    ['computer.window-card', 'human-intervention.paper.card.detail'],
  ])
})

it('puts one tab beside the open session, and leads a hand-off card to its window there', async () => {
  const { root, shell } = await startShell()
  control.declare(shell)
  side.declare(shell)
  detail.declare(shell)
  const fake = fakeClient([view('w1')])
  await serveProtocol(root, computerProtocol, fake.client)
  const opened: (readonly string[])[] = []
  await root.plugin(
    defineUiModule({
      name: 'side-opener',
      needs: {},
      apply(_shell, _needs, provide) {
        provide(sideOpener, { open: (...to) => void opened.push(to) })
      },
    }),
  )
  await root.plugin(
    createComputerUiModule({
      settingControl: control,
      releaseDetail: { name: detail.name, put: detail.put },
      sessionSide: side,
      sideOpener,
    }),
  )
  shell.tenant = TENANT
  expect(
    shell.items('attached').map(item => [item.anchor, item.id, item.label, item.order, item.fills]),
  ).toEqual([['session.side', 'computer', '电脑', 22, true]])
  const card = (subject: string) =>
    render(
      <>
        {detail.draw(
          shell,
          COMPUTER_WINDOW_KIND,
          subject,
          () => 'generic',
          node => node,
        )}
      </>,
    )
  expect(card('nonsense').container.textContent).toBe('generic')
  cleanup()
  const drawn = card(JSON.stringify({ window: 'w1' }))
  await settle()
  expect(drawn.container.textContent).toContain('Plan w1')
  fireEvent.click(drawn.getByRole('button', { name: '去看这扇窗' }))
  expect(opened).toEqual([[SESSION, 'computer']])
})

it('adds an application by its name, takes it off again, and lets in and puts back what the assembly gave', async () => {
  const { view, changes } = await drawn()
  fireEvent.click(view.getByRole('button', { name: '加一个应用' }))
  await settle()
  const picker = within(view.getByRole('radiogroup', { name: '加哪一个' }))
  expect(picker.getAllByRole('radio').map(each => each.textContent)).toEqual([
    'Paint 开着',
    'Notes',
  ])
  fireEvent.change(view.getByRole('textbox', { name: '按名字找应用' }), {
    target: { value: 'note' },
  })
  fireEvent.click(view.getByRole('radio', { name: 'Notes' }))
  await settle()
  expect(changes()).toEqual([{ change: 'keep-out', key: 'a', name: 'Notes' }])
  expect(view.container.textContent).toContain('你加的')
  fireEvent.click(view.getByRole('button', { name: '移出名单：Notes' }))
  expect(changes()).toEqual([])
  fireEvent.click(view.getByRole('button', { name: /^放开：/u }))
  expect(changes()).toMatchObject([{ change: 'let-in', key: WEB.key }])
  expect(view.container.textContent).toContain('你放开了')
  fireEvent.click(view.getByRole('button', { name: /^放回名单：/u }))
  expect(changes()).toEqual([])
})

it('lets one that is only looked at be used, and takes that back', async () => {
  const { view, changes } = await drawn({
    outcome: 'succeeded',
    body: { ...VIEW, lookOnly: [{ key: 'bank', name: 'Bank' }] },
  })
  expect(view.container.textContent).toContain('缺省只看不动')
  fireEvent.click(view.getByRole('button', { name: '许它动手：Bank' }))
  expect(changes()).toEqual([{ change: 'let-in', key: 'bank', name: 'Bank' }])
  expect(view.container.textContent).toContain('你许它动手了')
  fireEvent.click(view.getByRole('button', { name: '改回只看：Bank' }))
  expect(changes()).toEqual([])
})

it('tells what was denied for good on a card, and leads to where it is taken back', async () => {
  const { view, shell } = await drawn()
  expect(view.container.textContent).toContain('Diary、Surf 里的 https://a.example')
  fireEvent.click(view.getByRole('button', { name: '去撤回始终禁止' }))
  expect(shell.navigated).toEqual(['assets'])
})

it.each<[string, Answer, string]>([
  [
    'of another account',
    { outcome: 'conflict', body: { reason: 'another-tenant' } },
    '归另一个账户',
  ],
  ['locked', { outcome: 'conflict', body: { reason: 'locked' } }, '锁着屏'],
  ['away', { outcome: 'basis-unavailable' }, '现在读不出来'],
  ['not reached', new Error('no line'), '现在读不出来'],
  ['refused', { outcome: 'denied' }, '看不了'],
])('says why nothing can be added while the desktop is %s', async (_name, answer, words) => {
  const { view, script } = await drawn(answer)
  expect(view.container.textContent).toContain(words)
  expect(view.queryByRole('button', { name: '加一个应用' })).toBeNull()
  if (answer instanceof Error || answer.outcome === 'denied') return
  script.answer = { outcome: 'succeeded', body: VIEW }
  fireEvent.click(view.getByRole('button', { name: '重试' }))
  await settle()
  expect(view.getByRole('button', { name: '加一个应用' })).toBeTruthy()
})

it('changes nothing while the setting is being written', async () => {
  const { view } = await drawn(undefined, { disabled: true })
  for (const name of ['加一个应用', /^放开：/u])
    expect((view.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
})
