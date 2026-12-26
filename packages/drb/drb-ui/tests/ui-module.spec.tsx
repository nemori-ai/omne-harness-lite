// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { partsOn } from '@omne-harness/shell-contract'
import { providedOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { createDrbUiModule, drbAttachedKey, drbChoicesKey } from '../src/cordis.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'
import { SPRING, TENANT, VIEW } from './fixtures/samples.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

beforeAll(stubAnimation)
afterEach(cleanup)

it('the entries give the module factory, its page, its parts and the key of its list of DRBs, and nothing else at run time', async () => {
  const cordis = (await import('@omne-harness/drb-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'DRB_PAGE_ID',
    'DRB_PAGE_ORDER',
    'createDrbUiModule',
    'drbAttachedKey',
    'drbChoicesKey',
    'drbParts',
    'drbTarget',
  ])
  expect(cordis['drbChoicesKey']).toBe('drb.choices')
  const root = (await import('@omne-harness/drb-ui')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DrbPage', 'drbParts'])
})

it('declares its parts whether or not drbs/v2 is served', async () => {
  const { root, shell } = await startShell()
  await root.plugin(createDrbUiModule())
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.conflicts).toEqual([])
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
    ['drb.hand', 'drb.reading'],
    ['drb.list', 'drb.page'],
    ['drb.list.row', 'drb.list'],
    ['drb.member', 'drb.reading'],
    ['drb.operation', 'drb.member'],
    ['drb.page', 'shell.workspace.page'],
    ['drb.reading', 'drb.page'],
    ['drb.record', 'drb.reading'],
    ['drb.refresh', 'drb.page'],
  ])
})

it('places one DRB page while drbs/v2 is served, keeps it when withdrawn, and draws nothing without a tenant', async () => {
  const { root, shell } = await startShell()
  const fake = scriptedClient({})
  const served = await serveProtocol(root, drbProtocol, fake.client)
  await root.plugin(createDrbUiModule())
  expect(shell.items('pages')).toMatchObject([
    { id: 'drbs', title: 'DRB', order: 16, icon: 'matter' },
  ])
  expect(shell.adoption('drb-ui')).toMatchObject({
    kind: 'adopted',
    bindings: { drb: { key: 'drbs/v2' } },
  })
  const view = render(<>{shell.items('pages')[0]!.render({ scope: undefined })}</>)
  expect(view.container.textContent).toBe('')
  expect(fake.sent).toEqual([])
  expect(providedOn(shell, drbChoicesKey)).toBeDefined()
  await served.dispose()
  await tick()
  expect(shell.adoption('drb-ui')).toMatchObject({ kind: 'unavailable' })
  expect(providedOn(shell, drbChoicesKey)).toBeUndefined()
  expect(shell.items('pages').map(page => page.id)).toEqual(['drbs'])
})

it('a member that misses a condition goes to the place the assembly gave for its kind, on the thing its identity names', async () => {
  const { root, shell } = await startShell()
  const missing = { state: 'missing', condition: 'a grant', next: 'grant it' }
  const members = [{ ...VIEW.members[0], availability: missing }, VIEW.members[1]]
  const fake = scriptedClient({
    list: () => ({ outcome: 'succeeded', body: { drbs: [SPRING] } }),
    show: () => ({ outcome: 'succeeded', body: { ...VIEW, members } }),
  })
  await serveProtocol(root, drbProtocol, fake.client)
  const gone: unknown[] = []
  shell.navigate = (page: string, subject?: string) => void gone.push([page, subject])
  await root.plugin(
    createDrbUiModule({
      places: { workspace: identity => ({ page: 'workspaces', subject: identity }) },
    }),
  )
  const page = render(<>{shell.items('pages')[0]!.render({ scope: TENANT })}</>)
  await act(tick)
  fireEvent.click(page.getByRole('button', { name: /Spring/ }))
  await act(tick)
  expect(page.getAllByRole('button', { name: '去补上' })).toHaveLength(1)
  fireEvent.click(page.getByRole('button', { name: '去补上' }))
  expect(gone).toEqual([['workspaces', '/drafts']])
})

it('what is attached is told by the revision the server has, as it stands on the protocol now', async () => {
  const { root, shell } = await startShell()
  const { client } = scriptedClient({})
  await serveProtocol(root, drbProtocol, client)
  await root.plugin(createDrbUiModule())
  const attached = providedOn(shell, drbAttachedKey)
  expect(attached?.several()).toBe(true)
  const placed = shell.registry().placed.find(each => each.key === 'drbs/v2')!
  const older = { ...placed, item: { ...(placed.item as object), peerRevision: 5 } }
  vi.spyOn(shell, 'registry').mockReturnValue({ ...shell.registry(), placed: [older] })
  expect(attached?.several()).toBe(false)
})
