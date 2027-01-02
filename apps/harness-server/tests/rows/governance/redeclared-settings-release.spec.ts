// @module-tag slow
// 改一份资产再发布，人设过的值去哪了（#2960）：还对得上的接着用，对不上的只坏它自己那几行。走真实的发行树与真实的发布命令。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonValue } from '@omne-harness/json-text'
import { refusedCommit } from '@omne-harness/sql-contract/testing'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { testPeer } from '../mcp/peer.ts'
import { tenantOf as personOf } from '../loop-extension/support.ts'
import { inWorkspace } from '../../self-extension/support.ts'
import { busyStorage } from '../../support/busy-storage.ts'
import { extensions, tools } from '../../support/planned-model.ts'
import { pollUntil } from '../../support/poll.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

const text = (value: string): JsonValue => ({ kind: 'string', value })
const object = (fields: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(fields).map(([key, value]) => ({ key, value })),
})
const ORDERS = {
  name: 'orders',
  summary: 'Read the orders from a host. Returns what it answers.',
  parameters: { type: 'object', properties: { from: { type: 'string' } }, required: ['from'] },
  run: { program: 'python3', script: 'orders.py' },
  effect: 'read',
}
const FIRST = 'api.example:443'
const SECOND = 'other.example:443'
const OPEN = { kind: 'set', value: { kind: 'boolean', value: true } }

const endpointBody = (title: string) =>
  object({
    name: text('desk'),
    transport: text('streamable-http'),
    auth: text('none'),
    gates: { kind: 'array', items: [object({ id: text('invoke'), title: text(title) })] },
  })
const searchBody = (address: string, options: Readonly<Record<string, JsonValue>> = {}) =>
  object({
    engine: text('jina'),
    protocolVersion: { kind: 'number', lexeme: '1' },
    target: text(address),
    options: object(options),
    credentials: {
      kind: 'array',
      items: [
        object({ item: text('apiKey'), header: text('authorization'), scheme: text('bearer') }),
      ],
    },
  })

type ListAnswer = Awaited<ReturnType<ReleaseTree['clients']['assets']['list-settings']>>
type Row = Extract<ListAnswer, { outcome: 'succeeded' }>['body']['items'][number]

function settingsOf({ clients: { assets }, home }: ReleaseTree) {
  const tenant = tenantOf(savedTenant(home))
  let operation = 0
  const next = (what: string) => `${what}-${String((operation += 1))}`
  const asset = (category: string, name: string) => ({ kind: 'asset', category, name }) as const
  const described = async (category: string, name: string, item: string) => {
    const answer = await assets['describe-setting']({ tenant, owner: asset(category, name), item })
    if (answer.outcome !== 'succeeded') throw new Error(`${name} ${item}: ${answer.outcome}`)
    return answer.body.item
  }
  const at = async (category: string, name: string, item: string) => ({
    tenant,
    owner: asset(category, name),
    item,
    operation: next('write'),
    expectedRevision: (await described(category, name, item)).revision,
  })
  return {
    described,
    async listed(
      scope: Parameters<(typeof assets)['list-settings']>[0]['scope'] = { kind: 'asset' },
    ) {
      const rows: Row[] = []
      let after: string | null = null
      do {
        const answer: ListAnswer = await assets['list-settings']({
          tenant,
          scope,
          after,
          limit: 100,
        })
        if (answer.outcome !== 'succeeded') throw new Error(`the list answered ${answer.outcome}`)
        expect(answer.body.completeness).toBe('complete')
        rows.push(...answer.body.items)
        after = answer.body.next
      } while (after !== null)
      return rows
    },
    async set(category: string, name: string, item: string, value: JsonValue) {
      const target = await at(category, name, item)
      return assets['set-setting']({ ...target, value: { kind: 'ordinary', value } })
    },
    async pick(category: string, name: string, item: string, pick: string) {
      const target = await at(category, name, item)
      return assets['set-setting']({ ...target, value: { kind: 'permission', pick } })
    },
    async clear(category: string, name: string, item: string) {
      return assets['clear-setting'](await at(category, name, item))
    },
    /** What was set is carried over in the background as well: a clear of the revision before that is a conflict, and is asked again of the one after it. */
    async clearWhileCarried(category: string, name: string, item: string) {
      for (;;) {
        const asked = await at(category, name, item)
        const answer = await assets['clear-setting'](asked)
        if (answer.outcome !== 'conflict') return answer
        expect((await described(category, name, item)).revision).not.toBe(asked.expectedRevision)
      }
    },
    async create(category: string, name: string, body: JsonValue) {
      const made = await assets['create-asset']({
        tenant,
        operation: next('create'),
        category,
        name,
        body,
      })
      if (made.outcome !== 'succeeded') throw new Error(`${name}: ${JSON.stringify(made)}`)
      return made.body.holding
    },
    async disable(holding: string) {
      const changed = await assets['set-asset-enabled']({
        tenant,
        operation: next('disable'),
        holding,
        enabled: false,
      })
      expect(changed.outcome).toBe('succeeded')
    },
  }
}

const settles = <T>(what: string, read: () => Promise<T>, good: (value: T) => boolean) =>
  pollUntil(what, read, good)

