// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { longRunProtocol } from '@omne-harness/long-run-protocol'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { definePoint, needPoint, serviceKey } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  createLongRunUiModule,
  LONG_RUN_TAB,
  longRunStandingKey,
  type LongRunStanding,
} from '../src/cordis.ts'
import { fakeClient, LINE, read, SCOPE, SESSION, turns } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { startShell } from './fixtures/reference-shell.ts'

const ofSession = (name: string) =>
  definePoint<{ readonly session: string }>({
    title: 'test',
    name,
    subject: { encode: value => value.session, decode: text => ({ session: text }) },
  })
const side = ofSession('session.side')
const verbs = ofSession('session.verbs')
const choices = definePoint<Readonly<Record<string, never>>>({
  title: 'test',
  name: 'session.new-choices',
  subject: { encode: () => '', decode: () => ({}) },
})
type Created = (scope: string, session: string) => void
const createdKey = serviceKey<{ subscribe: (listener: Created) => () => void }>('test.created')
const asksKey = serviceKey<{ draw: (scope: string, session: string) => ReactNode }>('test.asks')
const openerKey = serviceKey<{ open: (session: string, side: string) => void }>('test.opener')

/** The session module is not on this tree: the case stands in for its points and its services. */
async function started(line: Parameters<typeof fakeClient>[0] = null) {
  const { root, shell } = await startShell()
  for (const point of [side, verbs, choices]) point.declare(shell)
  const created = new Set<Created>()
  const opened: [string, string][] = []
  let standing: LongRunStanding | undefined
  await root.plugin(
    defineUiModule({
      name: 'session-stand-in',
      needs: { standing: needPoint(longRunStandingKey, { optional: true }) },
      apply(_shell, given, provide) {
        provide(createdKey, {
          subscribe(listener) {
            created.add(listener)
            return () => void created.delete(listener)
          },
        })
        provide(asksKey, {
          draw: (scope, session) => <p>{`卡 ${String(scope === SCOPE)} ${session}`}</p>,
        })
        provide(openerKey, { open: (session, tab) => void opened.push([session, tab]) })
        const take = () => {
          standing = given.standing.get()
        }
        take()
        return given.standing.subscribe(take)
      },
    }),
  )
  const fake = fakeClient(line)
  const served = await serveProtocol(root, longRunProtocol, fake.client)
  await root.plugin(
    createLongRunUiModule({
      sessionSide: side,
      sessionVerbs: verbs,
      newChoices: choices,
      sessionsCreated: createdKey,
      sideOpener: openerKey,
      asks: asksKey,
    }),
  )
  await turns()
  const item = (anchor: string) => {
    const found = shell.items('attached').find(each => each.anchor === anchor)
    if (found === undefined) throw new Error(`nothing at ${anchor}`)
    return found
  }
  return {
    ...fake,
    shell,
    served,
    opened,
    item,
    standing: () => standing,
    create: (session: string) => {
      for (const listener of created) listener(SCOPE, session)
    },
    drawn: (anchor: string, subject: string) => (
      <>{item(anchor).render({ scope: SCOPE, subject })}</>
    ),
  }
}
const toasts = (shell: Awaited<ReturnType<typeof started>>['shell']) =>
  vi.spyOn(shell, 'toast').mockImplementation(() => undefined)

beforeAll(stubAnimation)
afterEach(cleanup)

it('puts its tab, its menu item and its choice where the assembly said, and takes them away with the protocol', async () => {
  const { shell, served } = await started()
  const at = () =>
    shell
      .items('attached')
      .map(each => [each.anchor, each.id])
      .sort()
  expect(at()).toEqual([
    ['session.new-choices', 'long-run.next'],
    ['session.side', 'long-run'],
    ['session.verbs', 'long-run.open'],
  ])
  await served.dispose()
  await turns()
  expect(at()).toEqual([])
})

it('tells which conversations have the page, once it is known, and nothing of the tabs of others', async () => {
  const { standing, script, streams } = await started(null)
  const told = standing()!
  let changes = 0
  expect(told.isHidden(SCOPE, SESSION, LONG_RUN_TAB)).toBe(true)
  const stop = told.subscribe(SCOPE, SESSION, () => (changes += 1))
  await turns()
  expect(told.isHidden(SCOPE, SESSION, LONG_RUN_TAB)).toBe(true)
  expect(told.isHidden(SCOPE, SESSION, 'files')).toBe(false)
  script.read = read(LINE)
  const before = changes
  streams[0]!.push()
  await turns()
  expect(told.isHidden(SCOPE, SESSION, LONG_RUN_TAB)).toBe(false)
  expect(changes).toBeGreaterThan(before)
  stop()
  expect(streams[0]!.signal.aborted).toBe(true)
})

it('shows the cards of this conversation, drawn by whoever has them, where something waits on the person', async () => {
  const { drawn } = await started(LINE)
  render(drawn('session.side', SESSION))
  await act(turns)
  expect(screen.getByText(`卡 true ${SESSION}`)).toBeDefined()
})

it('opens the next new session as a long run, and only that one', async () => {
  const { drawn, create, calls, script, opened, shell } = await started(null)
  const told = toasts(shell)
  create('a'.repeat(64))
  await turns()
  expect(calls).toEqual([])
  render(drawn('session.new-choices', ''))
  fireEvent.click(screen.getByRole('button', { name: '新会话开不开长程' }))
  fireEvent.click(await screen.findByRole('switch', { name: '下一个新会话开「长程」' }))
  script.open = { outcome: 'succeeded', body: { handoffs: 'locked' } }
  await act(async () => {
    create('b'.repeat(64))
    create('c'.repeat(64))
    await turns()
  })
  const opens = calls.filter(([name]) => name === 'open-line').map(([, body]) => body.session)
  expect(opens).toEqual(['b'.repeat(64)])
  expect(told.mock.calls.map(([toast]) => toast.title)).toEqual(['长程开了，交接次数还有上限'])
  expect(opened).toEqual([])
})

it('in the menu says what comes with it, opens on the second choice, and shows the page; an open one has no item', async () => {
  const { drawn, script, opened, calls, shell } = await started(null)
  toasts(shell)
  const menu = () =>
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>更多</DropdownMenuTrigger>
        <DropdownMenuContent>{drawn('session.verbs', SESSION)}</DropdownMenuContent>
      </DropdownMenu>,
    )
  menu()
  const item = await screen.findByRole('menuitem', { name: '打开长程' })
  fireEvent.keyDown(item, { key: 'ArrowRight' })
  expect(await screen.findByText(/开了不能关/u)).toBeDefined()
  expect(calls.some(([name]) => name === 'open-line')).toBe(false)
  script.read = read(LINE)
  await act(async () => {
    fireEvent.click(await screen.findByRole('menuitem', { name: '给这段对话打开' }))
    await turns()
  })
  expect(calls.filter(([name]) => name === 'open-line')).toHaveLength(1)
  expect(opened).toEqual([[SESSION, LONG_RUN_TAB]])
  cleanup()
  menu()
  await act(turns)
  expect(screen.queryByRole('menuitem', { name: '打开长程' })).toBeNull()
})
