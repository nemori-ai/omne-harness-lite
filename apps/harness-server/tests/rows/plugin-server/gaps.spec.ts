// @module-tag slow
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CATALOG, deployment, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

type Gaps = Readonly<{
  points: Readonly<Record<string, readonly string[]>>
  ports: readonly string[]
  guestForms: readonly string[]
}>

const RECORDED = JSON.parse(readFileSync(join(import.meta.dirname, 'gaps.json'), 'utf8')) as Gaps

/** What an open point still does not say about itself: an author reads these three before writing anything. */
export function lacksOf(contract: Contract): readonly string[] {
  const lacks: string[] = []
  if (contract.example === undefined || contract.example === '') lacks.push('example')
  if (contract.trial === undefined || contract.trial === '') lacks.push('trial')
  if (contract.item.shape === undefined) lacks.push('shape')
  return lacks
}

function itemsOf(registry: Registry, point: string): readonly { key: string; item: unknown }[] {
  const listing = list(registry, point, null, deployment)
  return listing.kind === 'read'
    ? listing.items.map(({ entry }) => ({ key: entry.key, item: entry.item }))
    : []
}

function gapsOf(registry: Registry): Gaps {
  const points: Record<string, readonly string[]> = {}
  for (const { item } of itemsOf(registry, CATALOG)) {
    const contract = item as Contract
    const lacks = lacksOf(contract)
    if (lacks.length > 0) points[contract.name] = lacks
  }
  const without = (point: string, says: string) =>
    itemsOf(registry, point)
      .filter(({ item }) => (item as Record<string, unknown>)[says] === undefined)
      .map(({ key }) => key)
      .toSorted()
  return {
    points,
    ports: without('plugin.ports', 'example'),
    guestForms: without('plugin.guest-forms', 'trial'),
  }
}

const shorter = (now: readonly string[], recorded: readonly string[]) =>
  now.every(each => recorded.includes(each))

it(
  'what the open points still do not say about themselves is a list that only grows shorter',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const now = gapsOf(registry)
      const grown = Object.entries(now.points).filter(
        ([name, lacks]) => !shorter(lacks, RECORDED.points[name] ?? []),
      )
      expect(
        grown.map(([name, lacks]) => `${name}: ${lacks.join(', ')}`),
        'a point that says less than it did: add the missing piece, or record it on purpose',
      ).toEqual([])
      expect(shorter(now.ports, RECORDED.ports), 'a port that lost its example').toBe(true)
      expect(shorter(now.guestForms, RECORDED.guestForms), 'a writing that lost its trial').toBe(
        true,
      )
      const left = Object.keys(now.points).length + now.ports.length + now.guestForms.length
      const recorded =
        Object.keys(RECORDED.points).length + RECORDED.ports.length + RECORDED.guestForms.length
      console.log(`${String(left)} of ${String(recorded)} entries still do not say everything`)
      for (const [name, lacks] of Object.entries(now.points))
        console.log(`  point ${name}: ${lacks.join(', ')}`)
      for (const key of now.ports) console.log(`  port ${key}: example`)
      for (const key of now.guestForms) console.log(`  form ${key}: trial`)
      expect(left).toBeLessThanOrEqual(recorded)
    })
    expect(exitCode).toBe(0)
  },
)
