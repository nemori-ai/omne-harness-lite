// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { partsOn } from '@omne-harness/shell-contract'
import { providedOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import { createDrbUiModule, drbChoicesKey } from '../src/cordis.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

beforeAll(stubAnimation)
afterEach(cleanup)

it('the entries give the module factory, its page, its parts and the key of its list of DRBs, and nothing else at run time', async () => {
  const cordis = (await import('@omne-harness/drb-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'DRB_PAGE_ID',
    'DRB_PAGE_ORDER',
    'createDrbUiModule',
    'drbChoicesKey',
    'drbParts',
  ])
  expect(cordis['drbChoicesKey']).toBe('drb.choices')
  const root = (await import('@omne-harness/drb-ui')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DrbPage', 'drbParts'])
})

it('declares its parts whether or not drbs/v1 is served', async () => {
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

it('places one DRB page while drbs/v1 is served, keeps it when withdrawn, and draws nothing without a tenant', async () => {
  const { root, shell } = await startShell()
  const fake = scriptedClient({})
  const served = await serveProtocol(root, drbProtocol, fake.client)
  await root.plugin(createDrbUiModule())
  expect(shell.items('pages')).toMatchObject([
    { id: 'drbs', title: 'DRB', order: 16, icon: 'matter' },
  ])
  expect(shell.adoption('drb-ui')).toMatchObject({
    kind: 'adopted',
    bindings: { drb: { key: 'drbs/v1' } },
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
