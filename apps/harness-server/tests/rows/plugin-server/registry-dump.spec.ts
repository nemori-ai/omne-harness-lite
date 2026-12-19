// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { CATALOG, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { describe, expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const OUT = process.env['OMNE_REGISTRY_DUMP']

/** A value as data: a function is told by its name and how many it takes, and nothing of it is called. */
function told(value: unknown, depth = 0): unknown {
  if (typeof value === 'function') return { function: value.name, takes: value.length }
  if (value === null || typeof value !== 'object') return value
  if (depth > 6) return '…'
  if (Array.isArray(value)) return value.map(each => told(each, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([name, each]) => [name, told(each, depth + 1)]),
  )
}

const itemsOf = (registry: Registry, point: string) => {
  const listing = list(registry, point, null, [])
  return listing.kind === 'read'
    ? listing.items.map(({ entry }) => ({ key: entry.key, id: entry.id, item: told(entry.item) }))
    : []
}

describe('the registry of the release tree, written as data', () => {
  it(
    'writes every declared point with its rules, and what is put on the points an author reads',
    { tags: ['slow'], timeout: 300_000 },
    async ({ skip }) => {
      // The dump is written for whoever asks for it by name; the tree is not started for nobody.
      skip(OUT === undefined, 'OMNE_REGISTRY_DUMP names the file to write')
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        const points = itemsOf(registry, CATALOG).map(({ key, item }) => ({
          name: key,
          contract: item as Contract,
        }))
        const dump = {
          points,
          ports: itemsOf(registry, 'plugin.ports'),
          guestForms: itemsOf(registry, 'plugin.guest-forms'),
          categories: itemsOf(registry, 'assets.categories'),
        }
        expect(points.length).toBeGreaterThan(0)
        mkdirSync(dirname(OUT as string), { recursive: true })
        writeFileSync(OUT as string, `${JSON.stringify(dump, null, 1)}\n`)
      })
      expect(exitCode).toBe(0)
    },
  )
})
