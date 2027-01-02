// @module-tag slow
// 在持的资产堆多了，清单、单项、调用、再发布与重启照常（#3001）。走真实的发行树，等待的间隔照发行的。
import { expect, it } from 'vitest'
import { gateInForce } from '../../support/gate-in-force.ts'
import { plannedModel } from '../../support/planned-model.ts'
import { onReleaseTreeRuns, type ReleaseTree } from '../../support/release-tree.ts'
import { testPeer } from '../mcp/peer.ts'
import {
  endpoint,
  numbered,
  searchConfiguration,
  sessionsIn,
  SHIPPED_DELAYS,
  tenantIn,
  text,
} from './many-held-world.ts'

const OPTIONS = {
  script: plannedModel,
  permission: 'bypass-permissions',
  reconciliationDelaysMs: SHIPPED_DELAYS,
} as const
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
    const exits = await onReleaseTreeRuns(OPTIONS, [first, uses])
    expect(exits).toEqual([0, 0])
  } finally {
    await peer.close()
  }
}

it(
  'endpoints with more gates than one reading had room for keep every gate in force, are all on the list, and the tenant opens again after a restart',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const names = numbered('e', 42)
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
    const names = numbered('e', 80)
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

it(
  'search configurations beyond what one capture takes: each on the list once with its items, a gated endpoint published after them is in force, over a restart too',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const peer = await testPeer([{ name: 'look', description: 'Looks.', answer: 'echo' }])
    const sessions = sessionsIn()
    const names = numbered('s', 130)
    const uses = async (tree: ReleaseTree) => {
      const mine = tenantIn(tree)
      await mine.gateOf('late')
      for (const session of [await sessions.fresh(tree), sessions.earlier(tree)])
        expect(await session.looks('late')).toContain('answered x')
      const rows = await mine.listed()
      for (const item of ['target', 'apiKey'])
        expect(
          rows.filter(row => row.startsWith('web-search/s') && row.endsWith(`/${item}`)),
        ).toEqual(names.map(name => `web-search/${name}/${item}`))
      expect((await mine.described('web-search', names.at(-1)!, 'target')).outcome).toBe(
        'succeeded',
      )
    }
    try {
      const exits = await onReleaseTreeRuns(OPTIONS, [
        async tree => {
          const mine = tenantIn(tree)
          for (const name of names) await mine.put('web-search', name, searchConfiguration)
          await mine.put('mcp', 'late', endpoint('late'))
          await mine.gateOf('late')
          await mine.set('mcp', 'late', 'target', { kind: 'ordinary', value: text(peer.target) })
          await mine.set('mcp', 'late', 'invoke', { kind: 'permission', pick: 'auto' })
          await uses(tree)
        },
        uses,
      ])
      expect(exits).toEqual([0, 0])
    } finally {
      await peer.close()
    }
  },
)
