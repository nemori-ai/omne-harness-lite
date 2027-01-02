// @module-tag slow
// 在持的资产堆多了，清单、单项、调用、再发布与重启照常（#3001）。走真实的发行树，等待的间隔照发行的。
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@omne-harness/json-text'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { gateInForce } from '../../support/gate-in-force.ts'
import {
  cliOk,
  files,
  plan,
  plannedModel,
  tools,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { pollUntil } from '../../support/poll.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { testPeer } from '../mcp/peer.ts'

const text = (value: string): JsonValue => ({ kind: 'string', value })
const list = (items: JsonValue[]): JsonValue => ({ kind: 'array', items })
const object = (fields: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(fields).map(([key, value]) => ({ key, value })),
})
const SHIPPED_DELAYS = [1000, 1000, 1000, 2000, 2000, 5000, 5000, 10_000, 30_000]
const endpoint = (name: string, gates: readonly (readonly [string, string])[] = []) =>
  object({
    name: text(name),
    transport: text('streamable-http'),
    auth: text('none'),
    gates: list([
      ...gates.map(([id, action]) =>
        object({ id: text(id), title: text(id), actions: list([text(action)]) }),
      ),
      object({ id: text('invoke') }),
    ]),
  })

let operations = 0
function tenantIn(tree: ReleaseTree) {
  const { assets } = tree.clients
  const tenant = tenantOf(savedTenant(tree.home))
  const operation = () => `op-${String((operations += 1))}`
  const owner = (category: string, name: string) => ({ kind: 'asset', category, name }) as const
  const described = (category: string, name: string, item: string) =>
    assets['describe-setting']({ tenant, owner: owner(category, name), item })
  return {
    described,
    async put(category: string, name: string, body: JsonValue) {
      const asked = { tenant, operation: operation(), category, name, body: body as never }
      const made = await pollUntil(
        `${name} to be made`,
        () => assets['create-asset'](asked),
        ({ outcome }) => outcome !== 'basis-unavailable',
      )
      if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
      return made.body.note
    },
    async set(category: string, name: string, item: string, value: unknown) {
      const at = await described(category, name, item)
      if (at.outcome !== 'succeeded') throw new Error(`${name} ${item}: ${at.outcome}`)
      const set = await assets['set-setting']({
        tenant,
        owner: owner(category, name),
        item,
        operation: operation(),
        expectedRevision: at.body.item.revision,
        value: value as never,
      })
      expect(set.outcome, `${name} ${item}`).toBe('succeeded')
    },
    gateOf: (name: string, gate = 'invoke') =>
      pollUntil(
        `the gate ${gate} of ${name}`,
        () => described('mcp', name, gate),
        answer => gateInForce(answer) !== undefined,
      ),
    /** Every row of the list of settings, page by page. */
    async listed() {
      const rows: string[] = []
      let after: string | null = null
      do {
        const page: Awaited<ReturnType<(typeof assets)['list-settings']>> = await assets[
          'list-settings'
        ]({ tenant, scope: { kind: 'asset' }, after, limit: 100 })
        if (page.outcome !== 'succeeded') throw new Error(`the list answered ${page.outcome}`)
        expect(page.body.completeness).toBe('complete')
        for (const { owner: of, item } of page.body.items)
          rows.push(of.kind === 'asset' ? `${of.category}/${of.name}/${item}` : 'independent')
        after = page.body.next
      } while (after !== null)
      expect(new Set(rows).size).toBe(rows.length)
      return rows
    },
  }
}

