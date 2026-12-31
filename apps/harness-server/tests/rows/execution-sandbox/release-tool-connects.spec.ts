// @module-tag slow
// 脚本工具写明要连的去处：人在这个工具的设置里点了头，只有它连得上。真的起沙箱，只在 macOS 上跑。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { endedCall, inWorkspace } from '../../self-extension/support.ts'
import { extensions, tools } from '../../support/planned-model.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { openOutside, sandboxGoingOutBy } from './outside.ts'

const ORDERS = {
  name: 'orders',
  summary: 'Read the orders from a host. Returns what it answers.',
  parameters: { type: 'object', properties: { from: { type: 'string' } }, required: ['from'] },
  run: { program: 'python3', script: 'orders.py' },
  effect: 'read',
  connects: ['API.example:443'],
}
const ORDERS_PY = `import json, subprocess, sys
to = json.load(sys.stdin)["from"]
got = subprocess.run(["curl", "-s", "-m", "8", f"http://{to}/"], capture_output=True, text=True)
print(got.stdout)
`
const ordersFrom = (from: string) =>
  tools('execute', { name: 'orders', command: null, arguments: { from } })
const byShell = (to: string) => ({
  tool: 'Shell',
  arguments: {
    command: 'execute',
    intent: 'read the orders',
    params: { script: `curl -s -m 8 http://${to}/` },
  },
})

async function switchesOf(tree: ReleaseTree) {
  const who = await loginAccess(tree)
  const asset = { category: 'tool', name: 'orders' }
  const listed = await faceOf(tree).list({
    ...who,
    scope: { kind: 'asset', asset },
    after: null,
    limit: 100,
  })
  if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
  return { who, items: listed.items }
}

describe(
  'where a tool made here says its script connects',
  { skip: process.platform !== 'darwin' },
  () => {
    let outside: Awaited<ReturnType<typeof openOutside>>
    beforeAll(async () => {
      outside = await openOutside()
    })
    afterAll(() => outside.close())

    it('is a switch of that tool: closed until a person opens it, and open for that tool alone', async () => {
      const options = {
        permission: 'auto_permission',
        rowConfigAt: sandboxGoingOutBy(outside.upstream),
      }
      await inWorkspace(async (ask, tree, project, session) => {
        mkdirSync(join(project, 'work/orders'), { recursive: true })
        writeFileSync(join(project, 'work/orders/tool.json'), JSON.stringify(ORDERS))
        writeFileSync(join(project, 'work/orders/orders.py'), ORDERS_PY)
        const publish = { id: 'op-1', category: 'tool', name: 'orders', dir: 'work/orders' }
        expect(await ask([extensions('publish', { ...publish, brings: 'data' })])).toContain('done')

        const first = endedCall(ask, ordersFrom('api.example:443'))
        const card = await pendingCard(tree, session, 'the first call')
        await answerCard(tree, card, ['--option', 'allow-session'], 'reply-session')
        const said = await first
        expect(said).toContain('sandbox: api.example:443 blocked')

        const { who, items } = await switchesOf(tree)
        expect(items).toMatchObject([
          { kind: 'ordinary', declaration: { title: '连 api.example:443' }, byPerson: true },
        ])
        const [{ owner, item, revision }] = items as [(typeof items)[number]]
        const written = await faceOf(tree).set({
          ...who,
          owner,
          item,
          operation: 'let-orders-connect',
          expectedRevision: revision,
          value: { kind: 'ordinary', value: true },
        })
        expect(written).toMatchObject({ kind: 'written' })

        expect(await endedCall(ask, ordersFrom('api.example:443'))).toContain(
          'hello from api.example',
        )
        expect(await endedCall(ask, ordersFrom('other.example:443'))).toContain(
          'sandbox: other.example:443 blocked',
        )
        expect(await endedCall(ask, byShell('api.example:443'))).toContain(
          'sandbox: api.example:443 blocked',
        )
      }, options)
    }, 300_000)
  },
)
