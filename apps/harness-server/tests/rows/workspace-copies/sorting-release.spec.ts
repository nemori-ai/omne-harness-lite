// @module-tag slow
// A landing that hangs together with a later one is taken out of the source: on the release tree with a planned model.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { plannedModel } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { dispatcherIn, edit, newBase, read, registered, report, shopIn, textAt } from './lines.ts'

const FILE = 'src/total.ts'
const OPTIONS = { script: plannedModel, permission: 'bypass-permissions' } as const

it(
  'is handed to one session, and once the round of that is over it is on record that nothing was taken out, with what the agent said',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { [FILE]: 'price\n' })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const shop = await registered(tree, root)
      const { begun, ended } = await dispatcherIn(tree, shop)
      const client = savedClients(tree.port, tree.home).workspace
      const at = { tenant: tenantOf(savedTenant(tree.home)), workspace: shop.workspace }
      const changes = [
        ['fee', 'price', 'price + fee'],
        ['tax', 'price + fee', 'price + fee + tax'],
      ] as const
      for (const [name, from, to] of changes) {
        const { id } = await begun(name, [
          [read(FILE)],
          [edit(FILE, from, to)],
          [report(`${name} is done`)],
        ])
        expect((await ended(id)).landing?.kind).toBe('landed')
      }
      const landingOf = async (name: string) => {
        const answer = await client['list-landings']({ ...at, source: shop.instance })
        if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
        return answer.body.landings.find(each => each.kind === 'own' && each.name === name)
      }
      const { landing } = (await landingOf('fee'))!
      const undo = { ...at, landing, operation: 'undo-once' }
      expect(await client['undo-landing'](undo)).toMatchObject({ outcome: 'succeeded' })
      const settled = await pollUntil(
        'the round of whoever was asked to be over',
        () => landingOf('fee'),
        now =>
          now?.standing.kind === 'entangled' &&
          ['sorted', 'not-sorted'].includes(now.standing.sorting.kind),
      )
      expect(settled?.standing).toMatchObject({
        kind: 'entangled',
        toward: 'out',
        with: [{ kind: 'named', name: 'tax' }],
        places: [{ path: FILE }],
        sorting: { kind: 'not-sorted', reason: expect.stringMatching(/\S/u) },
      })
      expect(textAt(root, FILE)).toBe('price + fee + tax\n')
    })
    expect(exit).toBe(0)
  },
)
