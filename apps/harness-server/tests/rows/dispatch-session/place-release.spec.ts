// @module-tag slow
// Starts the release tree and dispatches from a session that selected a workspace, one that selected a DRB of two, and one whose workspaces were all taken away.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cliOk, files, plan, plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  releaseDrb,
  selectionOf,
} from '../../support/workspaces.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'
import { drbsAs } from '../drb-resources/person.ts'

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
const WRITING = ['delegate', 'spawn'] as const
const write = (path: string) => files('write', { path, text: 'w', mode: 'create' })

it(
  'a session a dispatch creates works where the dispatching session works and writes nothing outside it, whichever way it was dispatched, and nothing at all when every workspace of the dispatching one was taken away; once that place cannot be used the dispatch is refused and no session is made',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'dispatch-place-')))
    const options = { script: plannedModel, permission: 'bypass-permissions' }
    const exitCode = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const drb = await drbOfWorkspaces(tree, [shop, docs])

      const select = (session: string, ...selected: readonly string[]) =>
        cliOk(tree, ['select-resource', '--session', session, ...selected])

      /** Dispatches in every way from a session placed like this; the two that carry it out themselves write once here and once beside it, and only what is `within` reach is written. */
      const dispatchedFrom = async (
        name: string,
        place: (session: string) => Promise<unknown>,
        here: string,
        within: boolean,
      ) => {
        const parent = await tree.startSession('Say hello.')
        await settled(tree, parent)
        await place(parent)
        const stands = await selectionOf(tree, parent)
        const { revision: _, ...standing } = stands
        const registry = await registryAs(tree, parent)
        const fileOf = (mode: string) => `${name}-${mode}.txt`
        const instruction = (mode: string) =>
          plan([write(join(here, fileOf(mode))), write(join(base, fileOf(mode)))])
        const requests = [
          ...WRITING.map(mode => ({ mode, agent: 'coding', instruction: instruction(mode) })),
          { mode: 'handoff', ...WORK },
          { mode: 'workflow', instruction: 'the words', graph: TAKES_ONCE },
        ]
        const sessions: Record<string, string> = {}
        for (const request of requests) {
          const asked = { ...request, call: `call-${request.mode}` }
          const accepted = await registry.dispatching.dispatch(registry.ctx, asked as never)
          if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
          const { id, session } = accepted.value
          sessions[request.mode] = session
          await pollUntil(
            `the session of the ${request.mode}`,
            () => registry.shown(id),
            shown => shown.state !== 'accepted',
          )
          const { revision: _at, ...child } = await selectionOf(tree, session)
          expect([request.mode, child]).toEqual([request.mode, standing])
        }
        for (const mode of WRITING) {
          const { results } = await settled(tree, sessions[mode]!)
          const refusals = results.match(/reason=outsideScope/gu)?.length
          expect([mode, refusals]).toEqual([mode, within ? 1 : 2])
          expect(existsSync(join(here, fileOf(mode)))).toBe(within)
          expect(existsSync(join(base, fileOf(mode)))).toBe(false)
        }
        return { registry, stands }
      }

      const inShop = await dispatchedFrom(
        'workspace',
        session => select(session, ...shop.at),
        shop.directory,
        true,
      )
      expect(inShop.stands).toMatchObject({ state: 'attached', directory: shop.directory })
      const nowhere = await dispatchedFrom(
        'emptied',
        async session => {
          await select(session, '--drb', drb)
          const left = await drbsAs(tree)('leave', { session, controlId: 'leave' })
          expect(left).toEqual({ outcome: 'succeeded', body: { left: drb } })
        },
        shop.directory,
        false,
      )
      expect(nowhere.stands).toMatchObject({ resource: null, emptied: true, attached: [] })
      const { registry, stands } = await dispatchedFrom(
        'drb',
        session => select(session, '--drb', drb),
        docs.directory,
        true,
      )
      expect(stands).toMatchObject({ resource: { kind: 'drb', drb }, directory: shop.directory })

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
