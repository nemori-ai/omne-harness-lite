// @vitest-environment happy-dom
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { goalProtocol } from '@omne-harness/goal-ui/protocol'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { ShellLogin } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { expect, it } from 'vitest'
import { assembly } from '../src/page/assembly.tsx'
import { shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'

const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}
const silent = () =>
  new Proxy({}, { get: (_, name) => (name === 'observe' ? {} : () => new Promise(() => {})) })
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

const ONLY = new Set(['session-ui', 'goal-ui'])
const modules = (): readonly Plugin.Object[] =>
  assembly.modules.filter(module => ONLY.has(module.name ?? ''))

/** The modules of the desktop as it ships, over a server that serves sessions and, for as long as a test says, goals. */
async function mounted() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(createShellState(login)))
  await serveProtocol(root, sessionProtocol, silent())
  for (const module of modules()) await root.plugin(module)
  const beside = (): readonly string[] => {
    const read = list(root.dynamis.registry(), 'session.side', null, [])
    if (read.kind !== 'read') throw new Error(read.kind)
    return read.items.map(({ entry }) => entry.id)
  }
  return { root, beside }
}

it('the goal tab is beside a session while the server serves goals, and gone by itself once it does not: the assembly is the same', async () => {
  const { root, beside } = await mounted()
  const without = beside()
  expect(without).not.toContain('goal')
  const serving = await serveProtocol(root, goalProtocol, silent())
  await settled()
  expect(beside()).toContain('goal')
  await serving.dispose()
  await settled()
  expect(beside()).toEqual(without)
})
