// @module-tag slow
// What a page of the asset settings costs and holds, over the release tree: slow, it starts a server and holds 40 assets.
import { refusedCommit } from '@omne-harness/sql-contract/testing'
import { expect, it } from 'vitest'
import { busyStorage } from '../../support/busy-storage.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { holdForty, PAGED_ROW, pagesOf } from './settings-pages-world.ts'

const rowsOf = (pages: Awaited<ReturnType<typeof pagesOf>>) =>
  pages.flatMap(page => page.body.items)

it(
  'every page captures the catalog once and reads no holding by itself, whatever its size; pages of 1, 7 and 100 hold the same rows in the same order; a catalog that cannot be captured is unavailable, not a shorter page',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const storage = busyStorage()
    const exitCode = await onReleaseTree(
      { script: toolCallsThenText(() => []), addedRows: [PAGED_ROW], plugins: storage.plugins },
      async ({ clients, home }) => {
        const tree = { clients, storage }
        const tenant = tenantOf(savedTenant(home))
        await holdForty(clients.assets, tenant)

        const whole = [...(await pagesOf(tree, tenant, 100))]
        const rows = rowsOf(whole)
        for (const limit of [1, 7]) {
          const pages = await pagesOf(tree, tenant, limit)
          expect(rowsOf(pages)).toEqual(rows)
          whole.push(...pages)
        }
        for (const { counted } of whole) expect(counted).toEqual({ captures: 1, holdings: 0 })

        const own: Record<string, number> = {}
        for (const { owner, item, kind } of rows) {
          const of = owner.kind === 'asset' ? /^(paged|endpoint|mine)-/.exec(owner.name) : null
          const row = `${String(of?.[1])} ${kind} ${item}`
          if (of !== null) own[row] = (own[row] ?? 0) + 1
        }
        // Each paged asset has a third item, given up and set by nobody: nobody is told of it.
        expect(own).toEqual({
          'paged secret token': 26,
          'paged ordinary region': 26,
          'endpoint permission invoke': 12,
          'endpoint ordinary connect-timeout': 12,
          'endpoint ordinary program-calls': 12,
          'endpoint ordinary target': 12,
          'mine secret apiKey': 2,
          'mine ordinary options': 2,
          'mine ordinary target': 2,
        })
        const set = rows.flatMap(({ kind, owner, item, ...row }) =>
          kind === 'secret' && owner.kind === 'asset' && 'own' in row && row.own === 'available'
            ? [`${owner.name} ${item}`]
            : [],
        )
        expect(set.sort()).toEqual(['mine-b apiKey', 'paged-05 token'])

        storage.starts({
          commit: (request, next) =>
            request.identity.operation === 'settings.capture'
              ? Promise.resolve(refusedCommit(request, 'queue_full'))
              : next(),
        })
        for (const limit of [1, 100])
          expect(
            await clients.assets['list-settings']({
              tenant,
              scope: { kind: 'asset' },
              after: null,
              limit,
            }),
          ).toEqual({ outcome: 'basis-unavailable' })
        storage.ends()
      },
    )
    expect(exitCode).toBe(0)
  },
)
