// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { partsOn } from '@omne-harness/shell-contract'
import { providedOn, serveProtocol } from '@omne-harness/shell-contract/testing'
import {
  agentDefinitionChoicesKey,
  createAgentUiModule,
  sessionLoopViewKey,
} from '../src/cordis.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { OFFICIAL } from './fixtures/graphs.ts'
import { startShell } from './fixtures/reference-shell.ts'
import { treeOf } from './fixtures/tree.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const idle = {
  outcome: 'succeeded',
  body: {
    kind: 'idle',
    next: { pin: { kind: 'named', name: 'default', version: '3' }, graph: treeOf(OFFICIAL) },
  },
}
const client = {
  'read-session-loop': async () => idle,
  observe: {
    'observe-session-loop': () =>
      (async function* () {
        yield { kind: 'changed' }
        await new Promise(() => undefined)
      })(),
  },
}
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })

beforeAll(stubAnimation)
afterEach(cleanup)

it('the cordis entry gives the module, the keys of the drawing and of the list it offers, and its parts', async () => {
  const cordis = (await import('../src/cordis.ts')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'agentDefinitionChoicesKey',
    'agentParts',
    'createAgentUiModule',
    'sessionLoopViewKey',
  ])
  expect(sessionLoopViewKey).toBe('agent.session-loop')
  expect(agentDefinitionChoicesKey).toBe('agent.definition-choices')
})

it('offers the drawing of a session loop while agent/v1 is on the tree, places nothing, and takes it back when the protocol goes', async () => {
  const { root, shell } = await startShell()
  const served = await serveProtocol(root, agentProtocol, client)
  await root.plugin(createAgentUiModule())
  expect(shell.adoption('agent-ui')).toMatchObject({
    kind: 'adopted',
    bindings: { agent: { key: 'agent/v1' } },
  })
  expect(providedOn(shell, sessionLoopViewKey)).toBeDefined()
  expect(providedOn(shell, agentDefinitionChoicesKey)).toBeDefined()
  expect(providedOn(shell, agentDefinitionChoicesKey)).toBeDefined()
  for (const slot of ['gate', 'pages', 'sidebar', 'attached'] as const)
    expect(shell.items(slot)).toEqual([])
  const read = partsOn(shell.registry())
  expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
    ['agent.session-loop', 'session.side'],
  ])
  await served.dispose()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(providedOn(shell, sessionLoopViewKey)).toBeUndefined()
  expect(providedOn(shell, agentDefinitionChoicesKey)).toBeUndefined()
})

it('draws nothing for a tenant it cannot read, as the other modules of the side area do', async () => {
  const { root, shell } = await startShell()
  await serveProtocol(root, agentProtocol, client)
  await root.plugin(createAgentUiModule())
  const view = providedOn(shell, sessionLoopViewKey)!
  expect(view.draw({ tenant: 'not a tenant', session: 'session-1', ended: false })).toBeNull()
})

it('offers nothing without agent/v1', async () => {
  const { root, shell } = await startShell()
  await root.plugin(createAgentUiModule())
  expect(providedOn(shell, sessionLoopViewKey)).toBeUndefined()
})

it('draws the official loop of a session at rest: 等你说话 at taking the input, and nothing to edit on it (C410)', async () => {
  const { root, shell } = await startShell()
  await serveProtocol(root, agentProtocol, client)
  await root.plugin(createAgentUiModule())
  const view = providedOn(shell, sessionLoopViewKey)!
  render(<>{view.draw({ tenant: TENANT, session: 'session-1', ended: false })}</>)
  await settle()
  expect(screen.getByText('官方环')).toBeTruthy()
  const rows = screen.getAllByRole('option')
  expect(rows.map(row => row.dataset['state'])).toEqual([
    'waiting',
    'ahead',
    'ahead',
    'ahead',
    'ahead',
    'ahead',
  ])
  expect(rows[0]!.textContent).toContain('等你说话')
  const region = screen.getByRole('region', { name: '环' })
  expect(
    region.querySelectorAll('input, textarea, select, [contenteditable], [draggable="true"]'),
  ).toHaveLength(0)
  expect(
    [...region.querySelectorAll('button')].every(
      button => button.getAttribute('role') === 'option',
    ),
  ).toBe(true)
})

it('keeps one view of a session for its map and its row, and a view of its own for each other session', async () => {
  const asked: string[] = []
  const counting = {
    ...client,
    'read-session-loop': async ({ session }: { session: string }) => (asked.push(session), idle),
  }
  const { root, shell } = await startShell()
  await serveProtocol(root, agentProtocol, counting)
  await root.plugin(createAgentUiModule())
  const view = providedOn(shell, sessionLoopViewKey)!
  render(
    <>
      {view.draw({ tenant: TENANT, session: 'session-1', ended: false })}
      {view.row({ tenant: TENANT, session: 'session-1' })}
      {view.row({ tenant: TENANT, session: 'session-2' })}
    </>,
  )
  await settle()
  const reads = (session: string) => asked.filter(one => one === session).length
  expect(reads('session-2')).toBeGreaterThan(0)
  expect(reads('session-1')).toBe(reads('session-2'))
})

it('draws one row of a session sent out, and nothing for a tenant it cannot read (C407)', async () => {
  const { root, shell } = await startShell()
  await serveProtocol(root, agentProtocol, client)
  await root.plugin(createAgentUiModule())
  const view = providedOn(shell, sessionLoopViewKey)!
  expect(view.row({ tenant: 'not a tenant', session: 'session-2' })).toBeNull()
  render(<>{view.row({ tenant: TENANT, session: 'session-2' })}</>)
  await settle()
  expect(document.querySelector('.agent-loop-row')?.textContent).toBe('官方环还没开始')
})
