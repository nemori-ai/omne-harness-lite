// @module-tag slow
// Starts the release tree and dispatches from a session that selected a DRB of two workspaces.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cliOk } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  releaseDrb,
  selectionOf,
} from '../../support/workspaces.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

const TAKES_ONCE = {
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { set: { heard: "answer.inputs.map(m, m.text).join('')" }, to: 'end' } },
    },
    end: { kind: 'finish', reply: 'heard', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}
const WORK = { agent: 'coding', instruction: 'Say one word.' }
const REQUESTS = [
  { mode: 'delegate', call: 'call-delegate', ...WORK },
  { mode: 'spawn', call: 'call-spawn', ...WORK },
  { mode: 'handoff', call: 'call-handoff', ...WORK },
  { mode: 'workflow', call: 'call-workflow', instruction: 'the words', graph: TAKES_ONCE },
]

it(
  'a session a dispatch creates works where the dispatching session works, whichever way it was dispatched; once that place cannot be used the dispatch is refused and no session is made',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'dispatch-place-')))
    const options = { script: toolCallsThenText(() => []), permission: 'bypass-permissions' }
    const exitCode = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const drb = await drbOfWorkspaces(tree, [shop, docs])
      const parent = await tree.startSession('Say hello.')
      await settled(tree, parent)
      await cliOk(tree, ['select-resource', '--session', parent, '--drb', drb])
      const { resource, directory } = await selectionOf(tree, parent)
      expect(resource).toEqual({ kind: 'drb', drb })
      expect(directory).toBe(shop.directory)

      const registry = await registryAs(tree, parent)
      const places: Record<string, unknown> = {}
      for (const request of REQUESTS) {
        const accepted = await registry.dispatching.dispatch(registry.ctx, request as never)
        if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
        const { id, session } = accepted.value
        await pollUntil(
          `the session of the ${request.mode}`,
          () => registry.shown(id),
          shown => shown.state !== 'accepted',
        )
        const stands = await selectionOf(tree, session)
        places[request.mode] = { resource: stands['resource'], directory: stands['directory'] }
      }
      const same = { resource: { kind: 'drb', drb }, directory: shop.directory }
      expect(places).toEqual({ delegate: same, spawn: same, handoff: same, workflow: same })

      await releaseDrb(tree, drb)
      const callsMade = async () => (await registry.made()).map(({ call }) => call)
      const before = await callsMade()
      const again = { mode: 'delegate', call: 'call-after-release', ...WORK } as const
      expect(await registry.dispatching.dispatch(registry.ctx, again as never)).toEqual({
        kind: 'refused',
        reason: 'place-unusable',
        detail: `the DRB ${drb}: it was released`,
      })
      expect(await callsMade()).toEqual(before)
    })
    expect(exitCode).toBe(0)
  },
)
