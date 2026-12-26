// @module-tag slow
// A session created with several workspaces on the release tree: the DRB first, then the session under the same create call.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { DrbId, DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { drbsAs } from '../drb-resources/person.ts'

type Body = Record<string, any>

async function creates(tree: ReleaseTree, createCallId: string, drb: string) {
  const url = `http://127.0.0.1:${String(tree.port)}/api/session/v1/create-session`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-acting-tenant': savedTenant(tree.home),
      'omne-message-id': `m-create-${String(Math.random())}`,
      'omne-contract-revision': '27',
    },
    body: JSON.stringify({
      createCallId,
      definition: 'coding',
      purpose: '',
      resource: { kind: 'drb', drb },
    }),
  })
  return (await response.json()) as { outcome: string; body: Body }
}

it(
  'has them attached in their order, once for one create call; one that cannot be used is named and nothing is made; a DRB whose session never comes sleeps and is not listed',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'new-session-')))
    const options = { script: plannedModel, permission: 'bypass-permissions' } as const
    const exitCode = await onReleaseTree(options, async tree => {
      const registered = async (name: string) => {
        mkdirSync(join(base, name))
        const ran = await tree.cli(['workspace', 'register', join(base, name)])
        expect(ran.status, ran.stderr).toBe(0)
        const { workspace, instance } = (JSON.parse(ran.stdout) as { body: Body }).body
        const ref = { kind: 'workspace', identity: String(workspace) }
        return { ...ref, scope: { instance: String(instance) } }
      }
      const [shop, docs, gone] = [
        await registered('shop'),
        await registered('docs'),
        await registered('gone'),
      ]
      rmSync(join(base, 'gone'), { recursive: true })
      const person = drbsAs(tree, tree.home, 6)
      const makes = (createCallId: string, ...places: readonly (readonly [object, boolean])[]) =>
        person('for-new-session', {
          createCallId,
          places: places.map(([what, readonly]) => ({ what, readonly })),
        })
      const unnamed = async () => {
        const query = { state: 'open', text: '', limit: 50, unnamed: true }
        return ((await person('list', query)).body['drbs'] as readonly Body[]).map(each => each.id)
      }

      const refused = await makes('one', [gone, false], [docs, false])
      expect(refused).toMatchObject({
        outcome: 'invalid',
        body: { code: 'places-refused', places: [{ at: 0, code: 'cannot-be-used' }] },
      })
      expect(String(refused.body['places'][0].reason)).not.toBe('')
      expect(await unnamed()).toEqual([])

      const made = await makes('one', [shop, false], [docs, true])
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
      const drb = String(made.body['drb'])
      const created = await creates(tree, 'one', drb)
      expect(created, JSON.stringify(created)).toMatchObject({
        outcome: 'succeeded',
        body: { recovered: false },
      })
      const { session } = created.body
      expect(await makes('one', [shop, false], [docs, true])).toEqual({
        outcome: 'no-change',
        body: { drb },
      })
      expect(await creates(tree, 'one', drb)).toEqual({
        outcome: 'succeeded',
        body: { session, recovered: true },
      })
      const { definition } = (await person('show', { drb })).body['drb']
      expect(definition).toMatchObject({ onlyFor: session })
      const { attached } = (await person('attached', { session })).body
      expect(attached.drb).toMatchObject({ drb, named: false })
      expect(attached.places).toMatchObject([
        { name: 'shop', main: true, readonly: false, standing: { directory: join(base, 'shop') } },
        { name: 'docs', main: false, readonly: true },
      ])

      const alone = String((await makes('two', [docs, false], [shop, false])).body['drb'])
      const { tenant, principal } = tree.registrar()
      const asker = { tenant: drbTenantOf(tenant)!, principal }
      const { manage } = tree.scope.get(drbKey) as DrbServices
      await pollUntil(
        'the DRB nobody selected sleeps',
        () => manage.show(asker, alone as DrbId),
        shown => shown.kind === 'done' && shown.value.standing === 'sleeping',
      )
      expect(await unnamed()).toEqual([drb])
      expect(await creates(tree, 'two', alone)).toMatchObject({ outcome: 'succeeded' })
      await pollUntil('it wakes with its session', unnamed, ids => ids.includes(alone))
    })
    expect(exitCode).toBe(0)
  },
)