/** Sessions of the general agent in one directory that stays over restarts; `earlier` is the first one made. */
function sessionsIn() {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'many-held-')))
  writeFileSync(join(project, 'a.txt'), 'words of a')
  let place: readonly string[] | undefined
  const made: string[] = []
  const on = (tree: ReleaseTree, session: string) => {
    const ends = (entries: Awaited<ReturnType<typeof historyOf>>) =>
      entries.filter(({ kind }) => kind === 'run.terminal').length
    /** What the calls of one more run answered. */
    async function send(...calls: readonly PlannedCall[]) {
      const before = await historyOf(tree, session)
      await cliOk(tree, ['send-input', '--session', session, '--text', plan(calls)])
      const after = await pollUntil(
        'the run to end',
        () => historyOf(tree, session),
        entries => ends(entries) > ends(before),
      )
      return toolResults(after).slice(toolResults(before).length).join('\n')
    }
    return {
      reads: () => send(files('read', { path: 'a.txt' })),
      looks: (name: string) =>
        send(tools('execute', { name: `mcp__${name}`, command: 'look', arguments: { text: 'x' } })),
    }
  }
  return {
    earlier: (tree: ReleaseTree) => on(tree, made[0]!),
    async fresh(tree: ReleaseTree) {
      if (place === undefined) {
        const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
        place = ['--workspace', String(workspace), '--instance', String(instance)]
      }
      const created = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        ...place,
      ])
      made.push(String(created.body['session']))
      return on(tree, made.at(-1)!)
    },
  }
}

type Tenant = ReturnType<typeof tenantIn>
type Runs = Readonly<{
  names: readonly string[]
  gates?: readonly (readonly [string, string])[]
  /** How many of them there are leases and items for. */
  fits: number
  /** What is looked at of the tenant once the one that answers is in use, in both lives of the process. */
  seen: (mine: Tenant) => Promise<void>
}>

/** Endpoints made one after another, the first of them in use; then everything again in a second life of the process. */
async function endpointsOverRestart({ names, gates = [], fits, seen }: Runs) {
  const peer = await testPeer([{ name: 'look', description: 'Looks.', answer: 'echo' }])
  const sessions = sessionsIn()
  const answering = names[0]!
  const uses = async (tree: ReleaseTree) => {
    const mine = tenantIn(tree)
    await mine.gateOf(answering)
    for (const session of [await sessions.fresh(tree), sessions.earlier(tree)]) {
      expect(await session.reads()).toContain('words of a')
      expect(await session.looks(answering)).toContain('answered x')
    }
    await seen(mine)
  }
  const first = async (tree: ReleaseTree) => {
    const mine = tenantIn(tree)
    for (const [at, name] of names.entries()) {
      const note = await mine.put('mcp', name, endpoint(name, gates))
      if (at >= fits) expect(note).toContain('停用或移除一份（MCP）腾出位置')
      else expect(note).toBeUndefined()
    }
    await mine.gateOf(answering)
    const target = { kind: 'ordinary', value: text(peer.target) }
    await mine.set('mcp', answering, 'target', target)
    await mine.set('mcp', answering, 'invoke', { kind: 'permission', pick: 'auto' })
    await uses(tree)
  }
  try {
    const exits = await onReleaseTreeRuns(
      {
        script: plannedModel,
        permission: 'bypass-permissions',
        reconciliationDelaysMs: SHIPPED_DELAYS,
      },
      [first, uses],
    )
    expect(exits).toEqual([0, 0])
  } finally {
    await peer.close()
  }
}

const numbered = (count: number) =>
  Array.from({ length: count }, (_, at) => `e${String(at).padStart(3, '0')}`)

it(
  'endpoints with more gates than one reading had room for keep every gate in force, are all on the list, and the tenant opens again after a restart',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const names = numbered(42)
    await endpointsOverRestart({
      names,
      fits: names.length,
      async seen(mine) {
        for (const name of names) await mine.gateOf(name)
        const rows = await mine.listed()
        expect(rows.filter(row => /^mcp\/.*\/invoke$/u.test(row))).toHaveLength(names.length)
      },
    })
  },
)

it(
  'endpoints declaring more than the scope has items for: as many as fit are in force, the last ones are not, and nothing else of the tenant suffers, over a restart too',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const names = numbered(80)
    await endpointsOverRestart({
      names,
      fits: 76,
      gates: [
        ['reads', 'a'],
        ['writes', 'b'],
        ['drops', 'c'],
      ],
      async seen(mine) {
        for (const name of names.slice(0, 76)) await mine.gateOf(name)
        for (const name of names.slice(76)) {
          const described = await mine.described('mcp', name, 'invoke')
          if (described.outcome !== 'succeeded') throw new Error(described.outcome)
          expect(gateInForce(described)).toBeUndefined()
          expect(described.body.item.declaration.purpose).toContain('已有的 76 份')
        }
      },
    })
  },
)
