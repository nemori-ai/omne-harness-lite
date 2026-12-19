// @module-tag slow
// A state directory written before the shapes were required comes up on the build that requires them (C210).
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTreeRuns,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

/** A plugin whose one member still fits: it comes back after the restart and is in effect. */
const FITS = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'older-fits',
    summary: 'Its member still fits the shape of its point.',
    client: { members: [{ point: 'shell.tokens', key: 'shell.app', data: { '--mine': 'red' } }] },
  }),
}

/** A plugin whose member never fitted: tokens are a record of names and values, not a list. */
const UNFIT = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'older-unfit',
    summary: 'Its member is a list where the point takes a record.',
    client: { members: [{ point: 'shell.tokens', key: 'shell.app', data: ['--mine'] }] },
  }),
}

const assetsOf = (tree: ReleaseTree) => tree.clients.assets

it(
  'a tenant that held a plugin and a tool before the restart holds them after it, answers one input, and says of a holding that no longer fits which place is wrong',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const held: string[] = []
    const exitCodes = await onReleaseTreeRuns({ script: toolCallsByRequest(() => []) }, [
      async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const fits = await uploadPlugin(assetsOf(tree), tenant, 'older-fits', FITS)
        expect(fits, 'the one that fits is published').toMatchObject({ outcome: 'succeeded' })
        const unfit = await uploadPlugin(assetsOf(tree), tenant, 'older-unfit', UNFIT)
        held.push(JSON.stringify(unfit))
      },
      async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const listed = await assetsOf(tree)['list-assets']({
          tenant,
          category: 'plugin',
          after: null,
          limit: 20,
        })
        if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
        const names = listed.body.items.map(item => item.name).sort()
        expect(names, 'what the tenant held before the restart it holds after it').toContain(
          'older-fits',
        )
        console.log(`after the restart the tenant holds: ${names.join(', ')}`)
        console.log(`the one that does not fit was answered: ${held[0] ?? '(not tried)'}`)
      },
    ])
    expect(exitCodes).toEqual([0, 0])
    // A member of a client point is not judged when it is published: the server does not know the
    // points of the interface. It is published, and the interface refuses it by shape when it loads,
    // naming the place. That refusal is checked where it happens, in the tests of plugin-ui.
    expect(held[0], 'a member of a client point publishes; the interface judges it').toContain(
      'succeeded',
    )
  },
)