it(
  'a republished asset keeps what a person set of it, whatever its category and whether it is enabled; while that cannot be carried over, its own rows alone say so and everything else is listed and used',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const storage = busyStorage()
    await inWorkspace(
      async (ask, tree, project) => {
        const settings = settingsOf(tree)
        const script = 'print("ok")\n'
        const declarationOf = (connects: readonly string[]) =>
          JSON.stringify({ ...ORDERS, connects })
        mkdirSync(join(project, 'work/orders'), { recursive: true })
        writeFileSync(join(project, 'work/orders/tool.json'), declarationOf([FIRST]))
        writeFileSync(join(project, 'work/orders/orders.py'), script)
        const drafted = { category: 'tool', name: 'orders', dir: 'work/orders', brings: 'data' }
        expect(await ask([extensions('publish', { id: 'op-1', ...drafted })])).toContain('done')
        // 人在它上面放行过之后，agent 再发布每次都要问人（#2995）；这里由人自己再发布。
        const person = await personOf(tree)
        const publish = (connects: readonly string[]) =>
          person.hold('tool', 'orders', {
            'tool.json': declarationOf(connects),
            'orders.py': script,
          })
        const orders = () =>
          settings.listed({ kind: 'asset', asset: { category: 'tool', name: 'orders' } })
        const ownOf = async (category: string, name: string, item: string) =>
          settings.described(category, name, item)
        const isSet = (view: Awaited<ReturnType<typeof ownOf>>) =>
          view.kind === 'ordinary' && view.own.kind === 'set' && view.effective.value.kind === 'set'

        // 脚本工具：加一个去处再发布，人允许过的那个还开着。
        const [only] = await orders()
        await settings.set('tool', 'orders', only!.item, { kind: 'boolean', value: true })
        await publish([FIRST, SECOND])
        await settings.listed()
        const carried = await settles('the switch of orders', orders, rows =>
          rows.some(row => row.item === only!.item && isSet(row)),
        )
        expect(carried).toHaveLength(2)
        expect(carried.find(row => row.item === only!.item)).toMatchObject({ own: OPEN })
        expect(carried.find(row => row.item !== only!.item)).toMatchObject({
          own: { kind: 'unset' },
        })

        // 自己的搜索配置：别的项换了缺省，填过的地址还在；地址这一项自己换了缺省，就是另一项，回到新的缺省。
        const given = 'https://given.example/'
        const address = () => ownOf('web-search', 'mine', 'target')
        await settings.create('web-search', 'mine', searchBody(given))
        await settings.set('web-search', 'mine', 'target', text('https://set.example/'))
        const excerpt = { excerptChars: { kind: 'number', lexeme: '900' } } as const
        await settings.create('web-search', 'mine', searchBody(given, excerpt))
        await settings.listed()
        await settles('the address of mine', address, isSet)
        const other = 'https://other.example/'
        await settings.create('web-search', 'mine', searchBody(other, excerpt))
        await settings.listed()
        expect(
          await settles(
            'the address of mine given up',
            address,
            view => !('unsettled' in view) && view.kind === 'ordinary' && view.own.kind === 'unset',
          ),
        ).toMatchObject({ effective: { value: { kind: 'set', value: text(other) } } })
        await settings.set('web-search', 'mine', 'target', text('https://set.example/'))

        // 接入点：只改关口的标题，权限项仍有声明；禁用着再发布，设过的超时还在。
        const desk = await settings.create('mcp', 'desk', endpointBody('看桌面'))
        const declared = () => ownOf('mcp', 'desk', 'invoke')
        const inForce = (view: Awaited<ReturnType<typeof declared>>) =>
          view.kind === 'permission' && view.undeclared !== true && view.effective.kind === 'value'
        await settles('the gate of desk', declared, inForce)
        await settings.set('mcp', 'desk', 'connect-timeout', { kind: 'number', lexeme: '5000' })
        await settings.create('mcp', 'desk', endpointBody('动桌面'))
        await settings.listed()
        await settles('the reworded gate of desk', declared, inForce)
        await settles('the limit of desk', () => ownOf('mcp', 'desk', 'connect-timeout'), isSet)
        await settings.disable(desk)
        await settings.create('mcp', 'desk', endpointBody('看一眼桌面'))
        await settings.listed()
        await settles(
          'the limit while disabled',
          () => ownOf('mcp', 'desk', 'connect-timeout'),
          isSet,
        )

        // 接不过去的时候：只有它自己那几行这样说，别的照旧列出、照旧写；它不许设，仍许清。
        storage.starts({
          commit: (request, next) =>
            request.identity.operation === 'harness.held-settings-plan'
              ? Promise.resolve(refusedCommit(request, 'queue_full'))
              : next(),
        })
        await publish([FIRST, SECOND, 'third.example:443'])
        const all = await settings.listed()
        const stale = all.filter(row => 'unsettled' in row && row.unsettled !== undefined)
        expect(stale.map(({ owner }) => owner)).toEqual(
          Array.from({ length: 3 }, () => ({ kind: 'asset', category: 'tool', name: 'orders' })),
        )
        expect(stale.find(row => row.item === only!.item)).toMatchObject({
          own: OPEN,
          effective: { value: { kind: 'unset' }, source: null },
          unsettled: {
            reason: expect.stringContaining(`（${only!.declaration.title}）`),
            now: expect.any(String),
          },
        })
        expect(
          all.find(
            ({ owner, item }) =>
              item === 'target' && owner.kind === 'asset' && owner.name === 'mine',
          ),
        ).toMatchObject({
          own: { kind: 'set', value: text('https://set.example/') },
        })
        expect(
          await settings.set('tool', 'orders', only!.item, { kind: 'boolean', value: false }),
        ).toMatchObject({ outcome: 'conflict' })
        expect(await settings.clear('tool', 'orders', only!.item)).toMatchObject({
          outcome: 'basis-unavailable',
        })
        storage.ends()
        expect(await settings.clearWhileCarried('tool', 'orders', only!.item)).toMatchObject({
          outcome: 'succeeded',
        })
        for (const row of await orders())
          expect(row).toMatchObject({ kind: 'ordinary', own: { kind: 'unset' } })
      },
      { plugins: storage.plugins },
    )
  },
)

