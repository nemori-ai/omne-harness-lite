// @vitest-environment happy-dom
import { Context } from '@deepseek-ai/cordis'
import { serverPointsContract } from '@omne-harness/client-assembly'
import { deployment, render, tree } from '@omne-harness/dynamis'
import { mediaProtocol } from '@omne-harness/media-protocol'
import { partsOn, type ShellLogin } from '@omne-harness/shell-contract'
import { servePoint, serveProtocol } from '@omne-harness/shell-contract/testing'
import { expect, it, vi } from 'vitest'
import { assembly } from '../src/page/assembly.tsx'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'
import { quietConnection } from './support/shell-setup.tsx'

const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}

// A client that never answers: every module loads, which is all the tree needs.
const silent = () =>
  new Proxy({}, { get: (_, name) => (name === 'observe' ? {} : () => new Promise(() => {})) })

const settle = async (): Promise<void> => {
  for (let round = 0; round < 5; round += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function clientRoot(protocols = assembly.protocols) {
  const root = new Context()
  const state = createShellState(login)
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(state))
  root.reflect.provide('connection', quietConnection)
  await servePoint(root, serverPointsContract, {
    keys: () => undefined,
    subscribe: () => () => undefined,
  })
  for (const protocol of protocols) await serveProtocol(root, protocol, silent())
  for (const module of assembly.modules) await root.plugin(module)
  await settle()
  return { root, state }
}

async function clientRegistry() {
  return (await clientRoot()).root.dynamis.registry()
}

const clientTree = async () => tree(await clientRegistry(), deployment)

it('桌面装配的整棵客户端树：六个外壳位置与各界面拓展点都声明了，问题一栏是空的（FE-I39）', async () => {
  const client = await clientTree()
  expect(client.problems).toEqual([])
  await expect(`${render(client.root)}\n`).toMatchFileSnapshot('./client-tree.txt')
})

it('每个点由一个宿主声明，点的名字以宿主开头', async () => {
  const client = await clientTree()
  const points: string[] = []
  const walk = (node: (typeof client)['root']): void => {
    if (node.kind === 'point') points.push(node.label)
    node.children.forEach(walk)
  }
  walk(client.root)
  expect(points.toSorted()).toEqual([
    'agent.definition-choices',
    'agent.session-loop',
    'assets.category',
    'assets.category-page',
    'assets.control',
    'assets.create-form',
    'assets.general-values',
    'assets.governance',
    'assets.holding',
    'assets.personal-settings',
    'canvas.app-render',
    'canvas.element',
    'canvas.intake',
    'canvas.picker',
    'connection.protocols',
    'connection.server-points',
    'desktop.session-titles',
    'drb.attached',
    'drb.choices',
    'dynamis.points',
    'file-view.viewer',
    'file-view.views',
    'human-intervention.release-detail',
    'human-intervention.session-asks',
    'human-intervention.sessions-waiting',
    'identity.account-preferences',
    'identity.bound-accounts',
    'live.call-face',
    'long-run.standing',
    'media.file-sources',
    'media.picture-intake',
    'model.choices',
    'notification.entry',
    'notification.object-picker',
    'notification.place-items',
    'plugin-ui.asleep',
    'plugin-ui.wear',
    'plugin.guest-forms',
    'plugin.handed',
    'plugin.ports',
    'session.agent-side',
    'session.block-reads-source',
    'session.block-render',
    'session.call-detail',
    'session.composer',
    'session.composer-attachments',
    'session.composer-intake',
    'session.created',
    'session.dock',
    'session.doing',
    'session.mention-open',
    'session.model-choice',
    'session.new-choices',
    'session.opening',
    'session.picker',
    'session.pointing',
    'session.preview',
    'session.resources',
    'session.run-failure',
    'session.runs-ended',
    'session.save-hearing',
    'session.side',
    'session.side-opener',
    'session.status',
    'session.tool-call',
    'session.verbs',
    'shell.actions',
    'shell.back',
    'shell.float',
    'shell.gate',
    'shell.icon',
    'shell.keymap',
    'shell.layout',
    'shell.pages',
    'shell.parts',
    'shell.piece',
    'shell.say',
    'shell.say-phrase',
    'shell.sidebar',
    'shell.tokens',
    'slash-command.composer',
    'tool.call-media',
    'usage.presentation',
    'usage.widget',
    'workspace.changed-files',
    'workspace.choices',
    'workspace.convention-view',
    'workspace.copies-here',
    'workspace.file-opener',
  ])
})

it('第十三处：媒体的协议挂着时说话位那一项认得图；没挂着时媒体不加载，那一项不认得图', async () => {
  const TENANT = 'tenant-x'
  const picturesOn = async (protocols: typeof assembly.protocols) => {
    const { root, state } = await clientRoot(protocols)
    state.scope.set(TENANT)
    const [item] = root.shell.items('say')
    return item?.pictures?.(TENANT)
  }
  expect(await picturesOn(assembly.protocols)).toBe(true)
  const withoutMedia = assembly.protocols.filter(protocol => protocol.name !== mediaProtocol.name)
  expect(withoutMedia).toHaveLength(assembly.protocols.length - 1)
  expect(await picturesOn(withoutMedia)).toBe(false)
})

it('往没有声明的点上放东西：它不生效，树的问题一栏写出这个点', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(createShellState(login)))
  await root.plugin({
    name: 'forgetful',
    inject: ['shell'],
    apply: ctx =>
      ctx.shell.contribute('attached', {
        id: 'x',
        order: 0,
        anchor: 'ghost.point',
        render: () => null,
      }),
  })
  expect(root.shell.items('attached')).toEqual([])
  expect(tree(root.dynamis.registry(), deployment).problems).toEqual([
    { kind: 'stray', point: 'ghost.point', detail: 'forgetful' },
  ])
})

it('树上每出现一个问题，外壳往日志里记一条错误，同一个问题只记一次', async () => {
  const root = new Context()
  const logged = vi.spyOn(root.logger, 'error').mockImplementation(() => undefined)
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(createShellState(login)))
  const stray = (name: string, id: string) =>
    root.plugin({
      name,
      inject: ['shell'],
      apply: ctx =>
        ctx.shell.contribute('attached', {
          id,
          order: 0,
          anchor: 'ghost.point',
          render: () => null,
        }),
    })
  await stray('forgetful', 'x')
  await stray('other', 'y')
  const problems = logged.mock.calls.map(([text]) => text).filter(text => text.includes('ghost'))
  expect(problems).toEqual(['shell: the point ghost.point has a problem (stray): forgetful'])
})

it('桌面装配出的全部部位钉住：每个名字只有一种声明，上一级都声明了（FE-I41）', async () => {
  const registry = await clientRegistry()
  const read = partsOn(registry)
  if (read.kind !== 'read') throw new Error(`the parts cannot be read: ${read.reason}`)
  expect(read.conflicts).toEqual([])
  const names = new Set(read.parts.map(part => part.name))
  const orphans = read.parts.filter(part => part.within !== null && !names.has(part.within))
  expect(orphans.map(part => `${part.name} is inside ${part.within}`)).toEqual([])
  const lines = read.parts.map(part =>
    [
      part.name,
      part.label,
      part.summary,
      part.within ?? '–',
      part.depths.join(' ') + (part.closed === null ? '' : ` (others closed: ${part.closed.why})`),
      part.when ?? '一直在',
      part.by.join(' '),
    ].join(' | '),
  )
  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./client-parts.txt')
})
