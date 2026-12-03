// @vitest-environment happy-dom
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { ShellLogin } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { assembly, STANDING_TARGETS } from '../src/page/assembly.tsx'
import { DesktopShell, shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'
import { domainProtocols } from '../src/shared/protocols.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
    animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
  })
})
afterEach(cleanup)

const settle = () =>
  act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })

const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}

const never = () => new Promise<never>(() => {})

// The session list answers one page; everything else waits, which is all the sidebar needs.
const sessionClient = () =>
  new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'observe'
          ? {}
          : name === 'list-sessions'
            ? async () => ({
                outcome: 'succeeded',
                body: { sessions: [], next: null, completeness: 'complete' },
              })
            : never,
    },
  )

const shown: unknown[] = []
const LISTED = [{ id: 'drb_1', definition: { title: '写论文' }, life: { state: 'open' } }]
const drbClient = (drbs: readonly object[]) => ({
  list: async () => ({ outcome: 'succeeded', body: { drbs } }),
  show: (body: { drb: string }) => {
    shown.push(body.drb)
    return never()
  },
})

const ONLY = new Set(['session-ui', 'drb-ui'])
const modules = (): readonly Plugin.Object[] =>
  assembly.modules.filter(module => ONLY.has(module.name ?? ''))

async function mounted(withDrb: boolean, drbs: readonly object[] = LISTED) {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(createShellState(login)))
  await serveProtocol(root, sessionProtocol, sessionClient())
  if (withDrb) await serveProtocol(root, drbProtocol, drbClient(drbs))
  for (const module of modules()) await root.plugin(module)
  const shell = root.get('shell') as unknown as DesktopShell
  const sidebar = shell.items('sidebar').find(item => item.id === 'session-list')!
  render(<>{sidebar.render({ scope: TENANT })}</>)
  await settle()
  return shell
}

describe('the desktop assembly and DRB', () => {
  it('lists the DRB module and its protocol', () => {
    expect(assembly.modules.map(module => module.name)).toContain('drb-ui')
    expect(domainProtocols).toContain(drbProtocol)
  })

  it('with drbs/v2: the DRB page is in the sidebar, it picks sessions from the session interface, and a new session can start at a DRB', async () => {
    const shell = await mounted(true)
    expect(shell.items('pages').find(page => page.id === 'drbs')).toMatchObject({
      title: 'DRB',
      order: 16,
      icon: 'matter',
    })
    expect(shell.adoption('drb-ui')).toMatchObject({
      kind: 'adopted',
      bindings: { sessions: { point: 'session.picker' } },
    })
    const picker = await screen.findByRole('button', { name: '新会话的工作区' })
    fireEvent.pointerDown(picker, { button: 0, ctrlKey: false })
    const options = await screen.findAllByRole('menuitemradio')
    expect(options.map(option => option.textContent)).toEqual(['不选工作区', '写论文'])
  })

  it('a notice that points at a DRB goes to the DRB page, and the page opened on a DRB reads that one', async () => {
    const shell = await mounted(true, [])
    const target = STANDING_TARGETS.drb('drb_9')
    const page = shell.items('pages').find(each => each.id === target.page)!
    expect(page.title).toBe('DRB')
    shown.length = 0
    render(<>{page.render({ scope: TENANT, subject: target.subject })}</>)
    await settle()
    expect(shown).toEqual(['drb_9'])
  })

  it('without drbs/v2: the session interface lists no DRB, and the DRB page says what it lacks', async () => {
    const shell = await mounted(false)
    expect(screen.queryByRole('button', { name: '新会话的工作区' })).toBeNull()
    expect(shell.lacks('pages', 'drbs')).toEqual([{ kind: 'connecting' }])
  })
})