it(
  'a gate whose prohibition could not be carried over is cleared once the store is back, and goes to its default; until then the endpoint is not there to call and no card is shown',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const storage = busyStorage()
    const peer = await testPeer([{ name: 'look', description: 'Looks.', answer: 'echo' }])
    const bodyOf = (...more: string[]) =>
      object({
        name: text('desk'),
        transport: text('streamable-http'),
        auth: text('none'),
        gates: {
          kind: 'array',
          items: [
            ...more.map(id =>
              object({
                id: text(id),
                title: text(id),
                actions: { kind: 'array', items: [text(id)] },
              }),
            ),
            object({ id: text('invoke') }),
          ],
        },
      })
    try {
      await inWorkspace(
        async (ask, tree, _project, session) => {
          const settings = settingsOf(tree)
          const gate = () => settings.described('mcp', 'desk', 'invoke')
          type View = Awaited<ReturnType<typeof gate>>
          const isInForce = (view: View) =>
            view.kind === 'permission' &&
            view.undeclared !== true &&
            view.effective.kind !== 'empty-bound'
          const look = () =>
            ask([
              tools('execute', {
                name: 'mcp__desk',
                command: 'look',
                arguments: { text: 'x' },
              }),
            ])
          await settings.create('mcp', 'desk', bodyOf())
          await settles('the gate of desk', gate, isInForce)
          await settings.set('mcp', 'desk', 'target', text(peer.target))
          expect(await look()).toContain('answered x')
          expect(await settings.pick('mcp', 'desk', 'invoke', 'deny')).toMatchObject({
            outcome: 'succeeded',
          })
          storage.starts({
            commit: (request, next) =>
              request.identity.operation === 'harness.held-settings-plan'
                ? Promise.resolve(refusedCommit(request, 'queue_full'))
                : next(),
          })
          await settings.create('mcp', 'desk', bodyOf('read'))
          await settles('the prohibition left behind', gate, view => 'unsettled' in view)
          expect(await look()).toContain('there is no tool named "mcp__desk"')
          expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
          storage.ends()
          expect(await settings.clearWhileCarried('mcp', 'desk', 'invoke')).toMatchObject({
            outcome: 'succeeded',
          })
          expect(await settles('the gate at its default', gate, isInForce)).toMatchObject({
            own: null,
            effective: { kind: 'value', value: 'ask', source: 'default' },
          })
          expect(await settings.described('mcp', 'desk', 'target')).toMatchObject({
            own: { kind: 'set', value: text(peer.target) },
          })
          expect(await look()).toContain('answered x')
        },
        { plugins: storage.plugins },
      )
    } finally {
      await peer.close()
    }
  },
)

it(
  'a tenant that holds more than one read of the settings takes keeps what a person allowed of a republished endpoint',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    await inWorkspace(async (_ask, tree) => {
      const settings = settingsOf(tree)
      await settings.create('mcp', 'desk', endpointBody('看桌面'))
      const gate = () => settings.described('mcp', 'desk', 'invoke')
      type View = Awaited<ReturnType<typeof gate>>
      const isInForce = (view: View) =>
        view.kind === 'permission' && view.undeclared !== true && view.effective.kind === 'value'
      await pollUntil('the gate of desk', gate, isInForce)
      expect(await settings.pick('mcp', 'desk', 'invoke', 'auto')).toMatchObject({
        outcome: 'succeeded',
      })
      const given = 'https://given.example/'
      for (let at = 0; at < 80; at += 1)
        await settings.create('web-search', `many-${String(at)}`, searchBody(given))
      await settings.create('mcp', 'desk', endpointBody('动桌面'))
      const after = await pollUntil(
        'the reworded gate among many',
        gate,
        // Its one revision more is the move: the row is worded by the template whatever the body says.
        view => isInForce(view) && view.revision === '2',
      )
      expect(after).toMatchObject({
        own: 'auto',
        effective: { kind: 'value', value: 'auto', source: 'tenant' },
      })
    })
  },
)
